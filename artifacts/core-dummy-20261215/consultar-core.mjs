import {execute} from './publicar.mjs';
import {writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
const receipt = {timestamp:new Date().toISOString(),mode:'dry-run'};
const file = 'receipt-'+randomUUID()+'.json';
writeFileSync(file,JSON.stringify({...receipt,status:'started'}),{flag:'wx',mode:0o600});
try {
  let key = '';
  for await (const chunk of process.stdin) key += chunk;
  if (!key.trim() || /[\r\n]/.test(key.trim())) throw Error('input');
  await execute({mode:'dry-run',key:key.trim(),approve:async()=>false,confirm:async()=>false,receipt,
    transport:(url,options)=>{
      if(options.method!=='GET'||url.origin!=='https://api-events.orcalabs.mx') throw Error('read-only');
      return fetch(url,options);
    }});
  if(receipt.preflight==='absent_from_expected_chain') receipt.status='absent_from_expected_chain';
} catch {
  receipt.status='read_failed';
} finally {
  writeFileSync(file,JSON.stringify(receipt,null,2));
  console.log('HTTP de lectura:',receipt.preflightHttp??'sin respuesta','| Estado:',receipt.status);
  if(receipt.readback) console.log('Evento verificado:',receipt.eventId,'| Secuencia:',receipt.seq);
  console.log('Acuse:',file);
}
