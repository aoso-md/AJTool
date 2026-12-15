import assert from 'node:assert/strict';
import {createHash, randomBytes} from 'node:crypto';
import {execFileSync, spawn} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';

const root=fileURLToPath(new URL('../../',import.meta.url));
const blueRevision='bfb0610d9495b19d5ac95161c02e15b3e221bd56';
const tables=['studies','consumer_cursors','spec_cache','settings','settings_history','runtime_identity',
  'event_inbox','event_rejections','event_outbox','outbox_attempts','manual_commands','delivery_gates','schema_migrations'];

async function inventory(client) {
  const result={};
  for (const table of tables) {
    const filter=table==='schema_migrations' ? " WHERE version IN ('001','002','003')" : '';
    const omit=table==='runtime_identity' ? " - 'schema_version'" : '';
    const rows=(await client.query(`SELECT (to_jsonb(r) - 'organization_id' ${omit})::text AS doc FROM public.${table} r${filter}`)).rows;
    result[table]={count:rows.length,sha256:createHash('sha256').update(JSON.stringify(rows.map(r=>r.doc).sort())).digest('hex')};
  }
  return result;
}

async function launch(tool,databaseUrl,blue) {
  const toolDir=join(root,'tools',tool);
  let oldDir;
  let child;
  try {
    if(blue) {
      oldDir=mkdtempSync(join(toolDir,'.blue-rehearsal-'));
      const archive=join(oldDir,'source.tar');
      execFileSync('git',['-c','safe.directory='+root.replaceAll('\\','/').replace(/\/$/,''), 'archive','--format=tar','-o',archive,blueRevision,'tools/'+tool+'/src','tools/'+tool+'/package.json'],{cwd:root});
      execFileSync('tar',['-xf',archive,'-C',oldDir]);
    }
    const portProbe=createServer();
    await new Promise(resolve=>portProbe.listen(0,'127.0.0.1',resolve));
    const port=portProbe.address().port;
    await new Promise(resolve=>portProbe.close(resolve));
    const cwd=blue?join(oldDir,'tools',tool):toolDir;
    child=spawn(process.execPath,['src/server.js'],{cwd,stdio:['ignore','ignore','pipe'],windowsHide:true,env:{
      PATH:process.env.PATH,SystemRoot:process.env.SystemRoot || '',PORT:String(port),DATABASE_URL:databaseUrl,
      AJTOOL_ENVIRONMENT:'staging',CORE_PUBLISH:'shadow',POLL_ENABLED:'false',TOOL_API_KEY:randomBytes(32).toString('hex')
    }});
    let diagnostic='';
    child.stderr.on('data',chunk=>{diagnostic=(diagnostic+chunk).slice(-2500);});
    for(let i=0;i<80;i++) {
      if(child.exitCode!==null) throw Error(tool+' exited before readiness, code '+child.exitCode+' '+diagnostic.replaceAll(databaseUrl,'[fixture database]').replaceAll(new URL(databaseUrl).password,'[redacted]'));
      let response;
      try {response=await fetch('http://127.0.0.1:'+port+'/ready',{signal:AbortSignal.timeout(1000)});} catch {}
      if(response?.ok) {
        const ready=await response.json();
        assert.equal(ready.tool,tool.replaceAll('-','_'));assert.equal(ready.persistence.durable,true);
        assert.equal(ready.publish,'shadow');assert.equal(ready.poller.enabled,false);return;
      }
      await delay(100);
    }
    throw Error(tool+' readiness timed out');
  } finally {
    if(child && child.exitCode===null && child.signalCode===null) {
      const closed=new Promise(resolve=>child.once('close',resolve));child.kill();await closed;
    }
    if(oldDir) rmSync(oldDir,{recursive:true,force:true});
  }
}

