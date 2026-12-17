# TR Control | Verificação das correções de integridade

**17/12/2026 · Base de comparação `1132751` · Homologação local**

Os 11 casos reproduzidos na base anterior ganharam testes de regressão. A verificação usou dados sintéticos em ambiente isolado, sem acesso a dados comerciais, emissão fiscal ou cobrança externa. Os resultados permitem avaliar o código para homologação. A liberação para uma loja depende dos ensaios em Windows e nos equipamentos da operação.

## O que mudou

| Área | Casos reproduzidos e resultado esperado após a atualização | Teste automatizado |
| --- | --- | --- |
| Orçamentos e pedidos | Uma tela antiga não pode vender o pedido alterado por outra sessão. Preços unitários divergentes exigem revisão mesmo quando o total permanece igual. | [Confirmação comercial](../scripts/test-commercial-confirmation.mjs) |
| PDV | Um cliente identificado permanece vinculado à venda e ao financeiro. O preço atualizado precisa ser confirmado antes do pagamento. Um reenvio idêntico recupera o comprovante mesmo com o vendedor inativo. | [Retomada e reenvio](../scripts/test-pos-resume.mjs) |
| Estoque | O estorno recompõe o valor restante. Um novo saldo durante a contagem exige nova conferência. A transferência exige produtos ativos, mesmo SKU não vazio e mesma unidade, com códigos de barras compatíveis quando ambos estão cadastrados. | [Estoque e recebimentos](../scripts/test-stock-integrity.mjs) |
| Financeiro e relatórios | Uma conta bancária chamada “Dinheiro” não recebe o movimento de caixa. Um reembolso em espécie já liquidado aparece como pago em dinheiro. A contagem de documentos usa a data local da empresa. | [Financeiro e relatórios](../scripts/test-finance-reports.mjs) |

Também foram verificados os seguintes casos.

- **Descontos.** A aprovação gerencial acima de 10% compara produtos, quantidades, unidades, preços, descontos e acréscimo, independentemente da ordem das linhas. Um reajuste que mantém o total exige nova conferência. [Teste de atualização e aprovação](../scripts/test-pos-discount-cart.mjs).
- **Caixa e acesso.** O atalho `/pdv` volta ao caixa depois do login. Uma venda inicialmente anônima pode receber cadastro na retomada. A recuperação de uma venda confirmada conserva o nome original mesmo se o cliente for renomeado ou inativado. Novas pendências offline gravam a unidade. As antigas continuam legíveis.
- **Busca no PDV.** SKU e código interno exatos têm prioridade sobre resultados por nome. Uma leitura rápida com Enter aguarda o retorno da consulta. [Busca e paginação](../scripts/test-pos-search.mjs).
- **NF-e de entrada.** Linhas compatíveis do mesmo código do fornecedor usam um cadastro e mantêm quantidades, custos e recebimentos separados. Vínculos ou preços conflitantes bloqueiam a operação inteira. O leitor verifica o limite de itens antes de processar os tributos. [Recebimentos](../scripts/test-purchase-receipts.mjs) e [150 itens](../scripts/test-nfe-150-items.mjs).
- **Terminal e servidor.** O registro de dispositivos serializa gravações simultâneas e permite renovar uma chave revogada. A instalação prepara os dados em pasta separada, valida o e-mail administrativo e preserva instâncias existentes. O painel verifica novamente o arquivo de backup antes de mostrar uma restauração como verificada.

## Atualização de um banco existente

As migrações de `057` a `063` acrescentam confirmação comercial, validação do PDV, integridade de estoque, contas de caixa e relatórios, tratamento da NF-e, aprovação de descontos e busca por códigos. Os arquivos anteriores a `057` permanecem inalterados.

1. Faça um backup com o servidor da versão atual. Guarde o arquivo `.dump` e o manifesto `.json` juntos. Restaure em uma segunda instância e confira as métricas conforme o [procedimento do servidor](operacao-windows.md).
2. Valide a atualização em uma cópia. O inicializador local exige `TR_CONTROL_LOCAL_BACKUP_VERIFIED=1` para migrar uma base instalada. Defina essa confirmação somente após validar a restauração.
3. Confira saldos, contas e comprovantes. Revise manualmente lançamentos históricos de caixa em conta bancária, estornos e transferências suspeitas. As correções preservam os movimentos já contabilizados. Confira os SKUs dos dois lados de uma transferência pendente antes de prosseguir.

No ensaio, a atualização sem a confirmação de backup foi recusada. Com o backup restaurado, o registro local de scripts passou de 57 para 64. A segunda execução não reaplicou migrações. As demais 15 métricas ficaram iguais, incluindo 34 vendas, 31 pagamentos, 34 movimentos de estoque e 31 lançamentos financeiros. As três vendas sem pagamento eram suspensões de teste.

Após os ensaios no navegador, um novo backup foi restaurado no segundo cluster PostgreSQL. A comparação integral das tabelas de aplicação encontrou os mesmos 834 registros em 66 tabelas e os mesmos valores em 7 sequências. As três verificações de privilégios passaram.

## Evidências da verificação

