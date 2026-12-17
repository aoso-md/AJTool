import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const domains = new Map([
  ['calculate-cpk-ppk', 'ccp.orcalabs.mx'],
  ['run-msa-analysis', 'rma.orcalabs.mx']
]);

export function matchesRelease(body, service, sha) {
  return domains.has(service) && /^[a-f0-9]{40}$/.test(sha) &&
    body?.status === 'ready' && body.tool === service.replaceAll('-', '_') &&
    body.buildRevision === sha && body.persistence?.tier === 'postgres' &&
    body.persistence.durable === true && body.publish === 'shadow' && body.poller?.enabled === false;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , service, sha] = process.argv;
  if (!domains.has(service) || !/^[a-f0-9]{40}$/.test(sha)) throw Error('Invalid release target');
  const url = 'https://' + domains.get(service) + '/ready';
  for (let attempt = 1; attempt <= 30; attempt++) {
    try {
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(8000) });
      if (response.status === 200 && matchesRelease(await response.json(), service, sha)) {
        console.log('Verified', service, sha);
        break;
      }
    } catch {
      // Allow transient connection failures while the new instance starts.
    }
    if (attempt === 30) throw Error('Could not verify the approved durable release');
    await sleep(10000);
  }
}
