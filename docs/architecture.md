# Arquitetura do TR Control

> Esta descrição registra a arquitetura anterior e seus controles. A decisão vigente é [local first](GTR-ARQUITETURA-OFFLINE-FIRST.md); o [relatório de reestruturação](GTR-RELATORIO-REESTRUTURACAO-ARQUITETURAL.md) distingue implementação de homologação.

## Limites de responsabilidade

- **Next.js App Router:** páginas, Server Actions, validação de formulário e autorização contextual. O servidor confirma a sessão com `auth.getUser()` antes de selecionar uma empresa e uma filial.
- **Supabase Auth:** identidade e renovação de sessão por cookies via `@supabase/ssr` e `proxy.ts`.
- **PostgreSQL:** isolamento por empresa e filial com chaves compostas e Row Level Security. `auth.uid()` é a única fonte de identidade para políticas e RPCs.
- **Supabase Storage:** bucket privado para logotipos, com caminho iniciado pelo UUID da empresa.
- **Vercel:** implantação web. Segredos administrativos ficam exclusivamente no ambiente do servidor e não são necessários nesta etapa.

## Multiempresa e permissões

`companies` contém a empresa; `branches`, as filiais. Cada usuário tem uma associação em `company_memberships` e, salvo proprietários e administradores, precisa de associação explícita em `branch_memberships` para acessar cada filial. As funções `has_company_permission` e `has_branch_permission` combinam papel, estado da associação e filial ativa. Todas as tabelas de operação carregam `company_id` e `branch_id`, ligados por chaves estrangeiras compostas. Assim, um registro não pode apontar para produto, estoque ou filial de outra empresa.

As políticas RLS bloqueiam acesso direto pela API mesmo quando o cliente altera IDs de rota ou payload. Alterações de associação de usuários ficam fechadas nesta fundação; a futura gestão de equipe deve usar fluxos próprios com validação de convite e proteção contra escalada de papel. Não existe chave `service_role` no cliente.

As fases 02–05 adicionam `product_categories`, `product_brands`, `stock_movements`, `inventory_counts`, `inventory_count_lines`, `stock_transfers` e `product_imports`, totalizando 18 tabelas públicas com RLS. O catálogo tem chaves compostas por empresa e filial. Busca e movimentos são RPCs com checagem explícita de permissão no banco; a API e as Server Actions também validam o escopo. A busca é `SECURITY DEFINER` para evitar repetir a política RLS por linha, mas exige `has_branch_permission` antes da leitura e limita empresa, filial, página e tamanho. Isso deve ser reavaliado no Supabase de homologação com `EXPLAIN ANALYZE`.

O livro de estoque é imutável. `stock_balances` só pode ser alterado por fluxos transacionais protegidos. Cada movimento guarda saldo anterior e posterior, origem, ator e correlação. O custo médio ponderado usa quantidade × custo anterior + entrada × custo de entrada, dividido pelo novo saldo, com precisão decimal no banco; saídas preservam o custo médio vigente. Estornos são novos movimentos compensatórios. A valorização gerencial usa custo médio e identifica custo ausente. Estornos genéricos não podem desfazer movimentos comerciais, que exigem fluxos próprios para preservar os documentos financeiros.

Compras usam `suppliers`, `purchase_requests`, `purchase_quotes` e `purchase_receipts`. Uma solicitação representa um produto de uma filial. A sugestão de reposição apenas preenche o formulário; o usuário precisa solicitar, escolher cotação, aprovar e emitir o pedido. O recebimento parcial ou integral bloqueia a solicitação, atualiza o saldo e custo médio, insere o movimento de compra e cria a conta a pagar na mesma transação. A chave de idempotência evita recebimentos duplicados. As quatro tabelas têm RLS de leitura para gestão da filial e escrita exclusivamente pelas RPCs. A reversão documentada de uma compra já recebida ainda requer um fluxo específico antes da operação comercial.

O modo `npm run demo` inicia PGlite local somente com `NODE_ENV=development`, `TR_CONTROL_DEMO=1` e host loopback. Ele não habilita login remoto nem substitui testes de Supabase Auth. Dados sintéticos ficam por padrão em `%LOCALAPPDATA%\TR Control\demo-pgdata-safe` no Windows e em `.local-demo/pgdata` nos demais sistemas; `TR_CONTROL_DEMO_DATA_DIR` pode sobrescrever esse caminho. Um cliente adaptador local executa as mesmas RPCs e políticas para inspeção das telas sem credenciais remotas. A base da demonstração não é usada no deploy.

