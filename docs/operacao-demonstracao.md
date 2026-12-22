# TR Control em demonstração

Use dados fictícios. A demonstração não precisa de conta Supabase. O caixa, o estoque e a tesouraria gravam operações de teste, mas nenhum cartão é debitado, nenhuma cobrança é registrada no banco e nenhuma nota é transmitida à Sefaz.

Para testar reposição, lotes, compras, cartões e contas, siga também os [oito exercícios da V3](v3-estoque-financeiro.md).

## Uma conferência em dupla

1. No Sites, abra **Padaria Pão da Casa**, selecione **Matriz** e use **Roteiro de testes** em Acesso rápido. Os 14 indicadores contam operações da filial, inclusive as feitas anteriormente. A abertura do roteiro não grava vendas.
2. Para trabalhar na mesma base, use o link de convite da sala. Abra o convite completo em outro dispositivo. Use **Administração** em um e **Gerência** no outro. Os dois perfis são de teste. Quem tiver o convite poderá consultar e alterar os exemplos. Guarde o link fora do repositório.
3. Na primeira tela, abra **Leitor de notas**. Baixe o XML e o QR da mesma nota ou escolha **Testar com esta nota**. O exemplo da padaria soma R$ 70,01. Confira 10 cafés e 12 leites, o frete, o desconto e os vencimentos de R$ 35,01 e R$ 35,00. Só a confirmação do recebimento movimenta o estoque e gera as contas.
4. Na outra tela, confira os saldos de PAD-004 e PAD-005 e procure as parcelas na Tesouraria. Na sala, a atualização automática ocorre com a aba ativa, a cada 30 segundos. Se dois usuários tentarem salvar sobre a mesma versão, atualize, confira o histórico e refaça apenas o que ainda falta.
5. No caixa, escolha um vendedor em **Cliente e vendedor**. Adicione um produto e teste uma recusa seguida de aprovação. Finalize a venda, abra o comprovante e ensaie emissão, rejeição, contingência e cancelamento. Confira a comissão antes e depois de devolver um item.
6. Na **Controladoria**, abra **Boletos** e crie um exemplo financeiro. Cada clique confirmado cria uma mensalidade de R$ 109,90 e uma despesa paga de R$ 23,50. Gere o PDF e a remessa. Carregue o retorno de teste, confira o total e confirme uma única baixa. Em **Conciliar extrato**, use o Banco Escola e o extrato de exemplo.
7. Em **Loja virtual e entregas**, monte um carrinho, escolha frete ou retirada, confira o cliente e importe. Confirme, separe e marque o pedido como pronto. Informe transportadora, volumes e rastreio. Acompanhe a entrega e converta o pedido em venda para conferir o saldo.

O endereço comum abre uma demonstração individual em um navegador sem convite ativo. Se já estiver na sala use **Abrir minha demo individual**. Para receber uma cópia independente dos dados, use a exportação e a restauração do modo individual. O link comum, por si só, não transfere esses dados entre computadores.

## Cobertura funcional

| Área antes pendente | O que exercitar | Para uma loja real |
| --- | --- | --- |
| Pedidos e frete | Transportadora, peso bruto e líquido, volumes, frete, previsão, despacho, rastreio e histórico | Integrar os serviços de frete e rastreio escolhidos se forem necessários. |
| Vendedores | Comissão com taxa da venda, meta, dedução de devoluções, lançamento da diferença e baixa na Tesouraria | Confirmar as regras internas de remuneração. |
| Devolução e troca | Dinheiro, abatimento de saldo em aberto, vale com uso parcial na mesma filial e estorno misto simulado | Integrar o estorno à adquirente ou ao provedor Pix. |
| Grade e similares | Criar combinações com SKU, barras e saldo próprios. Relacionar substitutos e consultar no caixa | Revisar códigos e variantes do catálogo real. |
| Preços | Valor de atacado a partir do limite por produto. O banco confere o valor ao vender | Validar a tabela comercial e os descontos permitidos. |
| Reposição | Histórico, prazo, segurança, cobertura e compras pendentes. A solicitação evita dupla contagem | Calibrar prazos, giro e estoque de segurança. |
| Entrada de NF-e | Chave de 44 dígitos, QR ou foto de barras. XML modelo 55, destinatário, rateio, conversão de unidade, custo e parcelas | Conferir autenticidade e situação fiscal nos serviços oficiais. |
| Recorrência | Contas a pagar e a receber sob comando, pausa e geração por competência sem duplicar títulos | Conferir os contratos e o período de geração. |
| Resultado e custos | DRE gerencial mensal, custo das vendas, devoluções, receitas, despesas, juros, centros de custo, plano de contas e fluxo diário | Revisar classificação e tributos com a contabilidade. O resultado é provisório quando faltam custos. |
| Bancos | OFX e CSV, conferência de valor, dia e referência, baixa e conciliação. Boleto, PDF, remessa e retorno internos para treino | Contratar carteira e implementar e homologar o leiaute do banco. Os arquivos de 400 posições não são CNAB bancário. |
| Pix, débito e crédito | Aprovar, recusar, expirar e cancelar. Crédito em até 12 vezes e complemento em dinheiro. O QR Pix contém texto de treino | Implementar o adaptador de pagamento e validar confirmação e estorno com o provedor e TEF. |
| NF-e e NFC-e de saída | Simular autorização, rejeição, reenvio, cancelamento e contingência. Consultar histórico e baixar documentos fictícios | Certificado, cadastro, assinatura, comunicação oficial, regras fiscais e homologação por UF. |
| Etiquetas e balança | Prévia e etiqueta em PDF. Leitura EAN-13 de peso com prefixo 20, PLU de cinco dígitos, gramas e dígito verificador | Confirmar formato da balança, corte, escala e leitura na impressora e no leitor reais. |
| PDV Móvel | Iniciar check-in, abrir cliente no caixa e encerrar como atendido, retorno ou cancelamento. Consultar as pendências do próprio operador e sincronizá-las. | Cada dispositivo tem a própria fila. O check-in registra horário e cliente, sem rastrear localização. |
| Celular e WhatsApp | Foto salva ou câmera em aparelho compatível, resumo, cópia e envio manual de orçamento, pedido e comprovante | A pessoa escolhe o destinatário e confirma o envio. Não há disparo automático. |
| Loja virtual | Vitrine com o catálogo da filial, exportação CSV/JSON, importação por referência, frete e expedição | Desenvolver o adaptador da plataforma escolhida com autenticação, pedidos, cancelamentos e sincronização do saldo. |
| Operação sem internet | No Sites, aguarde **recursos offline disponíveis** antes de testar o modo individual. A sala requer conexão. No servidor local, a rede interna atende os terminais | Ensaio prolongado com dois terminais físicos e a internet externa desligada. |
| Falha do servidor | No caixa aberto, simular queda, guardar venda simples em dinheiro e sincronizar. A pendência não reserva estoque e exige nova conferência | Definir política de contingência e treinar recuperação. O servidor real mantém a opção desativada por padrão. |
| Backup | O Sites individual guarda cópias locais, permite arquivo externo e valida a restauração em uma base separada. O servidor usa o procedimento de backup do PostgreSQL | Testar instalação, serviço, reinício, proteção de certificado e restauração Windows em outra máquina. |

