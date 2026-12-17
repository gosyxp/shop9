# Pagamentos e integração fiscal

## O que funciona localmente

O PDV de uma loja real aceita dinheiro e vendas a prazo autorizadas. A devolução pode abater o saldo em aberto e o vale-troca fica vinculado à filial. O banco e as ações de venda mantêm bloqueadas as operações eletrônicas reais.

Na [demonstração](operacao-demonstracao.md), a migração 065 permite ensaiar Pix, crédito e débito no PDV. A tentativa grava referência, validade e situação. O caixa exige o mesmo operador, filial, pedido, forma e valor da aprovação. A conclusão vincula o recebimento à venda. O estorno misto registra só uma devolução, mesmo com dois meios de restituição. O marcador de teste é privado da base sintética.

O comando `npm run test:payment` executa um simulador em memória para Pix e cartões de crédito e débito. Ele não lê credenciais nem chama bancos, provedores, TEF ou o banco de dados do ERP. A execução termina sem gerar cobrança, venda, pagamento ou comprovante real.

| Cenário | Resultado esperado |
| --- | --- |
| Repetir a mesma tentativa | Recupera a cobrança de teste sem gerar outro identificador. |
| Reusar o identificador com valor ou filial diferente | Recusa a tentativa. |
| Preparar Pix | Fornece texto de QR de teste com a marca `TR CONTROL TESTE SEM VALOR`. O campo Pix Copia e Cola fica vazio. A simulação expira após cinco minutos. |
| Cancelar, recusar ou expirar | Encerra a tentativa sem reconhecer receita. |
| Reenviar uma confirmação | Reconhece a duplicata e mantém um único registro de conciliação em memória. |
| Perder a notificação | Recupera a confirmação pela consulta ao simulador. |
| Trocar o valor, referência ou identificação | Recusa a conciliação. |
| Encaminhar um evento simulado ao validador real | Recusa a liquidação. |

O simulador vive em `scripts/fixtures/payment-simulator.mts`. A aplicação não o importa. As mensagens são comparadas com aquelas emitidas pela própria execução. Esse teste não cobre assinatura de um provedor, comunicação externa ou persistência após reinicialização.

## Dependências para uma futura homologação

- **Pix.** Selecionar o provedor e obter conta de homologação, credenciais de teste, documentação da cobrança dinâmica, consulta de situação, expiração, notificação autenticada e devolução. A cobrança deverá chegar do provedor com referência única e valor em centavos.
- **Cartões.** Definir adquirente, solução TEF, equipamentos e ambiente de ensaio. Registrar os identificadores fornecidos pela integração para conciliar autorizações, recusas e cancelamentos. O ERP não deve coletar número completo, senha ou código de segurança do cartão.
- **Confirmação.** Implementar o adaptador do provedor no servidor e vincular a tentativa à empresa, filial, venda, valor e método. Persistir referências e eventos de forma idempotente, inclusive após queda ou reenvio. Comparar a situação com o extrato de homologação e conferir divergências antes de uma eventual liberação.
- **Operação desconectada.** Uma falha de conexão deixa a confirmação pendente. Consultar o provedor na reconexão antes de repetir a cobrança. Uma mensagem do navegador não comprova pagamento.

Nenhuma credencial ou variável de ambiente ativa pagamentos reais nesta versão.

## Entrada de NF-e

No cadastro fiscal, confira o documento da filial. O ambiente de demonstração prepara identificadores sintéticos e exemplos por segmento. O leitor em `src/lib/nfe-parser.ts` usa SAX no navegador ou no servidor e confere o modelo, chave, documento, quantidades e totais. O banco compara o XML original, a identidade do fornecedor e o destinatário com a filial. A entrada é separada da leitura inicial e exige confirmação.

Para uma nota antiga ainda em preparação, reenvie exatamente o mesmo XML na filial correta. A correção de filial só se aplica a preparações legadas sem destinatário verificado, com permissão de estoque nas duas filiais. O sistema registra a alteração e limpa sugestões de produtos da filial anterior. Notas já recebidas permanecem no histórico, sem repetir movimentações.

O recebimento aceita duplicatas que totalizem a NF-e e distribui os ajustes em centavos, inclusive frete e desconto. Para unidades diferentes é necessário confirmar o fator e a unidade de destino. Valores incompatíveis, itens sem custo, documento de outra filial ou parcelas que não fecham bloqueiam a entrada. O estoque, o custo médio e as parcelas são gravados na mesma transação. A leitura da chave, a validação estrutural e a conferência do XML não comprovam autorização pela Sefaz.

## Limites fiscais

As simulações de rejeição, autorização, contingência e cancelamento têm histórico separado. O arquivo de exercício usa o identificador `urn:trcontrol:demonstracao:v1`. A autoridade fiscal permanece com a situação `not_submitted`. O comprovante é de treinamento.

Os rascunhos e a numeração disponíveis são sintéticos. O provedor fiscal prevê consulta de distribuição DF-e em homologação, condicionada a autorização explícita e certificado de teste compatível. Os testes locais usam respostas controladas. Não há autorização real de NF-e ou NFC-e, cancelamento oficial, emissão de DANFE ou contingência implementada.

Antes de qualquer integração externa será necessário definir a empresa de homologação, conferir os dados cadastrais com o responsável fiscal, preparar um certificado de teste, confirmar os serviços e esquemas aplicáveis e homologar a comunicação, a assinatura, o tratamento dos protocolos e as regras de reconsulta. Credenciais e certificados privados devem permanecer fora do repositório.

## Verificação reproduzível

Com as dependências instaladas, execute na raiz do repositório os testes que deseja conferir. As três últimas verificações usam PowerShell no Windows.

```powershell
npm run test:payment
node scripts/test-purchase-receipts.mjs
node scripts/test-finance-ledger.mjs
node scripts/test-r26-v3-nfe-eligibility.mjs
node scripts/test-nfe-150-items.mjs
node scripts/test-fiscal-xsd.mjs
node scripts/stage-r26-v3-xml-smoke.mjs
```

Sem argumentos, o último comando prepara uma nota sintética em memória. A verificação XSD compara os 26 arquivos com o ZIP de referência, incluindo as quebras de linha originais.
