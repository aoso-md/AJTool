import { readFileSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { createCoreClient } from '../../tools/run-msa-analysis/src/platform/core-client.js';
import { digest, sequenceText } from '../../tools/run-msa-analysis/src/platform/reliability.js';

const base='https://api-events.orcalabs.mx/api/v1';
const id='c66201cb-dbef-55c4-991c-911879dd9416';
const parent='19a99437-5737-45aa-ae08-3d612da64907';
const asset='ENS-UI-CAL-RUIDOSO';
const checksum='dbd887b8e818d3bd0e40d63df355e8fa28a87af8ec4ef65f47b74640f7ec834f';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function requireThat(condition,reason){if(!condition) throw new Error(reason);}
function load(name){return readFileSync(new URL(name,import.meta.url));}
const safeReasons=new Set(['envelope_mismatch','source_mismatch','destination_mismatch','chain_unverified',
  'row_unverified','missing_machine_key','approval_missing','invalid_reference','isolation_unconfirmed','confirmation_missing','read_denied','read_failed',
  'ack_unverified','seq_mismatch','unverified_after_post','terminal_required','input_cancelled']);
function reason(error){return safeReasons.has(error.message)?error.message:'verification_failed';}
export async function execute({mode,key,approve,confirm,transport=fetch,receipt:r}){
  const bytes=load('envelope.json');
  requireThat(hash(bytes)===checksum,'envelope_mismatch');
  const text=bytes.toString('utf8'), event=JSON.parse(text);
  requireThat(event.event_id===id && event.module.id==='run_msa_analysis' &&
    event.event.type==='MSA_VALIDATED' && event.asset.asset_id===asset &&
    event.causation_id===parent && event.correlation_id===parent && event.metadata.organization_id==='3751swpd4m1z' && event.data.verdict==='unacceptable','envelope_mismatch');
  Object.assign(r,{mode,destination:base,eventId:id,envelopeSha256:checksum,payloadSha256:digest(event.data),
    machineKeyProvided:Boolean(key),postAttempted:false,postHttp:null,seq:null,readback:false,isolationApproval:null});
  requireThat(!process.env.ORCA_CORE_URL || [base,base+'/',new URL(base).origin].includes(process.env.ORCA_CORE_URL),'destination_mismatch');
  function send(url,options){
    const target=new URL(url);
    requireThat(target.origin===new URL(base).origin && target.pathname.startsWith('/api/v1/events'),'destination_mismatch');
    return transport(target,{...options,redirect:'error'});
  }
  async function get(path,stage){
    const res=await send(base+path,{method:'GET',headers:key?{'x-api-key':key}:{},signal:AbortSignal.timeout(10000)});
    r[stage]=res.status;
    requireThat(res.status!==401 && res.status!==403,'read_denied');
    requireThat(res.status===200,'read_failed');
    return res.json();
  }
  async function chain(stage){
    const result=await get('/events/chain/'+parent,stage);
    requireThat(result.correlation_id===parent && Array.isArray(result.events) && result.count===result.events.length &&
      result.events.every(row=>typeof row.event_id==='string'),'chain_unverified');
    const matches=result.events.filter(row=>row.event_id===id);
    requireThat(matches.length<=1,'chain_unverified');
    return matches[0];
  }
  async function verifyRow(seq){
    const n=BigInt(sequenceText(seq));
    requireThat(n>0n && n<=BigInt(Number.MAX_SAFE_INTEGER),'row_unverified');
    const result=await get('/events?'+new URLSearchParams({since_seq:String(n-1n),limit:'1',
      type:event.event.type,module_id:event.module.id,asset_id:asset}),'rowHttp');
    const row=result.events?.[0];
    requireThat(row && row.event_id===id && sequenceText(row.seq)===String(n) && row.asset_id===asset &&
      row.event_type===event.event.type && row.module_id===event.module.id && row.correlation_id===parent &&
      row.causation_id===parent && row.metadata?.organization_id===event.metadata.organization_id && digest(row.data)===r.payloadSha256,'row_unverified');
    r.storedOrganization=row.metadata.organization_id;r.producer=row.module_id;r.eventType=row.event_type;r.readback=true;r.seq=String(n);
  }
  const before=await chain('preflightHttp');
  if(before){await verifyRow(before.seq);r.status='already_present';return;}
  r.preflight='absent_from_expected_chain';
  r.isolationApproval=await approve();
  if(mode==='dry-run'){r.status=key && r.isolationApproval?'ready_subject_to_write_scope':'blocked';return;}
  requireThat(mode==='publish' && key,'missing_machine_key');
  requireThat(r.isolationApproval,'approval_missing');
  requireThat(await confirm(),'confirmation_missing');
  const client=createCoreClient({baseUrl:base,apiKey:key,fetchImpl:async (url,options)=>{
    r.postAttempted=true;
    const response=await send(url,options);r.postHttp=response.status;return response;
  }});
  let ack;
  try {ack=await client.publishText(text);}
  catch {
    // No automatic resend, even after a timeout or an invalid response.
    const row=await chain('postReadHttp');
    if(row) await verifyRow(row.seq);
    throw new Error(r.readback?'ack_unverified':'unverified_after_post');
  }
  r.ackOutcome=ack.outcome;r.ackSeq=sequenceText(ack.seq);
  const row=await chain('postReadHttp');
  requireThat(row && sequenceText(row.seq)===r.ackSeq,'seq_mismatch');
  await verifyRow(row.seq);
  r.status=ack.outcome;
}

async function question(prompt){
  const ui=createInterface({input:process.stdin,output:process.stderr});
  try{return (await ui.question(prompt)).trim();} finally{ui.close();}
}
async function secret(){
  const input=process.stdin;
  requireThat(input.isTTY && process.stderr.isTTY,'terminal_required');
  process.stderr.write('Clave de Core (entrada oculta, events:read y events:write): ');
  const previous=input.isRaw;input.setRawMode(true);input.resume();
  try{return await new Promise((resolve,reject)=>{
    let value='';
    function read(buffer){
      for(const ch of buffer.toString()){
        if(ch==='\r'||ch==='\n'||ch==='\x03'){
          input.off('data',read);
          if(ch==='\x03')reject(new Error('input_cancelled'));else resolve(value.trim());
          return;
        }
        if(ch==='\x7f'||ch==='\b')value=value.slice(0,-1);
        else if(ch>=' ' && ch<='~')value+=ch;
      }
    }
    input.on('data',read);
  });}finally{input.setRawMode(previous);input.pause();process.stderr.write('\n');}
}
export async function requestIsolation(ask, receipt, key) {
  const reference = (await ask('Referencia de ORCA (sin secretos, Enter cancela): ')).trim().normalize('NFC');
  if (!reference) return null;
  requireThat(!reference.includes(key) &&
    /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._,:/()\p{Pd}]{2,239}$/u.test(reference), 'invalid_reference');
  // Keep the reference separate from the operator's explicit isolation decision.
  receipt.referenceSha256 = hash(reference);
  const decision = await ask('Escriba AISLADO solo si verifico que no hay cambios de negocio: ');
  requireThat(decision === 'AISLADO', 'isolation_unconfirmed');
  return { referenceSha256: receipt.referenceSha256, asset, parent, confirmedUtc: new Date().toISOString() };
}

