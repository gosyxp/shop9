import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { z } from 'zod';

// The installer calls the same preflight without needing a password or a database.
for (const email of ['Nome+caixa@loja.example', ' gerente@loja.com.br ', 'vendas..loja@example.test',
  'sem.dominio@localhost', 'test@loja..br', '', 'usuario sem email']) {
  const result = spawnSync(process.execPath, ['scripts/local-admin.mjs','validate-email',email], {
    encoding:'utf8', timeout:10000, windowsHide:true,
  });
  assert.ifError(result.error);
  assert.equal(result.status,z.email().safeParse(email.trim().toLowerCase()).success ? 0 : 1,email);
}
console.log('Pré-validação do administrador compatível com o login.');
