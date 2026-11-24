import test from 'node:test';
import assert from 'node:assert/strict';
import { createCoreClient } from '../src/platform/core-client.js';

test('durable publication requires an acknowledgment for this ID and an exact positive sequence', async () => {
  const envelope = {event_id:'fixture-id'};
  for (const body of [{}, {status:'accepted',seq:3}, {status:'accepted',event_id:'other',seq:3},
    {status:'accepted',event_id:'fixture-id'}, {status:'duplicate',event_id:'fixture-id',seq:3}]) {
    const core = createCoreClient({baseUrl:'http://127.0.0.1',apiKey:'test',
      fetchImpl:async()=>new Response(JSON.stringify(body),{status:201})});
    await assert.rejects(core.publishText(JSON.stringify(envelope)), /acknowledgement/);
  }
});
