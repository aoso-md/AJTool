import express from 'express';
import { mkdtempSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// One controller per process. A cluster checkpoint needs a receipt from every replica.
export function createMaintenance({ poller, outboxWorker, store, replica }) {
  let phase = 'running';
  let writes = 0;
  let workersStopped = false;
  const update = () => {
    if (phase === 'draining' && workersStopped && writes === 0) phase = 'paused';
  };
  function track(handler) {
    return async (req, res, next) => {
      if (phase !== 'running') return res.status(503).json({ error: 'cpk_paused' });
      writes++;
      try { return await handler(req, res, next); }
      finally { writes--; update(); }
    };
  }
  function routes(api) {
    const result = { get: api.get.bind(api) };
    for (const method of ['post', 'put', 'patch', 'delete']) {
      result[method] = (path, ...handlers) => {
        const handler = handlers.pop();
        return api[method](path, ...handlers, track(handler));
      };
    }
    return result;
  }
  function pause() {
    if (phase !== 'running') return;
    phase = 'draining';
    workersStopped = false;
    Promise.all([poller.stop(), outboxWorker.stop()]).then(() => {
      workersStopped = true;
      update();
    }, () => { phase = 'drain_failed'; });
  }
  function resume() {
    if (phase === 'running') return true;
    if (phase !== 'paused') return false;
    phase = 'running';
    poller.start();
    outboxWorker.start();
    return true;
  }
  const status = () => ({ replica, phase, activeRequests: writes, poller: poller.status().state,
    outboxWorker: outboxWorker.status(), storage: store.tier().tier });
  const api = express();
  api.disable('x-powered-by');
  api.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  api.post('/pause', (_req, res) => { pause(); res.status(202).json(status()); });
  api.post('/resume', (_req, res) => res.status(resume() ? 200 : 409).json(status()));
  api.get('/status', async (_req, res) => res.json({ ...status(), records: await store.maintenanceCounts() }));
  api.get('/snapshot', (_req, res) => {
    if (phase !== 'paused') return res.status(409).json({error:'pause_required'});
    if (!store.memoryCheckpoint) return res.status(409).json({error:'use_postgres_backup'});
    res.json({format:'cpk-ram-v1', replica, capturedAt:new Date().toISOString(), data:store.memoryCheckpoint()});
  });
  return { routes, api };
}

// The directory created by mkdtemp is private (0700 on Linux). No TCP listener.
export function listenMaintenance(api, log) {
  const directory = mkdtempSync(join(tmpdir(), 'cpk-maintenance-'));
  const socket = join(directory, 'control.sock');
  const server = api.listen(socket, () => log.info('CPK maintenance socket:', socket));
  server.once('error', (error) => log.error('CPK maintenance unavailable:', error.code));
  server.once('close', () => rmdirSync(directory));
  return server;
}
