import {test} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {once} from 'node:events';
import {createMaintenance} from '../src/platform/maintenance.js';


test('replica waits for worker and outstanding handler, rejects new writes, reports replica state and resumes once', async t => {
  const worker = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const finish = Promise.withResolvers();
  let starts = 0;
  const component = {stop:()=>worker.promise, start:()=>{starts++;}, status:()=>({state:'idle'})};
  const store = {tier: () => ({tier:'postgres'})};
  const control = createMaintenance({poller:component,outboxWorker:component,store,replica:'test'});
  const app = express();
  const routes = control.routes(app);
  routes.put('/write', async (_req,res) => {
    entered.resolve();
    await finish.promise;
    res.sendStatus(200);
  });
  app.use('/private',control.api);
  const server = app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const call = (path,method='GET') => fetch('http://127.0.0.1:'+server.address().port+path,{method});
  const pending = call('/write','PUT');
  await entered.promise;
  assert.equal((await call('/private/pause','POST')).status,202);
  worker.resolve();
  assert.equal((await (await call('/private/status')).json()).activeRequests,1);
  assert.equal((await call('/write','PUT')).status,503);
  assert.equal((await call('/private/resume','POST')).status,409);
  assert.equal((await call('/private/snapshot')).status,404);
  finish.resolve();
  await pending;
  const status=await (await call('/private/status')).json();
  assert.equal(status.phase,'paused');
  assert.equal(status.storage,'postgres');
  assert.equal(status.replica,'test');
  await call('/private/pause','POST');
  await call('/private/resume','POST');
  await call('/private/resume','POST');
  assert.equal(starts,2);
  assert.equal((await call('/write','PUT')).status,200);
});

test('Linux MSA maintenance CLI reaches a private socket', {skip: process.platform !== 'linux'}, async t => {
  const { listenMaintenance } = await import('../src/platform/maintenance.js');
  const { dirname } = await import('node:path');
  const { stat } = await import('node:fs/promises');
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const worker = { stop: async () => {}, start() {}, status: () => ({state:'idle'}) };
  const control = createMaintenance({poller:worker, outboxWorker:worker, store:{tier:()=>({tier:'postgres'})}, replica:'msa-test'});
  const ready = Promise.withResolvers();
  const server = listenMaintenance(control.api, {info: (_label, socket) => ready.resolve(socket), error: ready.reject});
  t.after(() => new Promise(resolve => server.close(resolve)));
  const socket = await ready.promise;
  assert.equal((await stat(dirname(socket))).mode & 0o777, 0o700);
  const cli = async action => JSON.parse((await promisify(execFile)(process.execPath, ['src/maintenance-cli.js', socket, action])).stdout);
  assert.equal((await cli('status')).replica, 'msa-test');
  await cli('pause');
  assert.equal((await cli('status')).phase, 'paused');
  assert.equal((await cli('resume')).phase, 'running');
});
