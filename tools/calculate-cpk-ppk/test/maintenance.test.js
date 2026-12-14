import {test} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {once} from 'node:events';
import {createMaintenance} from '../src/platform/maintenance.js';
import {createStore} from '../src/platform/store.js';

test('replica waits for worker and outstanding handler, rejects new writes, snapshots RAM and resumes once', async t => {
  const worker = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const finish = Promise.withResolvers();
  let starts = 0;
  const component = {stop:()=>worker.promise, start:()=>{starts++;}, status:()=>({state:'idle'})};
  const store = await createStore({databaseUrl:null,log:{}});
  const control = createMaintenance({poller:component,outboxWorker:component,store,replica:'test'});
  const app = express();
  const routes = control.routes(app);
  routes.put('/write', async (_req,res) => {
    entered.resolve();
    await finish.promise;
    await store.setCursor('subscription:calculate_cpk_ppk','9007199254740993');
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
  assert.equal((await call('/private/snapshot')).status,409);
  finish.resolve();
  await pending;
  const status=await (await call('/private/status')).json();
  assert.equal(status.phase,'paused');
  assert.equal(status.storage,'memory');
  assert.equal(status.records.scope,'replica');
  const snapshot=await (await call('/private/snapshot')).json();
  assert.deepEqual(snapshot.data.cursors,[['subscription:calculate_cpk_ppk','9007199254740993']]);
  assert.equal(snapshot.replica,'test');
  await call('/private/pause','POST');
  await call('/private/resume','POST');
  await call('/private/resume','POST');
  assert.equal(starts,2);
  assert.equal((await call('/write','PUT')).status,200);
});

test('Linux service exposes controls only through a private per-process socket', {skip:process.platform !== 'linux',timeout:15000}, async t => {
  const {request}=await import('node:http');
  const {statSync}=await import('node:fs');
  const {dirname}=await import('node:path');
  const {listenMaintenance}=await import('../src/platform/maintenance.js');
  const store=await createStore({log:{}});
  const worker={start(){},async stop(){},status(){return {state:'idle'};}};
  const maintenance=createMaintenance({store,poller:worker,outboxWorker:worker,replica:'fixture'});
  const socketReady=Promise.withResolvers();
  const listener=listenMaintenance(maintenance.api,{info:(_label,path)=>socketReady.resolve(path),error:console.error});
  const socket=await socketReady.promise;
  const app=express();
  maintenance.routes(app).post('/api/studies',(_req,res)=>res.sendStatus(201));
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port;
  t.after(async()=>{await Promise.all([server,listener].map(s=>new Promise(resolve=>s.close(resolve)))); await store.close();});
  assert.equal(statSync(dirname(socket)).mode & 0o777,0o700);
  function local(path,method='GET') {
    return new Promise((resolve,reject)=>{
      const req=request({socketPath:socket,path,method},res=>{
        let body='';res.on('data',chunk=>{body+=chunk;});
        res.on('end',()=>resolve(JSON.parse(body)));
      });
      req.on('error',reject);req.end();
    });
  }
  assert.equal((await fetch(base+'/api/pause',{method:'POST'})).status,404);
  await local('/pause','POST');
  assert.equal((await local('/status')).phase,'paused');
  assert.equal((await fetch(base+'/api/studies',{method:'POST'})).status,503);
  const {execFile}=await import('node:child_process');
  const {promisify}=await import('node:util');
  const {readFile,unlink}=await import('node:fs/promises');
  const file=socket+'.snapshot';
  const cli=(...args)=>promisify(execFile)(process.execPath,['src/maintenance-cli.js',socket,...args]);
  await cli('snapshot',file);
  try {
    assert.equal(JSON.parse(await readFile(file,'utf8')).format,'cpk-ram-v1');
    assert.equal(statSync(file).mode & 0o777,0o600);
    await assert.rejects(cli('snapshot',file));
  } finally { await unlink(file); }
  assert.equal((await local('/resume','POST')).phase,'running');
});