PGlite nesta aplicação aceita apenas um processo escritor por diretório. Um arquivo lateral criado atomicamente guarda PID e token; outra instância viva recebe erro e não abre a base. Uma trava de processo encerrado é preservada com sufixo `stale` antes da reabertura. Esse mecanismo evita a atualização perdida observada com dois processos locais, mas não substitui bloqueios e testes de concorrência no PostgreSQL de homologação.

O PDV exige aprovação gerencial, vinculada ao carrinho suspenso e ao desconto exato, quando um operador ultrapassa 10% de desconto bruto. A decisão ocorre em gatilho/RPC PostgreSQL além da interface. A caderneta usa um cliente registrado e limite de crédito empresarial: a RPC bloqueia a linha do cliente, soma recebíveis em aberto em todas as filiais e grava a venda/recebível na mesma transação. A ficha mostra histórico da filial autorizada. Métricas gerenciais de compras e rankings também são calculadas no banco com empresa, filial e período validados.

A conciliação bancária manual associa uma transação financeira imutável a uma referência e data do extrato. O valor precisa coincidir exatamente, e uma transação só pode ser conciliada uma vez. O vínculo é um registro imutável separado, com ator e evento de auditoria; a ausência de integração bancária é explícita na interface.

Despesas mensais são regras por filial, valor, dia e vigência. A geração explícita de títulos usa unicidade por regra e vencimento, preservando idempotência; a pausa da regra é auditada. Um agendador confiável ainda não foi configurado, de modo que a interface exige a ação do gestor para gerar o período.

Alterações em empresas, filiais, associações e configurações são registradas em `audit_events`. Os eventos administrativos omitem CPF/CNPJ, endereço e caminho do logotipo para reduzir dados pessoais no histórico. A política de retenção e o processo de atendimento a titulares ainda precisam ser definidos antes da operação comercial.

## Segmentos

Uma aplicação atende todos os segmentos. `companies.segment` identifica o perfil comercial e `company_settings.features` guarda ativações específicas. Módulos futuros devem obter recursos habilitados no servidor e aplicar autorização antes de executar ações. Recursos fiscais exigem adaptação às regras vigentes e integrações próprias antes de entrar em produção.

## PWA e operação offline

A PWA atual instala a interface e oferece uma página de indisponibilidade offline. Ela **não** aceita lançamentos offline ainda: isso impede exibir uma venda como concluída sem persistência confiável.

O protocolo previsto para PDV e estoque offline é:

1. Persistir comandos em IndexedDB por empresa, filial e dispositivo, cifrados quando contiverem dados sensíveis. Cada comando terá UUID, versão do esquema, sequência local, instante de criação e chave de idempotência.
2. Um dispositivo sincroniza somente após renovar a sessão e confirmar novamente associação, filial e permissão no servidor. O lote é enviado a uma API que valida cada comando e o processa em transação PostgreSQL.
3. O servidor grava a chave de idempotência e o resultado atomicamente; reenvios retornam o resultado original. O servidor atribui revisão monotônica e entrega mudanças por cursor para atualização local.
4. Estoque e pagamentos usam movimentos imutáveis e reconciliação no servidor. Conflitos de disponibilidade, preço, cancelamento ou permissão não são resolvidos com “última gravação vence”: o comando fica pendente para revisão, com motivo e ação explícita.
5. Cadastros simples podem usar versão esperada e apresentar comparação campo a campo. Dados de empresas distintas jamais são misturados na mesma fila. Troca de conta ou revogação de acesso limpa dados locais daquela identidade.

Antes de habilitar transações offline, serão necessários testes de concorrência, revogação de acesso, duplicação, perda de rede e recuperação após falha. `Supabase Realtime` poderá reduzir latência de atualização, mas não substituirá o cursor transacional.

## Integrações

Adaptadores separados por domínio para fiscal, pagamentos e hardware. APIs server-side assinam chamadas fiscais e de pagamento; leitores de código de barras podem usar entrada HID no navegador; impressoras e balanças dependem de uma ponte local autorizada ou APIs compatíveis. Cada integração deve ter contratos versionados, idempotência, observabilidade e fila de retry.
