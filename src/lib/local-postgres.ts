import 'server-only';
import pg from 'pg';

declare global { var __trControlLocalPool: InstanceType<typeof pg.Pool> | undefined; }

export function localPool() {
  const connectionString = process.env.TR_CONTROL_LOCAL_DATABASE_URL;
  if (!connectionString) throw new Error('TR_CONTROL_LOCAL_DATABASE_URL não configurada.');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(connectionString).hostname))
    throw new Error('O banco operacional precisa estar no servidor local.');
  globalThis.__trControlLocalPool ??= new pg.Pool({
    connectionString, max: 12, connectionTimeoutMillis: 4000,
    idleTimeoutMillis: 30000, application_name: 'tr-control-local',
  });
  return globalThis.__trControlLocalPool;
}

export async function localIdentityQuery(userId: string, sql: string, params: unknown[] = []) {
  const connection = await localPool().connect();
  try {
    await connection.query('begin');
    await connection.query('set local role authenticated');
    await connection.query("select set_config('request.jwt.claim.sub',$1,true)", [userId]);
    const result = await connection.query(sql, params);
    await connection.query('commit');
    return result;
  } catch (error) {
    await connection.query('rollback');
    throw error;
  } finally { connection.release(); }
}

