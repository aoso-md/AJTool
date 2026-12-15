import test from 'node:test';
import assert from 'node:assert/strict';
import { createCoreClient } from '../src/platform/core-client.js';

for (const method of ['publish', 'publishText']) {
  const event = { event_id: 'fixture-id' };
  const input = method === 'publish' ? event : JSON.stringify(event);
  const make = fetchImpl => createCoreClient({ baseUrl: 'https://fixture.invalid', apiKey: 'fixture', fetchImpl });
  const accepted = { status: 'accepted', event_id: event.event_id, seq: 42 };
  const invalid = [
    [201, { ...accepted, seq: undefined }], [201, { ...accepted, event_id: undefined }],
    [201, { ...accepted, event_id: 'other' }], [202, accepted], [201, 'invalid-json'],
    [200, { ...accepted, status: 'duplicate', event_id: 'other' }], [200, accepted],
    [201, { ...accepted, status: 'duplicate' }], [201, { ...accepted, seq: 0 }],
    [201, { ...accepted, seq: Number.MAX_SAFE_INTEGER + 1 }]
  ];
  test(method + ' rejects incomplete or unrelated acknowledgements', async () => {
    for (const [status, body] of invalid) {
      const client = make(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), {status}));
      await assert.rejects(client[method](input), { kind: 'protocol', status });
    }
  });

  test(method + ' reconciles a lost acknowledgement using the same event bytes', async () => {
    const stored = new Set();
    const requests = [];
    const client = make(async (_url, options) => {
      requests.push(options.body);
      const id = JSON.parse(options.body).event_id;
      if (!stored.has(id)) {
        stored.add(id);
        throw new DOMException('Timeout', 'TimeoutError');
      }
      return Response.json({ event_id: id, status: 'duplicate', seq: '9007199254740993' }, {status: 200});
    });
    await assert.rejects(client[method](input), { kind: 'retryable' });
    const receipt = await client[method](input);
    assert.equal(receipt.outcome, 'duplicate');
    assert.equal(receipt.seq, '9007199254740993');
    assert.equal(receipt.eventId, event.event_id);
    assert.equal(stored.size, 1);
    assert.deepEqual(requests, [JSON.stringify(event), JSON.stringify(event)]);
  });
}
