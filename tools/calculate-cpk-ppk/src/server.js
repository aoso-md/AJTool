import { createMaintenance, listenMaintenance } from './platform/maintenance.js';
import { hostname } from 'node:os';
import { createOutboxWorker } from './platform/outbox-worker.js';
// src/server.js — entry point (`node src/server.js`)
// -----------------------------------------------------------------------------
// Builds the tool from its parts and starts two things:
//   1. the HTTP service (health, auth, API, UI) on process.env.PORT
//   2. the subscription poller that pulls work from the ORCA core
//
// SIGTERM (Railway redeploys) stops the poller first, so a batch in progress
// finishes and its cursor is saved, then closes HTTP and the database.
// -----------------------------------------------------------------------------
import { loadConfig } from './platform/config.js';
import { createStore } from './platform/store.js';
import { createCoreClient } from './platform/core-client.js';
import { createPoller, createPublisher } from './platform/poller.js';
import { createApp, printBanner } from './platform/app.js';
import { TOOL, createCapabilityTool } from './tool.js';

const log = console;
const config = loadConfig(process.env, TOOL);

const store = await createStore({ databaseUrl: config.databaseUrl, databaseRequired: config.databaseRequired, failFast: true, log }).catch((error) => {
  log.error(error.message);
  process.exit(1);
});
await store.ensureRuntimeIdentity({tool:TOOL.id, publishMode:config.publishMode, environment:process.env.AJTOOL_ENVIRONMENT || 'production'});
const core = createCoreClient({ baseUrl: config.coreUrl, apiKey: config.coreKey });
const publisher = createPublisher({ core, mode: config.publishMode, log });
const domain = createCapabilityTool({ store, core, publisher, log });

const poller = createPoller({
  toolId: TOOL.id,
  consumes: TOOL.consumes,
  core,
  store,
  processEvent: domain.processEvent,
  beforeTick: domain.beforeTick,
  intervalMs: config.pollIntervalMs,
  enabled: config.pollEnabled,
  log
});

const outboxWorker = createOutboxWorker({store,toolId:TOOL.id,core,mode:config.publishMode,log});
const maintenance = createMaintenance({ poller, outboxWorker, store, replica: process.env.RAILWAY_REPLICA_ID || hostname() });
const app = createApp({ maintenance, tool: TOOL, config, core, store, poller, publisher, registerRoutes: domain.registerRoutes, log });

let control;
const server = app.listen(config.port, () => {
  printBanner({ tool: TOOL, config, core, store, publisher, log });
  poller.start();
  outboxWorker.start();
  if (process.platform === 'linux') control = listenMaintenance(maintenance.api, log);
});

async function shutdown (signal) {
  log.info(`${signal} received — stopping poller, then HTTP`);
  control?.close();
  await poller.stop();
  await outboxWorker.stop();
  server.close(() => {
    store.close().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(0), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