| Ensaio | Resultado local |
| --- | --- |
| Node.js 24.22.3 e Next.js 16.4.6 | Instalação limpa, TypeScript, ESLint e builds normal e standalone. O teste do standalone monta os arquivos da demonstração fora do repositório, inicia o `server.js` gerado e verifica a folha de estilo. Foram 40 verificações HTTP aprovadas em cada build. |
| `npm test` com PowerShell 7.4.13 | Passaram 40 grupos, sem falhas. O teste `test-fiscal-certificate.mjs` depende da DPAPI do Windows e ficou pendente. As 450 verificações de banco e os 7 testes do Terminal estão incluídos nos grupos. |
| PostgreSQL 17.12 | Duas conexões disputaram a última unidade. Os testes também cobriram reenvio simultâneo, conversão simultânea de um pedido, inventário durante uma entrada e persistência após reinício. [Teste nativo](../scripts/test-native-local.mjs). |
| Chromium com o banco local | Login pelo atalho, tela comercial desatualizada, retomada com identificação, confirmação do preço de R$ 9,80 para R$ 10,50, venda de 290 g por R$ 2,18 e sincronização de venda offline com apenas um pagamento. |
| Código e aprovação no caixa | A pesquisa de `SA` colocou o SKU exato à frente de 40 nomes semelhantes. Com a resposta atrasada, Enter aguardou o produto de R$ 8,90. Duas sessões confirmaram que o gerente aprova o desconto para aquele carrinho. Alterar dois preços sem mudar o total de R$ 17,30 impediu a conclusão pelo operador. |
| Compras e estoque | Após 101 compras mais recentes, foi possível receber as quatro unidades pendentes. Após 51 transferências mais recentes, a movimentação de uma unidade baixou a origem de 270 para 269 e elevou o destino de zero para uma unidade. No estorno de 20 g, o painel e o livro de estoque mostraram R$ 0,30 para os 120 g restantes. |
| NF-e | A importação sintética de duas linhas criou um produto, três unidades e R$ 3,00 a pagar. Reenviar o XML não duplicou os lançamentos. O teste automatizado confere os quatro grupos de tributos em 150 linhas e recusa 151. |
| Relatórios | Contagem de 1.002 orçamentos, com conferência da virada de dia em São Paulo e Manaus. Dez PDFs foram lidos e conferidos, incluindo comprovantes A4, 58 e 80 mm, etiquetas A4, 40 e 50 mm, orçamento, pedido, estoque e relatório de vendas. |
| Catálogo sintético | Em 15 consultas a 100 mil produtos no PGlite, a mediana foi de 111 ms e a consulta mais lenta levou 486 ms. São medidas locais, sensíveis à carga da máquina. |
| Demonstração portátil | Em uma cópia de teste com Node.js de Linux, o manifesto conferiu 2.923 arquivos. A demonstração abriu 4 empresas, 8 filiais, o painel e mais 8 módulos. O banco da demonstração aplicou 62 scripts comuns. O servidor PostgreSQL tem ainda dois scripts de identidade e compatibilidade local. |
| Rede e pacote | Gateway HTTPS e conexão privada no mesmo computador. O teste com PowerShell validou um pacote sintético de 113 arquivos, preservação de arquivos alterados, recuperação da instalação e status do backup. |

Durante as rodadas sob carga, um teste do navegador atingiu o tempo limite entre sangrias. Outro acionou F10 antes de o formulário estar pronto. O banco foi conferido antes das repetições. Ao aguardar o formulário, foram registrados os três suprimentos e as três sangrias esperados, além de um único pagamento na venda retomada.

O NSIS compilou o instalador do servidor com arquivos de teste. A geração do instalador do Terminal em Linux usou uma adaptação temporária para incorporar o desinstalador. Foram conferidos o executável e o conteúdo de `app.asar`. Esses artefatos de ensaio, sem assinatura, não fazem parte da distribuição.

### Dependências

A auditoria do npm terminou sem alertas nas dependências instaladas do sistema e do Terminal para NSIS. Com `npm audit --prefix terminal --include=peer`, apareceram oito avisos moderados na cadeia do `glob` antigo do Squirrel, ausente da instalação padrão. O npm também sinalizou o fim do suporte ao ESLint 9 e ao pacote opcional `boolean` usado na preparação do Electron. Os plugins de React, acessibilidade e importação instalados ainda declaram compatibilidade até o ESLint 9. Reavaliar as versões em conjunto ao atualizar as ferramentas.

## Repetir os testes

Com Node.js 24.10 ou superior, use uma cópia limpa e sem configuração de produção. O teste nativo precisa de binários PostgreSQL 17 indicados em `TR_TEST_PG_BIN`. Ele cria um cluster temporário. O teste de rede requer OpenSSL. Os comandos abaixo devem terminar com código zero. Confira a lista de testes ignorados em `npm test`.

```powershell
npm.cmd ci
npm.cmd ci --prefix terminal
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run test:native
npm.cmd run test:lan
npm.cmd run build
npm.cmd run test:http
$env:TR_CONTROL_PACKAGE = '1'
$env:TR_CONTROL_BUILD_DIST_DIR = '.next-package'
npm.cmd run build
npm.cmd run test:http
Remove-Item Env:TR_CONTROL_PACKAGE, Env:TR_CONTROL_BUILD_DIST_DIR
npm.cmd run bench:search
npm.cmd audit
npm.cmd audit --prefix terminal
```

## Antes de usar em loja

- Executar a instalação, recuperação após falha, reinício e desinstalação em Windows limpo. Validar serviços, permissões de arquivo, assinatura e armazenamento de certificados com DPAPI.
- Testar o Terminal em outra máquina na rede física, inclusive com a internet desligada. Conferir impressoras, leitores e bobinas reais. As medidas dos PDFs e a simulação de teclado não comprovam a operação do equipamento.
- Fazer a homologação fiscal e de pagamentos em ambientes próprios, com as credenciais apropriadas. Os testes usaram XML sintético e formas locais de pagamento.

Consulte os [procedimentos do Windows](operacao-windows.md), a [demonstração portátil](demo-portatil.md) e os [limites das integrações](pagamentos-e-fiscal.md).
