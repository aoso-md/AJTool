import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execute, requestIsolation} from './publicar.mjs';

const event = JSON.parse(readFileSync(new URL('./envelope.json',import.meta.url)));
const reference = 'Operador ORCA — WhatsApp 2026-12-15 12:57–12:58 — MSA_VALIDATED/unacceptable — organización de ensayo';
const key = 'mock-secret';
async function simulate(ref, decision, confirm, receipt) {
  const answers = [ref, decision];
  return execute({
    mode:'publish', key, receipt,
    approve:()=>requestIsolation(async()=>answers.shift(),receipt,key),
    confirm:async()=>confirm,
    transport:async(url, options)=>{
      assert.equal(options.method,'GET');
      return Response.json({correlation_id:event.correlation_id,count:0,events:[]});
    }
  });
}
test('long Unicode correspondence passes parsing but cannot authorize a POST', async()=>{
  const r={};
  await assert.rejects(simulate(reference,'',true,r),/isolation_unconfirmed/);
  assert.match(r.referenceSha256,/^[a-f0-9]{64}$/);
  assert.equal(r.postAttempted,false);
  assert.equal(r.isolationApproval,null);
});
test('explicit isolation still requires a separate publication confirmation',async()=>{
  const r={};
  await assert.rejects(simulate(reference,'AISLADO',false,r),/confirmation_missing/);
  assert.equal(r.postAttempted,false);
  assert.equal(r.isolationApproval.referenceSha256,r.referenceSha256);
  assert.ok(!JSON.stringify(r).includes(reference));
});
test('invalid, blank and sensitive references stay blocked',async()=>{
  for(const ref of ['', 'a'.repeat(241), 'note\nAISLADO',key]){
    const r={};
    await assert.rejects(simulate(ref,'AISLADO',true,r),ref?/invalid_reference/:/approval_missing/);
    assert.equal(r.postAttempted,false);
    assert.equal(r.referenceSha256,undefined);
  }
});
