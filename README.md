# TR Control

ERP comercial da TR Design. **Gestão completa. Controle inteligente.**

> **Versão de teste para Windows.** As operações essenciais usam o servidor e o PostgreSQL local. A homologação com a internet desligada, o ensaio em rede física e a validação dos instaladores em máquinas limpas continuam pendentes.
>
> Consulte a [verificação das correções de caixa, estoque e financeiro](docs/verificacao-integridade.md), o [quadro de continuidade](docs/continuidade.md), a [demonstração portátil](docs/demo-portatil.md), o [servidor e Terminal Windows](docs/operacao-windows.md), a [gestão da equipe](docs/local-staff.md) e os [limites das integrações](docs/pagamentos-e-fiscal.md).

**V3 · estoque e financeiro** — [Veja o guia com oito exercícios](docs/v3-estoque-financeiro.md). Em **Meu painel**, use **Criar exemplos da V3** na demonstração para testar lotes, reposição, precificação por margem, cobranças, parcelamento, cartões e transferências. O modo individual do [Sites](https://tr-control-teste.carlosx9.chatgpt.site/) funciona offline após concluir a primeira carga. A sala compartilhada precisa de conexão.

Consulte o [roteiro da demonstração e a cobertura funcional](docs/operacao-demonstracao.md) para testar a mesma operação no caixa, no estoque e no financeiro. A versão inclui leitor de notas, grade, atacado, reposição, trocas, comissões, recorrências, centros de custo, DRE gerencial, fluxo de caixa e conciliação OFX/CSV.

Na demonstração, a vitrine, boletos, Pix, cartões, TEF e autorização fiscal são exercícios isolados. Nenhuma ação do navegador pode habilitar uma cobrança ou uma transmissão fiscal em uma loja real. O modo individual usa dados sintéticos e dispensa Supabase. Nenhuma migração foi aplicada a uma base comercial.

## Demonstração local

Com Node.js 24.10+ e dependências instaladas (`npm install`), execute `npm run demo` e abra <http://127.0.0.1:3000/login>. O modo funciona somente em desenvolvimento e no loopback. Os dados são sintéticos. No Windows, a base padrão fica em `%LOCALAPPDATA%\TR Control\demo-pgdata-safe` para evitar interferência da sincronização do OneDrive; em outros sistemas, fica em `.local-demo/pgdata`. `TR_CONTROL_DEMO_DATA_DIR` permite escolher outra pasta local. A tela e a área de trabalho identificam esse ambiente.

Quatro empresas sintéticas representam mercadinho, padaria, loja de materiais elétricos e loja de móveis. A demonstração usa uma identidade local sintética única e **não valida Supabase Auth remoto**. A base PGlite é exclusiva para um processo por vez; a segunda instância é bloqueada. Os testes de banco usam PostgreSQL emulado isolado com RLS.

## Supabase opcional para homologação remota

1. Instale as dependências com `npm install` (Node.js 24.10 ou superior; os scripts de homologação usam `process.loadEnvFile`).
2. Confirme que o projeto informado `aduadvvxuacbpmajojtf` é **exclusivo de homologação**, separado da produção. As migrações de [`supabase/migrations`](supabase/migrations) estão preparadas em ordem; nenhuma migração deste ciclo foi aplicada remotamente.
3. Copie `.env.example` para `.env.local` e configure a URL e a chave **publishable/anon** do projeto e `TR_CONTROL_SITE_URL` com a origem do aplicativo. Nunca coloque `service_role` em variável `NEXT_PUBLIC_`.
4. Configure as URLs de redirecionamento de Auth no Supabase, incluindo `/auth/callback` para recuperação de senha, e use `npm run dev`.

Veja [`docs/environments.md`](docs/environments.md) para configurar e verificar o ambiente de homologação sem imprimir credenciais.

Com confirmação de e-mail ativada, o usuário confirma o endereço antes de entrar. O primeiro acesso autenticado abre o cadastro de empresa e filial. A criação é atômica no banco.

## Verificações

Com Node 24.10 ou superior, execute `npm ci`, `npm run typecheck`, `npm run lint` e `npm test`. A suíte prepara bases sintéticas para os testes de banco. Com o PowerShell 7 disponível em outros sistemas, a suíte também cobre XML, esquemas fiscais e a verificação do pacote do servidor. A proteção de certificados com DPAPI exige Windows. O teste do esquema compara as funções chamadas pela aplicação com os tipos de retorno do banco.

- `npm run build` e `npm run test:http` verificam uma demonstração em porta temporária. Para o standalone, compile com `TR_CONTROL_PACKAGE=1` e `TR_CONTROL_BUILD_DIST_DIR=.next-package`. Mantenha essas variáveis no teste para executar `server.js` em uma cópia isolada com os arquivos da demonstração portátil.
- `npm run test:ui` usa um servidor descartável após o build e repete as verificações HTTP. Exercita o leitor, a vitrine, o boleto, a comissão, o painel e as centrais de estoque e financeiro no navegador. Defina `TR_TEST_BROWSER` com o caminho do Chromium, Chrome ou Edge já instalado.
- `npm run test:native` usa uma pasta nova de teste e uma porta local temporária. Defina `TR_TEST_PG_BIN` com o caminho dos binários de PostgreSQL 17 compatíveis com o Windows.
- `npm run test:upgrade` usa os mesmos binários do teste nativo para montar uma V2 temporária, restaurar uma cópia, aplicar a V3 e reabrir os dados. Ele recusa atualização sem a confirmação de backup e não usa diretórios da loja.
- `npm run test:lan` precisa de OpenSSL e testa o gateway no próprio computador. `npm run bench:search` mede consultas até 100 mil produtos sintéticos.
- `npm run bench:operations` mede leitura de código, pesquisa, estoque, ficha de produto, contas, projeção e tesouraria com 5.000 produtos, 500 lotes e 2.000 títulos sintéticos.
- `npm run package:demo` usa o build standalone em `.next-package`. Execute `npm run test:portable` sobre uma cópia ainda sem dados. A [documentação Windows](docs/operacao-windows.md) detalha os insumos para os demais pacotes.

Consulte [`docs/architecture.md`](docs/architecture.md) para limites de segurança, estratégia offline e integração futura.
