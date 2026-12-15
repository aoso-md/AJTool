import test from 'node:test';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {randomBytes} from 'node:crypto';
import { createRequire } from 'node:module';
const backend = createRequire(new URL('../../tools/calculate-cpk-ppk/package.json',import.meta.url));
const { SignJWT, generateKeyPair } = backend('jose');

for (const [tool,type] of [['calculate-cpk-ppk','CAPABILITY_BELOW_TARGET'],['run-msa-analysis','MSA_VALIDATED']]) {
  const root = '../../tools/'+tool+'/src/platform/';
  const { tenantGate, organization, withOrganization, verifyToken, issuer, subscribed, toolName } = await import(root+'tenant.js');
  const {buildRoot,buildChild} = await import(root+'ies.js');
  const org='3751swpd4m1z', other='isolated-second-org';
  const options={audience:'urn:fixture:'+tool,read:'read:fixture',write:'write:fixture'};
  const keys = await generateKeyPair('RS256');
  const sign = (claims={},key=keys.privateKey) => new SignJWT({organization_id:org,scope:options.read,sub:'fixture-user',iss:issuer,aud:options.audience,exp:Math.floor(Date.now()/1000)+120,...claims})
    .setProtectedHeader({alg:'RS256'}).sign(key);
  async function request(token,{entitled=async()=>true,method='GET'}={}) {
    const req={method,headers:token?{authorization:'Bearer '+token}:{},body:{organization_id:other},query:{organization_id:other}};
    let status=200,body;
    const res={set(){},status(value){status=value;return this;},json(value){body=value;}};
    let observed;
    await tenantGate({options:()=>options,verify:(jwt,opts)=>verifyToken(jwt,opts,keys.publicKey),entitled})(req,res,()=>{observed=organization();});
    return {status,body,observed};
  }
  test(tool+' validates signature, resource, issuer, expiration, scope and organization',async()=>{
    const invalidKey=(await generateKeyPair('RS256')).privateKey;
    for (const token of [null,await sign({organization_id:null}),await sign({exp:1}),await sign({iss:'other'}),await sign({aud:'urn:logto:organization:'+org}),await sign({},invalidKey)]) {
      assert.equal((await request(token)).status,401);
    }
    assert.equal((await request(await sign(),{method:'POST'})).status,403);
    assert.equal((await request(await sign({scope:options.write}),{method:'POST'})).observed,org);
    assert.equal((await request(await sign())).observed,org);
  });
  test(tool+' browser login binds signed organization grant to subject, cookie and API',async()=>{
    const {createAuthGateway}=await import(root+'auth/auth-gateway.js');
    const {resolveAuthConfig}=await import(root+'auth/oidc-config.js');
    const localRequire=createRequire(new URL('../../tools/'+tool+'/package.json',import.meta.url));
    const oidc=await import(pathToFileURL(localRequire.resolve('openid-client')).href);
    const config=resolveAuthConfig({OIDC_ISSUER:issuer,OIDC_CLIENT_ID:'fixture-browser',OIDC_CLIENT_SECRET:'synthetic-only',
      OIDC_REDIRECT_URI:'https://fixture.test/auth/callback',SESSION_SECRET:randomBytes(32).toString('hex')});
    const provider=new oidc.Configuration({issuer,authorization_endpoint:issuer+'/auth',token_endpoint:issuer+'/token'},config.clientId,config.clientSecret);
    Object.assign(process.env,{ORCA_API_RESOURCE:options.audience,ORCA_READ_SCOPE:options.read,ORCA_WRITE_SCOPE:options.write});
    let nonce, granted=org;
    provider[oidc.customFetch]=async(_url,init)=>{
      const params=new URLSearchParams(init.body);
      if (params.get('grant_type')==='refresh_token') {
        assert.equal(params.get('organization_id'),org);assert.equal(params.get('resource'),options.audience);
        return Response.json({token_type:'Bearer',access_token:await sign({organization_id:granted})});
      }
      assert.equal(params.get('grant_type'),'authorization_code');
      const idToken=await sign({aud:config.clientId,iat:Math.floor(Date.now()/1000),nonce});
      return Response.json({token_type:'Bearer',access_token:'initial-unscoped-token',refresh_token:'fixture-refresh',id_token:idToken});
    };
    const gateway=createAuthGateway(config,{discoverProvider:async()=>provider,verifyOrganizationToken:(jwt,opts)=>verifyToken(jwt,opts,keys.publicKey),log:{error(){}}});
    const response=()=>({headers:{},set(){},setHeader(k,v){this.headers[k]=v;},redirect(code,url){this.code=code;this.url=url;},status(code){this.code=code;return this;},json(){}});
    async function login(){
      const start=response();await gateway.handleRoute({query:{organization_id:org}},start,'login');
      const params=new URL(start.url).searchParams;
      assert.ok(params.get('scope').split(' ').includes('offline_access'));assert.equal(params.get('resource'),options.audience);
      nonce=params.get('nonce');
      const handshake=start.headers['set-cookie'].find(s=>s.startsWith('oidc_handshake=')&&!s.startsWith('oidc_handshake=;')).split(';')[0];
      const finish=response();await gateway.handleRoute({headers:{cookie:handshake},originalUrl:'/auth/callback?code=fixture&state='+params.get('state')},finish,'callback');
      return finish;
    }
    const finish=await login();assert.equal(finish.code,302);
    const cookie=finish.headers['set-cookie'][0].split(';')[0];
    const session=gateway.currentSession({headers:{cookie}});
    assert.equal(session.tenant.org,org);assert.ok(session.exp<=session.tenant.exp);
    let observed;
    await tenantGate({options:()=>options,entitled:async()=>true})({method:'GET',headers:{},caller:{kind:'user',session}},response(),()=>{observed=organization();});
    assert.equal(observed,org);
    granted=other;assert.equal((await login()).code,502);
  });
  test(tool+' binds machine transport and authentic receipts to the approved staging endpoint',async t=>{
    const {createRuntimeCoreClient}=await import(root+'core-client.js');
    const {consumeOwned}=await import(root+'tenant-input.js');
    const {fromCore}=await import(root+'ies.js');
    const trusted='https://staging-core.example.test/api/v1';
    const env={AJTOOL_ENVIRONMENT:'staging',ORCA_STAGING_CORE_ENDPOINT:trusted};
    const saved=Object.fromEntries(['AJTOOL_ENVIRONMENT','ORCA_STAGING_CORE_ENDPOINT','ORCA_CORE_OWNERSHIP_CONTRACT'].map(k=>[k,process.env[k]]));
    t.after(()=>{for(const [k,v] of Object.entries(saved)) {if(v===undefined) delete process.env[k];else process.env[k]=v;}});
    Object.assign(process.env,env,{ORCA_CORE_OWNERSHIP_CONTRACT:'producer-organization-v1'});
    let reads=0;
    const options={baseUrl:trusted,apiKey:'fixture',fetchImpl:async(url,init)=>{
      reads++;assert.equal(url.origin,new URL(trusted).origin);assert.equal(init.redirect,'error');
      assert.equal(init.headers['x-api-key'],'fixture');
      return Response.json({events:[{event_id:'ffffffff-ffff-4fff-8fff-ffffffffffff',seq:1,module_id:'fixture',metadata:{organization_id:org}}]});
    }};
    for(const endpoint of ['', 'http://staging-core.example.test/api/v1',trusted+'?x=1',trusted+'#anchor',
        'https://fixture@staging-core.example.test/api/v1','https://api-events.orcalabs.mx/api/v1']) {
      assert.throws(()=>createRuntimeCoreClient(options,{...env,ORCA_STAGING_CORE_ENDPOINT:endpoint}));
    }
    assert.throws(()=>createRuntimeCoreClient({...options,baseUrl:'https://other.example.test'},env));
    assert.throws(()=>createRuntimeCoreClient(options,{AJTOOL_ENVIRONMENT:'production',ORCA_STAGING_CORE_ENDPOINT:trusted}));
    const noKey=createRuntimeCoreClient({...options,apiKey:''},env);
    await assert.rejects(noKey.subscription(tool,0));assert.equal(reads,0);
    const core=createRuntimeCoreClient(options,env);
    const row=(await core.subscription(tool,0)).events[0];
    const call=event=>consumeOwned({core,event,entitled:async()=>true,process:()=>organization()});
    assert.equal(await call(fromCore(row)),org);
    await assert.rejects(call(fromCore({...row})),/Unverified/);
    const changed=fromCore(row);changed.metadata={organization_id:other};
    await assert.rejects(call(changed),/Unverified/);
    delete process.env.ORCA_CORE_OWNERSHIP_CONTRACT;
    await assert.rejects(call(fromCore(row)),/unconfirmed/);
  });
  test(tool+' denies missing subscriptions and unavailable central database',async()=>{
    assert.equal((await request(await sign(),{entitled:async()=>false})).body.error,'subscription_required');
    assert.equal((await request(await sign(),{entitled:async()=>{throw Error();}})).status,503);
  });
  test(tool+' output organization and deterministic lineage',()=>{
    const parent={eventId:'synthetic-parent',asset:{asset_id:'fixture'},metadata:{organization_id:org}};
    const fields={toolId:tool,toolVersion:'test',type,data:{},asset:parent.asset,seed:'fixture'};
    assert.throws(()=>buildRoot(fields));
    const event=withOrganization(org,()=>buildChild({...fields,parent}));
    assert.equal(event.metadata.organization_id,org); assert.equal(event.causation_id,parent.eventId);
    assert.throws(()=>withOrganization(other,()=>buildChild({...fields,parent})));
    assert.throws(()=>withOrganization(org,()=>buildRoot({...fields,metadata:{organization_id:other}})));
    assert.notEqual(withOrganization(org,()=>buildRoot(fields)).event_id,withOrganization(other,()=>buildRoot(fields)).event_id);
  });
}
