import 'server-only';
import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { cookies, headers } from 'next/headers';
import { localStation } from '@/lib/local-station';
import { localPool } from '@/lib/local-postgres';

const cookieName = 'tr_control_local_session';
const ttlSeconds = 12 * 60 * 60;
const dummyHash = `scrypt$32768$8$1$${'00'.repeat(32)}$${'00'.repeat(64)}`;
type LocalUser = { id: string; email: string };
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

async function validPassword(password: string, encoded: string) {
  const [method, n, r, p, salt, expected] = encoded.split('$');
  if (method !== 'scrypt' || n !== '32768' || r !== '8' || p !== '1' || !salt || !expected) return false;
  const actual = await new Promise<Buffer>((resolve, reject) =>
    scryptCallback(password, Buffer.from(salt, 'hex'), 64,
      { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (error, key) => error ? reject(error) : resolve(key)));
  const wanted = Buffer.from(expected, 'hex');
  return wanted.length === actual.length && timingSafeEqual(actual, wanted);
}

export async function localSignIn(emailInput: string, password: string): Promise<boolean> {
  const station = localStation(await headers(), process.env);
  if (!station) throw new Error('Acesso por terminal exige HTTPS e pareamento válidos.');
  const currentTerminal = station.terminal;
  const email = emailInput.trim().toLowerCase();
  const connection = await localPool().connect();
  let token: string | null = null;
  try {
    await connection.query('begin');
    const result = await connection.query('select id,email,password_hash,active,failed_attempts,locked_until from local_control.users where email=$1 for update', [email]);
    const user = result.rows[0];
    const locked = user?.locked_until && new Date(user.locked_until).getTime() > Date.now();
    const passwordMatches = !locked && await validPassword(password, user?.password_hash ?? dummyHash);
    const valid = Boolean(user?.active && passwordMatches);
    if (!valid) {
      if (user && !locked) await connection.query(`update local_control.users set failed_attempts=failed_attempts+1,
        locked_until=case when failed_attempts+1>=5 then now()+interval '15 minutes' else null end where id=$1`, [user.id]);
      await connection.query('insert into local_control.access_log(user_id,email,result,terminal_id) values($1,$2,$3,$4)',
        [user?.id ?? null, email, locked ? 'locked' : 'failure', currentTerminal]);
      await connection.query('commit');
      return false;
    }
    token = randomBytes(32).toString('base64url');
    await connection.query('update local_control.users set failed_attempts=0,locked_until=null where id=$1', [user.id]);
    await connection.query(`insert into local_control.sessions(token_hash,user_id,expires_at,terminal_id)
      values($1,$2,now()+interval '12 hours',$3)`, [tokenHash(token), user.id, currentTerminal]);
    await connection.query('insert into local_control.access_log(user_id,email,result,terminal_id) values($1,$2,$3,$4)',
      [user.id, email, 'success', currentTerminal]);
    await connection.query('commit');
  } catch (error) { await connection.query('rollback'); throw error; }
  finally { connection.release(); }
  if (!token) return false;
  (await cookies()).set(cookieName, token, {
    httpOnly: true, sameSite: 'strict', secure: station.secure,
    path: '/', maxAge: ttlSeconds,
  });
  return true;
}

export async function localUser(): Promise<LocalUser | null> {
  const token = (await cookies()).get(cookieName)?.value;
  if (!token) return null;
  const station = localStation(await headers(), process.env);
  if (!station) return null;
  const currentTerminal = station.terminal;
  const result = await localPool().query(`select u.id,u.email from local_control.sessions s
    join local_control.users u on u.id=s.user_id
    where s.token_hash=$1 and s.revoked_at is null and s.expires_at>now() and u.active
      and s.terminal_id is not distinct from $2::text`, [tokenHash(token), currentTerminal]);
  return result.rows[0] ?? null;
}

export async function localSignOut() {
  const store = await cookies();
  const token = store.get(cookieName)?.value;
  const station = localStation(await headers(), process.env);
  const currentTerminal = station?.terminal ?? null;
  if (token && station) await localPool().query(`with ended as (
      update local_control.sessions set revoked_at=now() where token_hash=$1 and revoked_at is null
        and terminal_id is not distinct from $2::text
      returning user_id
    ) insert into local_control.access_log(user_id,email,result,terminal_id)
      select u.id,u.email,'logout',$2 from ended join local_control.users u on u.id=ended.user_id`, [tokenHash(token), currentTerminal]);
  store.delete(cookieName);
}
