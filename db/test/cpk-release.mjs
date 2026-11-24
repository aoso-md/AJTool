import assert from 'node:assert/strict';
import { fixture, prepare, quiet, waitReady } from './helpers/isolated-postgres.mjs';
import { createStore } from '../../tools/calculate-cpk-ppk/src/platform/store.js';
import { fromCore } from '../../tools/calculate-cpk-ppk/src/platform/ies.js';
import { createCoreClient } from '../../tools/calculate-cpk-ppk/src/platform/core-client.js';
import { createPoller, createPublisher } from '../../tools/calculate-cpk-ppk/src/platform/poller.js';
import { createOutboxWorker } from '../../tools/calculate-cpk-ppk/src/platform/outbox-worker.js';
import { TOOL, createCapabilityTool } from '../../tools/calculate-cpk-ppk/src/tool.js';
import { startFakeCore, producedEvent } from '../../tools/calculate-cpk-ppk/test/helpers/fake-core.js';

await waitReady();
const f = await fixture('calculate-cpk-ppk', prepare());
const core = await startFakeCore({consumes:{[TOOL.id]: TOOL.consumes}});
const client = createCoreClient({baseUrl:core.url, apiKey:core.key});
assert.equal(new URL(client.baseUrl).hostname,'127.0.0.1');
const options = { toolId:TOOL.id, core:client, mode:'live', log:quiet };
const make = (values, extra={}) => producedEvent({type:'MEASUREMENTS_CAPTURED', moduleId:'collect_quality_measurements',
  asset:{asset_id:'NONPRODUCTION-CQM-FIXTURE'},data:{schema_version:'1.0.0', part_id:'TEST-PART', characteristic_id:'TEST-CTQ',
  specification:{unit:'mm',lsl:9,usl:11,version:'FIXTURE-3'},inspection_plan_version:3,observations:values.map((value,i)=>({sequence:i+1,value})),...extra}});
let restarted;
try {
  await f.store.ensureRuntimeIdentity({tool:TOOL.id,publishMode:'live',environment:'isolated-test'});
  const publisher=createPublisher({core:client, mode:'live', log:quiet});
  const domain=createCapabilityTool({store:f.store,core:client,publisher,log:quiet});
  const poller=createPoller({...options,store:f.store,consumes:TOOL.consumes,processEvent:domain.processEvent,beforeTick:domain.beforeTick});
  await poller.tick();
  const values=Array.from({length:25},(_,i)=>i%2?10.8:9.2);
  const low=core.seed(make(values));
  const cases=[
    [low,'completed','recommended_sample_met'],[core.seed(make([10])),'skipped','insufficient'],
    [core.seed(make(values.map(v=>10+(v-10)/100))),'completed','recommended_sample_met'],
    [core.seed(make(values,{schema_version:'2.0.0'})),'skipped','invalid'],
    [core.seed(make(values,{measurements:[10,11]})),'skipped','invalid']
  ];
  await poller.tick();
  for(const [row,status,readiness] of cases){
    const study=await f.store.findStudyByInputEvent(TOOL.id,row.event_id);
    assert.equal(study?.status,status); assert.equal(study.readiness,readiness);
  }
  const study=await f.store.findStudyByInputEvent(TOOL.id,low.event_id);
  assert.ok(study.result.cpk<study.result.minimumCpk);
  assert.equal((await f.pool.query('select count(*)::int n from event_outbox')).rows[0].n,1);
  core.failNextPublishes(1);
  await createOutboxWorker({...options,store:f.store}).tick();
  assert.equal((await f.pool.query('select state from event_outbox')).rows[0].state,'retry_wait');
  await domain.processEvent(fromCore(low));
  assert.equal((await f.pool.query('select count(*)::int n from event_outbox')).rows[0].n,1);
  await f.store.close();
  restarted=await createStore({databaseUrl:f.url,databaseRequired:true,log:quiet});
  const worker=createOutboxWorker({...options,store:restarted});
  for(let i=0;i<20 && !core.posted.length;i++){await worker.tick();await new Promise(r=>setTimeout(r,100));}
  assert.equal(core.posted.length,1);
  const out=core.posted[0];
  assert.equal(out.data.specVersion,'FIXTURE-3');
  const read=await fetch(client.baseUrl+'/events?since_seq='+low.seq+'&type=CAPABILITY_BELOW_TARGET',{headers:{'x-api-key':core.key}});
  assert.equal(read.status,200);
  const row=(await read.json()).events.find(x=>x.event_id===out.event_id);
  assert.ok(row && row.seq>low.seq);assert.equal(row.causation_id,low.event_id);assert.equal(row.correlation_id,low.correlation_id);
  const attempts=(await f.pool.query('select http_status from outbox_attempts order by attempt_no')).rows;
  assert.deepEqual(attempts.map(r=>r.http_status),[503,201]);
  assert.equal(await worker.tick(),false);
  console.log(JSON.stringify({environment:'isolated', input:low.event_id,inputSeq:low.seq,study:study.id,n:25,cpk:study.result.cpk,output:out.event_id,seq:row.seq,post:201,read:200}));
} finally { if(restarted)await restarted.close(); await core.close(); await f.close(); }
