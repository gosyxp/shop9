# Ambientes do TR Control

## Separação obrigatória

Use projetos Supabase distintos para **homologação** e **produção**, com usuários, bancos, Storage, chaves e URLs próprios. Configure um ambiente Preview separado no provedor de hospedagem. Nunca reutilize a chave ou a conexão PostgreSQL de produção nos testes. A aplicação web recebe somente a chave publicável/anon; não use `service_role` em variáveis `NEXT_PUBLIC_`.

## Configuração da homologação

1. Crie um projeto Supabase destinado à homologação e anote seu *project ref*.
2. Em um checkout dedicado à homologação, copie `.env.homolog.example` para `.env.local`. Preencha `TR_CONTROL_ENV`, `TR_CONTROL_SITE_URL`, `SUPABASE_HOMOLOG_PROJECT_REF`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` e `DATABASE_URL_HOMOLOG`. `NEXT_PUBLIC_SUPABASE_ANON_KEY` ainda é aceito por compatibilidade. `TR_CONTROL_SITE_URL` é a origem canônica do aplicativo (HTTPS no Preview; `http://localhost:3000` apenas no desenvolvimento). O arquivo `.env.local` está ignorado pelo Git. Use uma conexão PostgreSQL com TLS `sslmode=verify-full`.
3. Configure o URL de site e os redirects de Auth para o domínio Preview e `http://localhost:3000` no projeto de homologação. Inclua o caminho `/auth/callback` para a recuperação de senha. Habilite a política de confirmação de e-mail desejada e uma caixa de testes acessível para validar os links recebidos.
4. Revise o destino antes de aplicar migrações. Aplique os arquivos de `supabase/migrations` em ordem **somente na homologação**. Se usar Supabase CLI, confira o projeto vinculado antes de `db push`; comandos de migração não são executados automaticamente pelos scripts deste repositório.
5. Rode `npm run check:homolog`. O comando valida correspondência da URL e da conexão com o *project ref*, resposta do Auth, conexão PostgreSQL, RLS, políticas, índices e presença das RPCs, sem imprimir valores de credenciais. Ele executa apenas consultas de leitura.
6. Rode os testes de fluxo com usuários fictícios da homologação: cadastro e confirmação, login, renovação de sessão, seleção de empresas/filiais, leitura e escrita com permissão, tentativas de IDs de outro tenant, logout e revogação. Não use dados de clientes reais.

## Limite dos testes locais

`npm run test:db` aplica as migrações em PostgreSQL em memória (PGlite), com esquemas mínimos simulados de `auth` e `storage`. Exercita políticas RLS e funções no banco com cinco identidades fictícias, duas empresas e duas filiais em cada uma. Não substitui o teste do Supabase Auth, PostgREST, Storage real, cookies de sessão nem o comportamento da hospedagem. Esses itens exigem o projeto de homologação configurado.
