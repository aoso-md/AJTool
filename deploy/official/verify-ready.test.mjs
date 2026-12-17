import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { matchesRelease } from './verify-ready.mjs';

const read = name => readFileSync(new URL('../../' + name, import.meta.url), 'utf8');
const workflow = read('.github/workflows/deploy-railway.yml');
const sha = 'a'.repeat(40);

test('manual deployment requires a single approved target, revision and recovery receipt', () => {
  assert.doesNotMatch(workflow, /^  push:|desplegar_todo|matrix:/m);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /inputs.revision == github.sha/);
  assert.match(workflow, /test "\$APPROVED" = "\$GITHUB_SHA"/);
  assert.match(workflow, /railway up --service "\$SERVICE" --ci/);
  assert.match(workflow, /verify-ready.mjs "\$SERVICE" "\$GITHUB_SHA"/);
  assert.match(read('railway.toml'), /healthcheckPath = "\/ready"/);
});

for (const service of ['calculate-cpk-ppk', 'run-msa-analysis']) {
  test(service + ' rejects healthy but stale, non-durable or active instances', () => {
    const tool = service.replaceAll('-', '_');
    const good = { tool, buildRevision: sha, status:'ready', persistence:{tier:'postgres', durable:true},
      publish:'shadow', poller:{enabled:false} };
    assert.equal(matchesRelease(good, service, sha), true);
    for (const change of [{tool:'other'}, {buildRevision:null}, {buildRevision:'b'.repeat(40)},
      {status:'not_ready'}, {persistence:{tier:'memory', durable:false}}, {publish:'live'}, {poller:{enabled:true}}]) {
      assert.equal(matchesRelease({...good,...change}, service, sha), false);
    }
    const docker = read('docker/' + tool + '.Dockerfile');
    assert.ok(docker.includes('COPY tools/' + service + '/src ./src'));
    assert.ok(docker.includes('COPY db/review/certs/supabase-prod-ca-2021.crt'));
    assert.ok(read('docker/' + tool + '.Dockerfile.dockerignore').includes('!db/review/certs/supabase-prod-ca-2021.crt'));
  });
}
