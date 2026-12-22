# TR Control V3 · estoque e financeiro

A V3 liga a entrada da mercadoria à conta a pagar e acompanha o caminho da venda até o dinheiro disponível. **Meu painel** reúne as pendências da filial. Quem usa a demonstração pode criar os exemplos abaixo, sem dinheiro real.

## Onde testar

| Ambiente | Como abrir | Dados e conexão |
| --- | --- | --- |
| Servidor local da loja | Use o [roteiro Windows](operacao-windows.md) e os perfis da filial. | O aplicativo e o PostgreSQL ficam na loja. A operação local de estoque e financeiro funciona sem internet e dispensa Supabase remoto. Os terminais precisam alcançar o servidor pela rede local. |
| Demonstração local | Com Node.js 24.10 ou superior e dependências instaladas, rode `npm run demo` e abra [a demonstração](http://127.0.0.1:3000/login) no mesmo computador. | Dados sintéticos em ambiente separado da loja. Para o pacote Windows, veja a [demonstração portátil](demo-portatil.md). |
| [Sites individual](https://tr-control-teste.carlosx9.chatgpt.site/) | Escolha uma loja e **Abrir painel V3**. Use **Administração** para testar retiradas. | Na primeira abertura, mantenha a internet até aparecer **Individual · recursos offline disponíveis**. Depois, reabra no mesmo navegador e dispositivo. Use a cópia de segurança da tela inicial antes de limpar os dados do navegador. |
| Sites em equipe | Abra o convite privado e use **Copiar convite** para compartilhar com outro testador autorizado. | A sala precisa de internet e mostra os mesmos dados nos dispositivos conectados. O link público simples abre uma demonstração independente para cada navegador. |

No Sites, use dados, XML e comprovantes fictícios. A sala compartilhada tem limite de tamanho. Para validar anexos maiores ou restaurar cópias, prefira a demonstração individual. Se uma versão antiga ainda estiver aberta, feche as abas do TR Control e reabra o site conectado antes de testar sem internet.

## Roteiro em dupla

Na mesma loja, comece pela matriz. Em **Meu painel**, clique em **Criar exemplos da V3**. Esse comando existe apenas em demonstração e cria um conjunto por filial. Os exemplos entram nos indicadores da filial. A venda usa um caixa de treino separado, fechado pelo próprio exercício. Depois, abra **Treino V3** para ir direto aos registros.

| Passo | Ação | Resultado esperado em uma filial nova |
| --- | --- | --- |
| 1 | Abra a ficha do **Mix de frutas**. | Entraram 14 unidades e saíram 12 numa venda de R$ 120,00. O saldo de 2 unidades cobre cerca de 5 dias. A ficha mostra o endereço 02 / B / 03 e um lote que vence em 6 dias. |
| 2 | Compare as cotações e abra **Reposição**. | Serra passou de R$ 6,00 para R$ 6,60. Vale oferece R$ 5,90. Com máximo de 20 e nenhum pedido pendente, a sugestão é de 18 unidades, por R$ 106,20 ao menor preço. |
| 3 | Gere o pedido e consulte **Compras**. | O pedido entra como pendente e a sugestão considera a quantidade já pedida. O recebimento é que gera estoque e conta a pagar. Não há envio ao fornecedor. |
| 4 | Em **Preços e etiquetas**, selecione o **Chá gelado**. Simule margem de 30%, confira a prévia e aplique. | O custo é R$ 5,00. O preço sugerido é R$ 7,15. Imprima o PDF ou desfaça no histórico enquanto os preços permanecerem iguais aos gravados. |
| 5 | Em **Cobranças**, abra a mensalidade de R$ 125,05. Revise a mensagem, registre o contato e renegocie em duas vezes. | As parcelas começam em R$ 62,53 e R$ 62,52. Confira as datas no calendário. O título original preserva a referência, os pagamentos anteriores e o histórico. |
| 6 | Em **Pagar e receber**, filtre por `Treino V3` e selecione as despesas. | O serviço de R$ 360,01 vira três títulos de R$ 120,01, R$ 120,00 e R$ 120,00. Confira a conta e o total antes da baixa em lote. |
| 7 | Em **Cartões**, localize a venda de duas parcelas. | A taxa de 2,5% sobre R$ 120,00 deixa R$ 117,00 líquidos. Cada parcela prevê R$ 58,50. Informe R$ 58,00 na primeira e registre a diferença. O saldo só muda após a revisão e a justificativa. |
| 8 | Na outra filial, crie os exemplos. Na matriz, abra a ficha do mix e envie uma unidade em **Transferência rápida**. | A matriz baixa uma unidade na expedição. Na filial, abra **Transferências**, receba e conclua. O lote e a validade acompanham a unidade. |

As etapas que alteram quantidades mudam as sugestões seguintes. Se já houve compras, perdas, transferências ou vendas na filial, confira o histórico antes de comparar os valores. A meta de treino só é gravada quando o mês ainda não tem meta.

## Estoque no dia a dia

- **Entrada e contagem** aceita câmera, imagem, digitação e leitor que funciona como teclado. A câmera exige permissão e contexto seguro, como HTTPS ou localhost. A imagem é decodificada no aparelho. A câmera fecha após uma leitura para evitar repetição.
- **Receber compra** serve para compras sem pedido ou NF-e já lançados. Leia até 150 linhas, cadastre itens novos, informe custos, quantidades, lote e validade. Cada linha gera um título vinculado ao recebimento. A referência comum abre as contas dessa compra para conferência ou baixa em grupo.
- **Ler NF-e** permite revisar o XML e procurar cadastros além da lista inicial. Para cadastrar um produto, confira o custo após rateio e o preço sugerido. Se uma caixa equivale a 12 unidades, informe o fator 12. O lote recebe a quantidade convertida. A confirmação grava mercadoria e obrigações juntas. Se a linha estiver dividida entre lotes, deixe o lote vazio e distribua na ficha. A leitura de uma chave ou QR não busca o XML na internet.
- **Ajuste de entrada** requer justificativa e altera o saldo físico sem gerar obrigação financeira. **Contar inventário** permite abrir uma contagem cega, somar leituras, ajustar frações e enviar para conferência. Só a conclusão do inventário ajusta diferenças.
- **Ficha de estoque** reúne corredor, prateleira, posição, saldos, fornecedores, custos, margem, giro, composição e movimentos. Identificar lotes distribui saldo existente. O sistema permite a venda até o dia da validade, conforme o fuso da loja. Depois, a mercadoria permanece no físico até a baixa. Registre o motivo de perda, avaria ou vencimento.
- **Montagem de kit** baixa os componentes e inclui unidades prontas. A venda baixa o kit. A validade acompanha o componente que vence primeiro ou uma data anterior informada. Uma composição circular e um estorno isolado de componente são bloqueados.
- **Transferência** exige cadastro equivalente na filial de destino. Use o mesmo SKU e unidade e confira os códigos de barras. A expedição valida lotes no destino e reserva a identificação com quantidade zero. Apenas o recebimento libera o saldo.
- **Preços e etiquetas** permite ajustar linhas individuais, aplicar preço fixo, variação percentual ou margem sobre venda. O cálculo de margem divide o custo por `(1 − margem)` e arredonda para cima no centavo. É possível gerar até 240 etiquetas em PDF por impressão em A4, 40 × 30 ou 50 × 30 mm.
- **Curva ABC** usa a receita dos últimos 30 dias, ajustada por descontos e devoluções. Ordena os produtos pela receita e usa os cortes de 80% e 95% da receita acumulada anterior ao produto. Itens sem receita ficam na classe C.
- **Reposição** usa 30 dias de vendas líquidas, 7 de entrega, 3 de segurança e 15 entre compras. Considera ponto de pedido, mínimo, máximo, pedidos pendentes e saldo disponível. Sem vendas, a cobertura aparece como **Sem giro**. Use **Personalizar prazos** para simular outros cenários.

## Financeiro no dia a dia

| Tela | Como interpretar |
| --- | --- |
| Visão geral | Disponível é a soma de caixa e bancos, descontado o bruto de cartões em trânsito. O valor líquido previsto aparece em cartões. A confirmação do repasse movimenta a conta escolhida e evita somar o recebimento duas vezes. |
| Calendário e projeção | Veja vencimentos e repasses por dia. A previsão parte do disponível e usa horizontes de 7, 15, 30 e 90 dias. Reserva pagamentos vencidos e sem data hoje. Recebimentos atrasados ou sem data e repasses positivos em atraso ficam fora até regularização. |
| Filiais | Na visão geral e no calendário, escolha todas as filiais autorizadas. Um terminal vinculado a uma filial continua restrito. Os lançamentos são feitos na filial selecionada. |
| Pagar e receber | Crie contas e simule até 48 parcelas mensais. Centavos restantes entram nas primeiras parcelas. Meses curtos usam o último dia válido, preservando o dia de referência nos meses seguintes. É possível registrar baixa parcial, editar vencimento permitido e anexar até 5 comprovantes de até 512 KB cada em PDF, JPEG ou PNG. |
| Cobranças | Veja as faixas de 1–7, 8–30, 31–60 e mais de 60 dias para o filtro inteiro. Revise e copie a mensagem para WhatsApp. O envio é manual. Ao renegociar, as baixas já feitas permanecem e o saldo ganha um novo calendário. A baixa em lote inclui o atraso ou a próxima parcela. Para antecipar o restante, marque a opção de quitação integral. |
| Cartões | Cadastre prazo e taxa por modalidade. Mudanças do plano não alteram repasses já contratados. Parcelas seguintes são espaçadas por 30 dias. Sem taxa definida, o valor é provisório. A diferença exige revisão antes de afetar o disponível. |
| Caixa e sócios | Confira divergências no fechamento. Apenas proprietário ou administrador registra e estorna retiradas elegíveis. A retirada reduz o disponível sem afetar o resultado operacional. Ela é distinta da sangria de uma sessão de caixa. |
| Resultado e metas | A margem bruta por produto considera receita e custo conhecido das vendas. O resultado do mês e a DRE incluem receitas e despesas operacionais, juros, descontos, perdas e taxas de cartão. A compra para estoque entra no custo quando a mercadoria é vendida. O painel sinaliza custos ou taxas incompletos. |
| Ponto de equilíbrio | Divida o custo fixo mensal pela margem de contribuição planejada. Com R$ 250,00 e 35%, o ponto de equilíbrio é R$ 714,29. O cadastro da meta não gera uma despesa. |

O resumo por período da **Tesouraria** mostra também o saldo contábil e a margem após despesas operacionais. Para conferir o resultado mensal com perdas e taxas, use **Resultado e metas** ou **Controladoria → DRE e fluxo**. Na controladoria, o fluxo contábil acompanha as datas de lançamento. A agenda da central financeira acompanha o dinheiro efetivamente disponível e os repasses previstos.

## Atalhos, notificações e histórico

- Abra **Meu painel → Personalizar** para escolher os blocos, usar o menu simplificado e ordenar até 12 favoritos. Fora de um campo de digitação, use **Alt + Shift** com a letra ou o número configurado. Os módulos mais usados aparecem conforme você navega.
- Fora do PDV, use **Ctrl + K** ou **/** para pesquisar funções e registros. A busca considera o perfil e a filial. Para cadastrar sem perder o trabalho em andamento, abra **Cadastro rápido** e escolha produto, cliente, fornecedor ou conta conforme a permissão do usuário.
- Em **Meus filtros**, salve até 15 consultas por tela. Por exemplo, salve uma com os itens que podem acabar na semana e outra com contas a pagar vencidas. Favoritos, atalhos e filtros ficam no navegador daquele usuário. Limpar o armazenamento também remove essas preferências.
- O sino abre as notificações. As regras usam dados da filial, sem consultar serviços externos. Destacam cobertura de até 7 dias, lotes vencidos ou a vencer em 30 dias, preço abaixo do custo, aumento na cotação, itens parados há 90 dias, atrasos, divergências e a primeira data de saldo negativo previsto. A queda da margem bruta compara o mês em curso ao anterior quando ambos têm receita positiva e os custos são conhecidos.
- No **Histórico**, abra a operação para conferir o lançamento e a autoria. Uma alteração de preços só pode ser desfeita quando os valores atuais permitem restaurar os anteriores. Para estornos, use a ação oferecida na ficha ou na conta e informe o motivo. O histórico preserva o lançamento e a correção. Operações vinculadas, como venda e montagem de kit, exigem tratamento do conjunto.

## Planilhas e relatórios

Use o modelo da tela de destino. O processamento é local. Para importar, use arquivos de até 2 MB. Em Excel, salve como `.xlsx`, com valores na primeira aba visível, sem fórmulas. Mantenha códigos de barras e SKU como texto para preservar zeros à esquerda.

- **Produtos** aceita Excel ou CSV com até 5.000 linhas de dados. Confira o mapeamento de nome, SKU, código de barras, unidade, preço de venda, custo, saldo inicial, mínimo, máximo, corredor, prateleira, posição, lote e validade. Nome e preço são obrigatórios. Use **Saldo inicial** apenas para abertura do estoque. O lançamento entra no histórico sem gerar conta a pagar. Se a importação parar, confira os blocos já concluídos de até 500 linhas antes de retomar.
- **Relatório de estoque** separa o saldo **Físico** do **Disponível**, que exclui os lotes vencidos. O PDF atende até 5.000 produtos ativos. Os saldos exportados servem para consulta. Reimportá-los como saldo inicial pode duplicar a abertura.
- **Financeiro** aceita Excel com até 150 linhas e 500 parcelas no conjunto. Preserve a ordem de **Tipo, Descrição, Valor total, Vencimento, Parcelas, Pessoa, Categoria**. Revise as parcelas e o total antes de confirmar. Uma nova importação confirmada cria novos títulos. Para exportar contas e lucratividade, selecione blocos de até 5.000 registros.

## Atualização e validação

A V3 usa as migrações de `202612100077` a `202612100095` sobre a versão anterior. Antes de atualizar uma instalação, guarde uma cópia de segurança e teste a restauração em uma pasta separada. Use o procedimento do [servidor local](operacao-windows.md) para conferir a versão e as migrações. No Sites, abra a demonstração individual com internet para carregar a versão nova antes de se desconectar. A sala compartilhada continua conectada e pede atualização em caso de gravações concorrentes.

Para verificar o código, siga a [preparação da suíte](../README.md) e use bases descartáveis.

| Verificação | O que observar |
| --- | --- |
| `npm test` | Integridade de estoque, lotes, caixa, acordos, títulos, relatórios, permissões, planilhas e restauração. |
| `npm run test:native` | Duas conexões no PostgreSQL 17 local. Confira a disputa da última unidade, o reenvio de operações e a prevenção de baixas duplicadas. |
| `npm run test:upgrade` | Restauração física de um banco V2 sintético com o servidor parado. Confere a proteção contra atualização sem backup e reaplica o atualizador. Uma segunda restauração já na V3 confere lote, preço, comprovante, baixa e a proteção contra duplicação. |
| `npm run test:lan` | TLS e autenticação do gateway em um computador. A homologação com dois dispositivos físicos é uma etapa separada. |
| `npm run build`, `npm run typecheck`, `npm run test:ui` e `npm run lint` | Aplicativo isolado, rotas HTTP, leitura simulada com câmera, notas, movimento entre filiais, financeiro, atalhos e telas de celular e computador. |
| `npm run bench:operations` | Carga sintética de 5.000 produtos, 500 lotes e 2.000 títulos. Os tempos variam conforme o equipamento. |

Antes de usar dados reais, valide o instalador Windows, a restauração, a proteção de certificados, os dispositivos de leitura e impressão, o uso sem internet e a rede física da loja. A demo mantém emissão fiscal, boletos, Pix, cartões e TEF em simulação. Consulte os [limites das integrações](pagamentos-e-fiscal.md) e o [roteiro das demais funções](operacao-demonstracao.md).
