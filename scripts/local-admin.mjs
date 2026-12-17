import { randomBytes, randomUUID, scrypt as scryptCallback } from 'node:crypto';
import { promisify } from 'node:util';
import pg from 'pg';
import { z } from 'zod';

const [operation, emailInput] = process.argv.slice(2);
const email = emailInput?.trim().toLowerCase();
const valid = z.email().safeParse(email).success;
if (operation === 'validate-email') {
  if (!valid) console.error('Informe um e-mail válido para o administrador.');
  process.exit(valid ? 0 : 1);
}
const password = process.env.TR_CONTROL_LOCAL_ADMIN_PASSWORD;
const connectionString = process.env.TR_CONTROL_LOCAL_ADMIN_DATABASE_URL;
if (!['create', 'reset'].includes(operation) || !valid
  || !password || password.length < 14 || !connectionString) {
  console.error('Uso: npm run local:admin -- create|reset email@empresa; configure URL administrativa e senha temporária (14+ caracteres) em variáveis de ambiente.');
  process.exit(1);
}
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(connectionString).hostname)) {
  console.error('Operação recusada: PostgreSQL deve estar no próprio servidor local.');
  process.exit(1);
}
const salt = randomBytes(32);
const key = await promisify(scryptCallback)(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const encoded = `scrypt$32768$8$1$${salt.toString('hex')}$${key.toString('hex')}`;
const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000 });
try {
  await client.connect();
  await client.query('begin');
  if (operation === 'create') {
    await client.query('lock table local_control.users in share row exclusive mode');
    const existing = await client.query('select count(*)::int as count from local_control.users');
    if (existing.rows[0].count !== 0) throw new Error('O administrador inicial já existe. Cadastros seguintes exigem fluxo de gestão de usuários e permissões.');
    const id = randomUUID();
    await client.query('insert into auth.users(id) values($1)', [id]);
    await client.query('insert into local_control.users(id,email,password_hash) values($1,$2,$3)', [id, email, encoded]);
  } else {
    const result = await client.query(`update local_control.users set password_hash=$2,password_changed_at=now(),
      failed_attempts=0,locked_until=null where email=$1 returning id`, [email, encoded]);
    if (!result.rowCount) throw new Error('Usuário local não encontrado.');
    await client.query('update local_control.sessions set revoked_at=now() where user_id=$1 and revoked_at is null', [result.rows[0].id]);
  }
  await client.query('commit');
  console.log(operation === 'create' ? 'Administrador inicial criado.' : 'Senha alterada; sessões revogadas.');
} catch (error) {
  await client.query('rollback').catch(() => {});
  console.error(error instanceof Error ? error.message : 'Falha administrativa.');
  process.exitCode = 1;
} finally { await client.end(); }
