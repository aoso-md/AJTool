import {rehearseTransition} from './transition-rehearsal.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, unlinkSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
const backend = createRequire(new URL('../../tools/calculate-cpk-ppk/package.json',import.meta.url));
const pg = backend('pg');
import { createStore } from '../../tools/calculate-cpk-ppk/src/platform/store.js';
import { withOrganization } from '../../tools/calculate-cpk-ppk/src/platform/tenant.js';
import { MIGRATIONS } from '../../tools/calculate-cpk-ppk/src/platform/postgres-contract.js';
import { consumeOwned } from '../../tools/calculate-cpk-ppk/src/platform/tenant-input.js';
import { createCapabilityTool } from '../../tools/calculate-cpk-ppk/src/tool.js';
import {createCoreClient} from '../../tools/calculate-cpk-ppk/src/platform/core-client.js';
import { fromCore } from '../../tools/calculate-cpk-ppk/src/platform/ies.js';
const file = name => readFileSync(new URL('../' + name,import.meta.url),'utf8');

test('004, restricted runtime, tenant CRUD, authenticated event processing and pooled concurrency', async t => {
  const dir = mkdtempSync(join(tmpdir(),'ajtool-org-'));
  const password = randomBytes(24).toString('hex');
  const portProbe = createServer();
  await new Promise(resolve => portProbe.listen(0,'127.0.0.1',resolve));
  const port = portProbe.address().port;
  await new Promise(resolve => portProbe.close(resolve));
  const run = (name,args,options={}) => execFileSync(join(process.env.PG_BIN || '',name),args,{stdio:'pipe',...options});
  const cluster = join(dir,'data');
  const authFile = join(dir,'bootstrap');
  writeFileSync(authFile,password+'\n',{mode:0o600});
  try { run('initdb',['-D',cluster,'-U','fixture_owner','-A','scram-sha-256','--pwfile='+authFile,'--encoding=UTF8','--locale=C'],{}); } finally { unlinkSync(authFile); }
  // Debian defaults its socket to a system directory that the CI user cannot write.
  const socket = process.platform === 'win32' ? '' : " -c unix_socket_directories='" + dir.replaceAll("'", "''") + "'";
  run('pg_ctl',['-D',cluster,'-l',join(dir,'postgres.log'),'-o',`-p ${port} -h 127.0.0.1${socket}`,'-w','start'],{stdio:'ignore',timeout:60000});
  const url = role => `postgres://${role}:${password}@127.0.0.1:${port}/postgres`;
  const owner = new pg.Client({connectionString:url('fixture_owner'),connectionTimeoutMillis:4000});
  let store;
  try {
    await owner.connect();
    await owner.query('CREATE SCHEMA IF NOT EXISTS public');
    await owner.query('CREATE TABLE public.schema_migrations(version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    await owner.query("CREATE ROLE fixture_runtime LOGIN PASSWORD '"+password+"'");
    for (const name of ['001-initial','002-schema-contract','003-inbox-outbox']) {
      await owner.query(file('migrations/'+name+'.sql'));
      if (name.startsWith('002')) await owner.query("INSERT INTO schema_migrations(version,checksum) VALUES('001',$1)",[MIGRATIONS['001']]);
      if (!name.startsWith('001')) await owner.query('INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)',[name.slice(0,3),MIGRATIONS[name.slice(0,3)]]);
    }
    const grants = file('runtime-role.sql').split('REVOKE CREATE, TEMPORARY')[1].split('\\if')[0]
      .replaceAll(':"runtime_role"','fixture_runtime').replaceAll(':"database_name"','postgres');
    await owner.query("SELECT set_config('ajtool.runtime_role','fixture_runtime',false)");
    await owner.query('REVOKE CREATE, TEMPORARY'+grants);
    await owner.query("INSERT INTO studies VALUES ('legacy','calculate_cpk_ppk','pending',null,now(),now(),'{}')");
    await rehearseTransition({owner,url,pg,file,t});
    await owner.query('BEGIN');
    await owner.query(file('migrations/004-organization-isolation.sql'));
    await owner.query('SELECT public.ajtool_validate_schema()');
    await owner.query("INSERT INTO schema_migrations(version,checksum) VALUES('004',$1)",[MIGRATIONS['004']]);
    await owner.query('COMMIT');
    store = await createStore({databaseUrl:url('fixture_runtime'),failFast:true,recoveryBackoffMs:0});
    await owner.query('CREATE DATABASE subscription_fixture');
    const central = new pg.Client({connectionString:url('fixture_owner').replace('/postgres','/subscription_fixture')});
    await central.connect();
    try {
      await central.query('CREATE TABLE subscriptions(organization_id text,tool_name text,status text,current_period_end timestamptz)');
      await central.query("INSERT INTO subscriptions VALUES ('3751swpd4m1z','ccp','active',now()+interval '1 day'), ('3751swpd4m1z','rma','active',now()-interval '1 day')");
      for (const [dir,expected] of [['calculate-cpk-ppk',true],['run-msa-analysis',false]]) {
        const {subscribed}=await import('../../tools/'+dir+'/src/platform/tenant.js');
        assert.equal(await subscribed('3751swpd4m1z',central),expected);
        assert.equal(await subscribed('another',central),false);
      }
    } finally { await central.end(); }
    const A='3751swpd4m1z', B='isolated-second-org';
    const tool='calculate_cpk_ppk', now=new Date().toISOString();
    const a=fn=>withOrganization(A,fn), b=fn=>withOrganization(B,fn);
    await a(()=>store.saveStudy({id:'owned-a',tool,status:'completed',createdAt:now,updatedAt:now}));
    assert.equal((await b(()=>store.listStudies(tool,50))).length,0);
    assert.equal(await b(()=>store.getStudy('owned-a')),null);
    assert.equal(await a(()=>store.getStudy('legacy')),null);
    assert.equal(await store.getStudy('owned-a'),null);
    await b(()=>store.saveStudy({id:'owned-b',tool,status:'pending',createdAt:now,updatedAt:now}));
    assert.equal((await b(()=>store.getStudy('owned-b'))).id,'owned-b');
    assert.equal(await a(()=>store.getStudy('owned-b')),null);
    const update = await b(()=>store.executeTransaction(c=>c.query("UPDATE studies SET status='pending' WHERE id='owned-a'")));
    assert.equal(update.rowCount,0);
    await assert.rejects(b(()=>store.executeTransaction(c=>c.query("DELETE FROM studies WHERE id='owned-a'"))));
    assert.equal((await a(()=>store.getStudy('owned-a'))).status,'completed');
    await Promise.all(Array.from({length:20},(_,i)=>(i%2?a:b)(async()=>{
      const row=await store.getStudy('owned-a'); assert.equal(Boolean(row),Boolean(i%2));
    })));
    const spec={partId:'part',characteristicId:'ctq',usl:11,lsl:9,sourceSeq:2};
    await a(()=>store.upsertSpec(spec)); await b(()=>store.upsertSpec({...spec,usl:15}));
    assert.equal((await a(()=>store.findSpec('part','ctq'))).usl,11);
    let incoming;
    const core=createCoreClient({baseUrl:'https://api-events.orcalabs.mx/api/v1',apiKey:'synthetic',fetchImpl:async(_url,options)=>{
      assert.equal(options.method,'GET');
      return Response.json({events:[incoming]});
    }});
    async function receive(raw,normalize=fromCore) {
      incoming=raw;
      return normalize((await core.subscription('fixture',0)).events[0]);
    }
    const publisher={mode:'shadow'};
    const domain=createCapabilityTool({store,core,publisher});
    process.env.ORCA_CORE_OWNERSHIP_CONTRACT='producer-organization-v1';
    const raw={seq:1,event_id:randomUUID(),module_id:'collect_quality_measurements',event_type:'MEASUREMENTS_CAPTURED',asset_id:'fixture',metadata:{organization_id:A},
      data:{schema_version:'1.0.0',sample_id:'fixture',part_id:'part',characteristic_id:'ctq',specification:{lsl:9,usl:11,nominal:10,unit:'mm'},sampling:{sample_size:25},observations:Array.from({length:25},(_,i)=>({value:10.9+i%2*0.09,sequence:i+1}))}};
    const event=await receive(raw), cursor={name:'fixture-input',expectedSeq:null,targetSeq:'1'};
    const result=await consumeOwned({core,store,event,cursor,entitled:async()=>true,process:()=>domain.processEvent(event,{cursor})});
    assert.equal(result.ok,true);
    const study=await a(()=>store.findStudyByInputEvent(tool,raw.event_id));
    assert.equal(study.status,'completed',study.reason);
    assert.equal(await b(()=>store.findStudyByInputEvent(tool,raw.event_id)),null);
    await assert.rejects(consumeOwned({core,store,event:fromCore({...raw}),cursor,entitled:async()=>true,process:()=>assert.fail()}),/Unverified Core receipt/);
    const replay=await consumeOwned({core,store,event,cursor:{...cursor,expectedSeq:'1'},entitled:async()=>true,
      process:()=>domain.processEvent(event,{cursor:{...cursor,expectedSeq:'1'}})});
    assert.equal(replay.status,'replay');
    assert.equal((await owner.query('SELECT count(*) FROM event_inbox WHERE event_id=$1',[raw.event_id])).rows[0].count,'1');
    const msaRoot='../../tools/run-msa-analysis/src/';
    const msaStore=await (await import(msaRoot+'platform/store.js')).createStore({databaseUrl:url('fixture_runtime'),failFast:true});
    try {
      const {createMsaTool}=await import(msaRoot+'tool.js');
      const {consumeOwned: msaConsume}=await import(msaRoot+'platform/tenant-input.js');
      const {withOrganization:runAs}=await import(msaRoot+'platform/tenant.js');
      const {fromCore:normalize}=await import(msaRoot+'platform/ies.js');
      const domain=createMsaTool({store:msaStore,publisher,core});
      const observations=[];
      for (const part of [1,2]) for (const operator of [1,2]) for (const trial of [1,2]) {
        observations.push({partId:'P'+part,operatorId:'O'+operator,trial,value:part+operator*0.002+trial*0.001});
      }
      const event=await receive({event_id:randomUUID(),seq:3,module_id:'manage_device_registry',event_type:'NEW_DEVICE_REGISTERED',
        asset_id:'synthetic',metadata:{organization_id:A},data:{gaugeId:'synthetic',operation:'register',observations}},normalize);
      const cursor={name:'fixture-msa',expectedSeq:null,targetSeq:'3'};
      assert.equal((await msaConsume({core,store:msaStore,event,cursor,entitled:async()=>true,process:()=>domain.processEvent(event,{cursor})})).ok,true);
      const study=await runAs(A,()=>msaStore.findStudyByInputEvent('run_msa_analysis',event.eventId));
      assert.equal(study.status,'completed');
      assert.equal(await runAs(B,()=>msaStore.getStudy(study.id)),null);
      const missingId=randomUUID();
      const missing=await receive({event_id:missingId,seq:4,module_id:'manage_device_registry',
        event_type:'NEW_DEVICE_REGISTERED',asset_id:'synthetic',metadata:{},data:{operation:'register',gaugeId:'synthetic'}},normalize);
      const rejected={core,store:msaStore,event:missing,cursor:{name:'fixture-msa',expectedSeq:'3',targetSeq:'4'},
        entitled:async()=>assert.fail('unowned input reached subscription lookup'),
        process:()=>assert.fail('unowned MDR reached MSA domain')};
      assert.equal((await msaConsume(rejected)).status,'quarantined');
      assert.equal(await msaStore.getCursor('fixture-msa'),4);
      assert.equal((await msaConsume(rejected)).status,'stale_cursor');
      const receipts=await owner.query("SELECT reason FROM tenant_quarantine WHERE consumer=$1 AND source_seq=$2",['fixture-msa',4]);
      assert.deepEqual(receipts.rows,[{reason:'missing_event_identity_or_organization'}]);
      assert.equal((await owner.query('SELECT count(*) FROM studies WHERE input_event_id=$1',[missingId])).rows[0].count,'0');
      assert.equal((await owner.query('SELECT count(*) FROM event_outbox WHERE tool=$1',['run_msa_analysis'])).rows[0].count,'1');
      t.diagnostic('MSA: one quarantine receipt; cursor 3 to 4; stale replay; zero new studies or output events.');

    } finally { await msaStore.close(); }
    const outputs=(await owner.query('SELECT organization_id,state,envelope_text FROM event_outbox ORDER BY tool')).rows;
    assert.deepEqual(outputs.map(row=>JSON.parse(row.envelope_text).event.type),['CAPABILITY_BELOW_TARGET','MSA_VALIDATED']);
    for(const row of outputs) {
      assert.equal(row.organization_id,A); assert.equal(row.state,'shadow_recorded');
      assert.equal(JSON.parse(row.envelope_text).metadata.organization_id,A);
    }
    const quarantine=await consumeOwned({core,store,event:await receive({...raw,seq:2,metadata:{}}),cursor:{...cursor,expectedSeq:'1',targetSeq:'2'},process:()=>assert.fail('invalid input reached domain')});
    assert.equal(quarantine.status,'quarantined');
    assert.equal(await store.getCursor('fixture-input'),2);
    assert.equal((await owner.query("SELECT count(*) FROM tenant_quarantine WHERE consumer='fixture-input'")).rows[0].count,'1');
    assert.equal((await owner.query("SELECT count(*) FROM studies WHERE organization_id IS NULL")).rows[0].count,'1');
  } finally {
    await store?.close();
    await owner.end();
    // Debian defaults its socket to a system directory that the CI user cannot write.
  const socket = process.platform === 'win32' ? '' : " -c unix_socket_directories='" + dir.replaceAll("'", "''") + "'";
  run('pg_ctl',['-D',cluster,'-m','fast','-w','stop']);
    rmSync(dir,{recursive:true,force:true});
  }
});
