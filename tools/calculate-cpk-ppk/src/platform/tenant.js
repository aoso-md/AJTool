import { AsyncLocalStorage } from 'node:async_hooks';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import pg from 'pg';

export const toolName = 'ccp';
export const issuer = 'https://pfwk8f.logto.app/oidc';
const jwks = createRemoteJWKSet(new URL(issuer + '/jwks'));
const context = new AsyncLocalStorage();
export const organization = () => context.getStore();
export const validOrg = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
export function withOrganization(id, fn) {
  if (!validOrg(id)) throw new Error('Organization required');
  return context.run(id, fn);
}
export function tokenOptions(env = process.env) {
  const { ORCA_API_RESOURCE: audience, ORCA_READ_SCOPE: read, ORCA_WRITE_SCOPE: write } = env;
  if (!audience || !read || !write || read === write || /\s/.test(read + write)) {
    throw new Error('Missing organization API resource or distinct scopes');
  }
  return { audience, read, write };
}
export async function verifyToken(token, options, key = jwks) {
  const { payload } = await jwtVerify(token, key, { issuer, audience: options.audience,
    algorithms: ['RS256','ES384','ES256'], requiredClaims: ['sub','exp','organization_id','scope'] });
  if (!validOrg(payload.organization_id) || typeof payload.scope !== 'string' || typeof payload.sub !== 'string' || !payload.sub) {
    throw new Error('Invalid organization token');
  }
  return { audience:options.audience, org: payload.organization_id, scopes: payload.scope.split(' '), sub: payload.sub, exp: payload.exp };
}

let subscriptions;
function subscriptionDb() {
  if (!subscriptions) {
    const url = new URL(process.env.ORCA_SUBSCRIPTIONS_READ_URL);
    if (!['postgres:','postgresql:'].includes(url.protocol) || url.search || url.hash) throw new Error('Invalid subscriptions connection');
    subscriptions = new pg.Pool({ connectionString: url.href, ssl: { rejectUnauthorized: true },
      options: '-c default_transaction_read_only=on', max: 3, connectionTimeoutMillis: 3000, statement_timeout: 3000 });
    subscriptions.on('error', () => {});
  }
  return subscriptions;
}
export async function subscribed(org, db = subscriptionDb()) {
  const result = await db.query(
    "SELECT 1 FROM public.subscriptions WHERE organization_id=$1 AND tool_name=$2 AND status='active' AND current_period_end>now() LIMIT 1",
    [org, toolName]);
  return result.rowCount === 1;
}

export function tenantGate({ verify = verifyToken, entitled = subscribed, options = tokenOptions } = {}) {
  return async (req, res, next) => {
    res.set('Cache-Control','private, no-store');
    let config;
    try { config = options(); } catch { return res.status(503).json({ error: 'tenant_configuration_required' }); }
    let identity = req.caller?.kind === 'user' && req.caller.session?.tenant;
    if (req.headers.authorization !== undefined) {
      const match = /^Bearer ([^\s]+)$/i.exec(req.headers.authorization);
      try { identity = match && await verify(match[1], config); } catch { identity = null; }
      if (identity) {
        // Only provisioned machine subjects may use the existing service-role path.
        const machines = (process.env.ORCA_M2M_SUBJECTS || '').split(',').map(id => id.trim()).filter(Boolean);
        req.caller = {kind:machines.includes(identity.sub) ? 'service' : 'user', subject:identity.sub, roles:[]};
      }
    }
    if (!identity || !validOrg(identity.org) || identity.audience !== config.audience || !Array.isArray(identity.scopes) || !Number.isFinite(identity.exp) || identity.exp <= Date.now()/1000) {
      return res.status(401).json({ error:'organization_token_required', login_url:'/auth/login' });
    }
    const required = ['GET','HEAD'].includes(req.method) ? config.read : config.write;
    if (!identity.scopes.includes(required)) return res.status(403).json({ error:'insufficient_scope' });
    try {
      if (!await entitled(identity.org)) return res.status(403).json({
        error:'subscription_required', subscription_url:'https://orcalabs.mx'
      });
    } catch { return res.status(503).json({ error:'subscriptions_unavailable' }); }
    return withOrganization(identity.org,next);
  };
}

export async function activeOrganizations() {
  const result = await subscriptionDb().query(
    "SELECT DISTINCT organization_id FROM public.subscriptions WHERE tool_name=$1 AND status='active' AND current_period_end>now()", [toolName]);
  return result.rows.map(row => row.organization_id);
}
