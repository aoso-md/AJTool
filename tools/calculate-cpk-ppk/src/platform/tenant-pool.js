import { organization } from './tenant.js';

// Set tenant context only inside the transaction on its checked-out client.
export function scopedPool(pool) {
  const org = organization() ?? '';
  const bind = client => client.query("SELECT set_config('ajtool.organization_id',$1,true)", [org]);
  return {
    async query(sql, values) {
      const client = await pool.connect();
      let broken;
      try {
        await client.query('BEGIN');
        await bind(client);
        const result = await client.query(sql,values);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        try { await client.query('ROLLBACK'); } catch (failure) { broken = failure; }
        throw error;
      } finally { client.release(broken); }
    },
    async connect() {
      const client = await pool.connect();
      return {
        on: client.on.bind(client), removeListener: client.removeListener.bind(client),
        release: client.release.bind(client),
        async query(sql,values) {
          const result = await client.query(sql,values);
          if (typeof sql === 'string' && /^BEGIN\b/i.test(sql)) await bind(client);
          return result;
        }
      };
    }
  };
}
