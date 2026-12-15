import { isDeepStrictEqual } from 'node:util';
import { fromCore } from './ies.js';
import { trustedCoreEndpoint } from './core-client.js';
import { validOrg, withOrganization, subscribed } from './tenant.js';
import { digest } from './reliability.js';

// Call only on the authenticated subscription/query response, never on /invoke.
// Until Core guarantees producer-to-organization binding, leave the cursor alone.
export async function consumeOwned({ core, store, event, cursor, process: handle, entitled = subscribed }) {
  requireOwnershipContract(core);
  if (!core.isSubscriptionReceipt?.(event.rawReceipt) || !isDeepStrictEqual(event, fromCore(event.rawReceipt))) throw new Error('Unverified Core receipt');
  const org = event.metadata?.organization_id;
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(event.eventId) || !event.module?.id || !validOrg(org)) {
    return store.quarantineInput(cursor, digest(event.rawReceipt ?? event), 'missing_event_identity_or_organization');
  }
  if (!await entitled(org)) return store.quarantineInput(cursor, digest(event.rawReceipt ?? event), 'inactive_subscription');
  return withOrganization(org, handle);
}

export function requireOwnershipContract(core) {
  if (!core.configured || core.baseUrl !== trustedCoreEndpoint() ||
      process.env.ORCA_CORE_OWNERSHIP_CONTRACT !== 'producer-organization-v1') {
    throw new Error('Core ownership contract unconfirmed');
  }
}
