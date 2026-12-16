# TR Control

ERP comercial da TR Design. **Gestão completa. Controle inteligente.**

> **Arquitetura oficial:** servidor e PostgreSQL locais, operação comercial sem internet e nuvem complementar. O modo `TR_CONTROL_MODE=local` passou nos ensaios de PostgreSQL nativo e fluxo comercial no loopback; a prova com internet efetivamente bloqueada e a homologação LAN física continuam pendentes. Consulte o [relatório Alpha r13](docs/GTR-RELATORIO-ALPHA-R13.md), o [Terminal Windows](docs/GTR-TERMINAL-WINDOWS.md), o [servidor local](docs/GTR-SERVIDOR-LOCAL.md) e o [roadmap](docs/GTR-ROADMAP-OFFICIAL.md). O modo Supabase descrito abaixo permanece para compatibilidade, sem aprovação como arquitetura operacional final.

Esta entrega inclui a fundação multiempresa, interface, dashboard baseado no banco, catálogo, busca, importação CSV, livro de estoque, inventário, transferências, PDV, financeiro com conciliação bancária manual e despesas mensais geradas sob comando, clientes com limite de crédito e o fluxo inicial de compras e abastecimento. O projeto Supabase de homologação foi informado, mas ainda faltam credenciais locais e confirmação de que ele é exclusivo de homologação. Não há implantação de produção.

## Demonstração local

Com Node.js 24.10+ e dependências instaladas (`npm install`), execute `npm run demo` e abra <http://127.0.0.1:3000/login>. O modo funciona somente em desenvolvimento e no loopback. Os dados são sintéticos. No Windows, a base padrão fica em `%LOCALAPPDATA%\TR Control\demo-pgdata-safe` para evitar interferência da sincronização do OneDrive; em outros sistemas, fica em `.local-demo/pgdata`. `TR_CONTROL_DEMO_DATA_DIR` permite escolher outra pasta local. A tela e a área de trabalho identificam esse ambiente.

Quatro empresas sintéticas representam mercadinho, padaria, loja de materiais elétricos e loja de móveis. A demonstração usa uma identidade local sintética única e **não valida Supabase Auth remoto**. A base PGlite é exclusiva para um processo por vez; a segunda instância é bloqueada. Os testes de banco usam PostgreSQL emulado isolado com RLS.

## Executar localmente

1. Instale as dependências com `npm install` (Node.js 24.10 ou superior; os scripts de homologação usam `process.loadEnvFile`).
2. Confirme que o projeto informado `aduadvvxuacbpmajojtf` é **exclusivo de homologação**, separado da produção. As migrações de [`supabase/migrations`](supabase/migrations) estão preparadas em ordem; nenhuma migração deste ciclo foi aplicada remotamente.
3. Copie `.env.example` para `.env.local` e configure a URL e a chave **publishable/anon** do projeto e `TR_CONTROL_SITE_URL` com a origem do aplicativo. Nunca coloque `service_role` em variável `NEXT_PUBLIC_`.
4. Configure as URLs de redirecionamento de Auth no Supabase, incluindo `/auth/callback` para recuperação de senha, e use `npm run dev`.

Veja [`docs/environments.md`](docs/environments.md) para configurar e verificar o ambiente de homologação sem imprimir credenciais.

Com confirmação de e-mail ativada, o usuário confirma o endereço antes de entrar. O primeiro acesso autenticado abre o cadastro de empresa e filial. A criação é atômica no banco.

## Verificações

`npm run typecheck`, `npm run lint`, `npm run build`, `npm run test:db`, `npm run test:persistence`, `npm run test:crash`, `npm run test:concurrency`, `npm run test:pwa` e `npm run bench:search`. Os testes de persistência, queda e concorrência criam e preservam bases sintéticas isoladas em `.local-demo/`, sem tocar nas bases de recuperação. Na Alpha r13, `npm audit --omit=dev` foi autorizado e passou com zero vulnerabilidades; o Terminal passou em testes de configuração, janela automatizada e integridade do EXE. `check:homolog` depende de ambiente externo. Os resultados e limites atuais constam do [relatório Alpha r13](docs/GTR-RELATORIO-ALPHA-R13.md).

A arte oficial fornecida pelo proprietário está preservada em [`docs/assets/tr-control-identidade-fornecida.png`](docs/assets/tr-control-identidade-fornecida.png). O proprietário confirmou o registro e autorizou o símbolo ®. A tela de acesso usa a arte integral; uma versão quadrada derivada alimenta a interface, o favicon e a PWA, conforme [`public/brand/README.md`](public/brand/README.md).

Consulte [`docs/architecture.md`](docs/architecture.md) para limites de segurança, estratégia offline e integração futura.