export async function rehearseTransition({owner,url,pg,file,t}) {
  const connect=async name=>{
    const c=new pg.Client({connectionString:url('fixture_owner').replace(/postgres$/,name)});
    await c.connect();return c;
  };
  const clone=async(name,source)=>{
    // Names below are test constants. PostgreSQL clones only quiescent sources.
    await owner.query('CREATE DATABASE '+name+' TEMPLATE '+source);
    await owner.query('REVOKE CREATE,TEMPORARY ON DATABASE '+name+' FROM PUBLIC');
  };
  await clone('blue003','postgres');
  const blue=await connect('blue003');
  let baseline;
  try {
    for(const tool of ['calculate_cpk_ppk','run_msa_analysis']) {
      await blue.query("INSERT INTO runtime_identity(tool,environment,publish_mode,schema_version) VALUES($1,'staging','shadow','003')",[tool]);
      await blue.query("INSERT INTO consumer_cursors(name,seq) VALUES($1,12)",['subscription:'+tool]);
      await blue.query("INSERT INTO event_inbox(tool,event_id,consumer,source_seq,raw_input,canonical_input,input_hash,outcome) VALUES($1,$2,$1,12,'{}','{}','fixture','processed')",[tool,tool+'-parent']);
      const text=JSON.stringify({event_id:tool+'-child',module:{id:tool}});
      await blue.query("INSERT INTO event_outbox(tool,event_id,publication_key,mode,destination_id,envelope_text,envelope_hash,state) VALUES($1,$2,$2,'live','fixture',$3,$4,'retry_wait')",[tool,tool+'-child',text,createHash('sha256').update(text).digest('hex')]);
      await blue.query("INSERT INTO manual_commands(tool,command_id,command_type,command_hash,status,result) VALUES($1,'manual','fixture','hash','completed','{}')",[tool]);
    }
    await blue.query(`
      INSERT INTO spec_cache(part_id,characteristic_id,usl,lsl,version) VALUES('sample','width',12,9,'r1');
      INSERT INTO settings(key,doc,version,updated_at) VALUES('fixture','{"enabled":true}',1,now());
      INSERT INTO settings_history(key,version,after,at) VALUES('fixture',1,'{"enabled":true}',now());
      INSERT INTO event_rejections(tool,event_id,code,reason) SELECT tool,event_id,'fixture','synthetic ledger' FROM event_inbox;
      INSERT INTO outbox_attempts(outbox_id,attempt_no,outcome,finished_at) SELECT outbox_id,1,'temporary',now() FROM event_outbox;
      INSERT INTO delivery_gates(tool,destination,state) VALUES('calculate_cpk_ppk','fixture','closed');
    `);
    baseline=await inventory(blue);
    assert.ok(Object.values(baseline).every(table=>table.count>0));
    assert.equal(baseline.event_outbox.count,2);
  } finally {await blue.end();}
  await clone('snapshot003','blue003');
  const wrapper=file('migrate-organization.sql');
  const ddl=file('migrations/004-organization-isolation.sql').replaceAll('\r\n','\n');
  assert.ok(wrapper.includes(createHash('sha256').update(ddl).digest('hex')));
  // Use the checked-in transaction, expanding only its psql directives for pg.
  const sql=wrapper.replace(/^\\set ON_ERROR_STOP on\r?\n/m,'')
    .replace("\\ir migrations/004-organization-isolation.sql",()=>ddl)
    .replace(":'runtime_role'","'fixture_runtime'");
  for(const [tool,green] of [['calculate-cpk-ppk','green_cpk'],['run-msa-analysis','green_msa']]) {
    await clone(green,'snapshot003');
    const c=await connect(green);
    try {
      assert.deepEqual(await inventory(c),baseline);
      await assert.rejects(c.query(sql.replace("'fixture_runtime'","'fixture_owner'")),/dedicated unprivileged runtime role/);
      await c.query('ROLLBACK');
      // Fail after DDL and ledger registration, immediately before COMMIT.
      await assert.rejects(c.query(sql.replace(/COMMIT;\s*$/,'SELECT 1/0; COMMIT;')),e=>e.code==='22012');
      await c.query('ROLLBACK');
      assert.equal((await c.query("SELECT to_regclass('public.tenant_quarantine') q")).rows[0].q,null);
      assert.deepEqual(await inventory(c),baseline);
      assert.equal((await c.query("SELECT count(*) FROM schema_migrations WHERE version='004'")).rows[0].count,'0');
      await c.query('SELECT public.ajtool_validate_schema()');
      await c.query(sql);
      assert.deepEqual(await inventory(c),baseline);
      assert.equal((await c.query("SELECT count(*) FROM runtime_identity WHERE schema_version='004'")).rows[0].count,'2');
      assert.equal((await c.query("SELECT count(*) FROM event_outbox WHERE state='retry_wait' AND organization_id IS NULL")).rows[0].count,'2');
      const legacyTables=tables.filter(name=>!['consumer_cursors','runtime_identity','schema_migrations'].includes(name));
      for (const table of legacyTables) {
        assert.equal((await c.query('SELECT count(*) FROM public.'+table+' WHERE organization_id IS NOT NULL')).rows[0].count,'0');
      }
      const guarded=await c.query("SELECT relname FROM pg_class WHERE relnamespace='public'::regnamespace AND relrowsecurity AND relforcerowsecurity AND relname=ANY($1)",[legacyTables]);
      assert.equal(guarded.rowCount,legacyTables.length);
      await launch(tool,url('fixture_runtime').replace(/postgres$/,green),false);
      assert.deepEqual(await inventory(c),baseline);
    } finally {await c.end();}
    const rollback=green+'_rollback';
    await clone(rollback,'snapshot003');
    await launch(tool,url('fixture_runtime').replace(/postgres$/,rollback),true);
    const old=await connect(rollback);
    try {
      assert.deepEqual(await inventory(old),baseline);
      assert.equal((await old.query("SELECT count(*) FROM runtime_identity WHERE schema_version='003'")).rows[0].count,'2');
    } finally {await old.end();}
    t.diagnostic('Canonical 003 inventory SHA-256 '+createHash('sha256').update(JSON.stringify(baseline)).digest('hex'));
    t.diagnostic(tool+' green 004 ready, old 003 ready after restore; 13 table inventories equal, 2 legacy retries preserved; forced failure rolled back');
  }
}