## Limites que protegem o teste

- A leitura da chave verifica o formato e o dígito e pesquisa os registros da filial. A entrada de mercadoria depende do XML. A foto não substitui o XML nem faz OCR do texto da nota. O leitor de imagens espera PNG, JPEG ou WebP de até 10 MB.
- Na demonstração, use XML fictício com `tpAmb=2`, de até 1 MB e 150 itens. Valores incompatíveis, parcelas divergentes, destinatário incorreto ou conversão de unidade sem confirmação bloqueiam a entrada. A diferença de arredondamento é distribuída em centavos.
- O extrato deve pertencer a uma conta e conter até 250 movimentos. O formato CSV é `data;valor;referencia;descricao`. Confira as sugestões. Datas próximas e valores ambíguos exigem escolha manual.
- A encomenda pendente não reserva estoque. O caixa confere a disponibilidade na venda. A repetição da mesma referência e do mesmo conteúdo retoma o pedido importado.
- Os arquivos fiscais de saída e o boleto de teste não têm validade legal ou bancária. A demonstração não aceita credenciais de banco ou certificado de produção.
- O navegador pode remover dados locais. Exporte uma cópia antes de limpar o armazenamento ou trocar de computador. A sala de teste tem capacidade limitada e não substitui backup operacional.

## Execução e validação

Use Node.js 24.10 ou superior. Para uma sessão individual de desenvolvimento, execute `npm ci` e `npm run demo`. O endereço é <http://127.0.0.1:3000/login>. O banco local de demonstração é independente da versão hospedada.

| Verificação | Comando e ambiente |
| --- | --- |
| Tipos, estilo e regressões | `npm run typecheck`, `npm run lint` e `npm test`. O PowerShell 7 habilita verificações adicionais. A proteção DPAPI exige Windows. |
| Compilação e rotas | `npm run build` e `npm run test:http`. Para testar a distribuição isolada, defina `TR_CONTROL_PACKAGE=1` nos dois comandos. |
| Fluxos no navegador | Após o build, rode `npm run test:ui` no mesmo ambiente. O teste inicia um servidor temporário em loopback com dados próprios, repete as verificações HTTP e usa Chromium. Defina `TR_TEST_BROWSER` com o caminho do executável ou use Edge no Windows e Chrome nos demais sistemas. |
| PostgreSQL e rede | `npm run test:native` com `TR_TEST_PG_BIN` indicando os binários de PostgreSQL 17 e `npm run test:lan` com OpenSSL. |
| Computadores da loja | Siga [Operação Windows](operacao-windows.md) e [Demonstração portátil](demo-portatil.md). |

## Entrega para homologação

As migrações de `202612100064` até `202612100076` vêm depois da base 063. Preserve a ordem e valide uma cópia restaurada em ambiente isolado. Os procedimentos de estoque, devolução, comissão, conciliação e expedição verificam escopo e permissões no banco. Não copie o marcador privado `tr_sandbox.isolated` para uma base real. Ele é criado somente na inicialização da demonstração.

Os pontos de integração ficam em [pagamentos](../src/lib/payment-provider.ts), [fiscal](../src/lib/fiscal-provider.ts), [arquivos bancários](../src/lib/bank-files.ts) e [pedidos do canal](../src/lib/channel-order.ts). Os testes usam simulações isoladas. Habilitar transações externas requer implementar, revisar e homologar os adaptadores correspondentes.