async function main(){
  const [mode,flag,...extra]=process.argv.slice(2);
  if(!['dry-run','publish'].includes(mode)||extra.length||(flag && !(mode==='dry-run' && flag==='--anonymous'))){
    console.error('node publicar.mjs dry-run [--anonymous] | publish');process.exitCode=2;return;
  }
  const r={timestamp:new Date().toISOString(),mode};
  const receipt=fileURLToPath(new URL('receipt-'+randomUUID()+'.json',import.meta.url));
  // Reserve writable receipt before any network operation.
  writeFileSync(receipt,JSON.stringify({...r,status:'started'}),{flag:'wx',mode:0o600});
  try{
    const key=flag?'':(process.env.ISOTOOLS_API_KEY?.trim() || await secret());
    await execute({mode,key,receipt:r,approve:async()=>{
      if(flag)return null;
      console.error('Confirme sólo con la ruta vigente verificada: Core admite este linaje sintético para 3751swpd4m1z; CCC y los demás consumidores no modificarán registros de negocio para MSA_VALIDATED/unacceptable. Si no está confirmado, cancele.');
      return requestIsolation(question, r, key);
    },confirm:async()=>await question('Enviar una vez al Core oficial. Escriba PUBLICAR '+id+': ')==='PUBLICAR '+id});
  }catch(error){r.status='blocked';r.reason=reason(error);}
  finally{writeFileSync(receipt,JSON.stringify(r,null,2));console.log(JSON.stringify(r,null,2));console.log('Acuse: '+receipt);}
  if(r.status==='blocked')process.exitCode=2;
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url)await main();
