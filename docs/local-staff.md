# Gestão de funcionários no servidor local

Execute o utilitário no servidor do TR Control, com Node.js 24.10 ou superior e banco já inicializado. O administrador inicial continua sendo criado por `scripts/local-admin.mjs`. Para gerenciar funcionários, use uma conta local ativa com papel de proprietário ou administrador da empresa.

A sessão administrativa precisa ter a variável `TR_CONTROL_LOCAL_ADMIN_DATABASE_URL` configurada com a credencial administrativa do PostgreSQL local, sem parâmetros adicionais. Não use a conta de execução do aplicativo. O utilitário solicita a senha do administrador em um terminal interativo com entrada oculta. Ao criar uma conta, também solicita e confirma a nova senha, de 14 a 256 caracteres. Não grave credenciais no projeto nem as passe por argumento.

## Fluxo de cadastro

Os endereços e nomes abaixo são fictícios. Troque `EMPRESA` e `FILIAL` pelos UUIDs da primeira consulta e confira a filial antes da gravação.

```powershell
node scripts/local-staff.mjs list admin@example.test
node scripts/local-staff.mjs create admin@example.test EMPRESA operador@example.test FILIAL
```

Para criar um operador com vínculo de vendedor, acrescente o código e o nome. Se o código já existir nessa filial, o utilitário preserva os dados da pessoa e só permite o vínculo quando o vendedor estiver ativo e disponível. Para cadastrar outro vendedor, use outro endereço.

```powershell
node scripts/local-staff.mjs create admin@example.test EMPRESA vendas@example.test FILIAL V01 "Vendedor de balcão"
```

Uma conta existente recebe uma filial ou outra empresa por `grant`. A senha é preservada. Se desejar associar um vendedor já cadastrado, informe o código depois da filial. Para um código novo, informe também o nome. Metas e comissões de vendedores novos começam em zero e podem ser ajustadas em Vendedores.

```powershell
node scripts/local-staff.mjs grant admin@example.test EMPRESA operador@example.test OUTRA_FILIAL
node scripts/local-staff.mjs grant admin@example.test EMPRESA operador@example.test FILIAL V02 "Operador de balcão"
```

O único papel concedido é `operator`. Os vínculos de filial são cumulativos. Cada operador pode ter um vendedor por filial. O utilitário rejeita substituições de papéis existentes e de vínculos ocupados. Cada alteração gera registro de auditoria, sem senha ou hash.

## Suspensão e sessões

```powershell
node scripts/local-staff.mjs suspend admin@example.test EMPRESA operador@example.test
node scripts/local-staff.mjs reactivate admin@example.test EMPRESA operador@example.test
node scripts/local-staff.mjs revoke admin@example.test EMPRESA operador@example.test
```

- `suspend` suspende o operador na empresa indicada. A conta, as filiais, o cadastro comercial e o histórico permanecem preservados. Se não houver outro vínculo ativo, encerra também as sessões locais.
- `reactivate` restaura o acesso às filiais anteriores da empresa. Confira os vínculos antes de reativar.
- `revoke` encerra as sessões de login em **todas as empresas** e permite novo login. O banco identifica a sessão pelo usuário. Em contas compartilhadas entre empresas, a operação exige que o administrador tenha gestão sobre todos os vínculos ativos e que todos sejam de operador.

Ao concluir, remova a variável administrativa da sessão se ela foi criada para a operação. No PowerShell, use `Remove-Item Env:TR_CONTROL_LOCAL_ADMIN_DATABASE_URL`.

## Validação

`node scripts/test-local-staff.mjs` usa apenas o PostgreSQL em memória com dados sintéticos. Não consome a URL administrativa. A homologação com terminal interativo e PostgreSQL nativo deve ocorrer em ambiente local separado.
