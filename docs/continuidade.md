# TR Control | Continuidade de desenvolvimento

> Este histórico descreve a versão anterior. Para o escopo posterior à base 063, consulte [Operação em demonstração](operacao-demonstracao.md).

**17/12/2026 · Versão para homologação.** A referência é o código do repositório em `f3f45de` e a lista de 34 tarefas derivada do relatório da TR Design. O funcionamento em produção ainda precisa de comprovação no ambiente da loja.

O pacote Portable abre com dados sintéticos. Para testar com um banco comercial, use uma instalação isolada do servidor e uma cópia de dados autorizada para teste. O comprovante comercial não substitui uma nota fiscal.

## Evidências desta rodada

O build de distribuição `Qji1O77bLzGMhEEmBRon2` gerou pacotes para demonstração, servidor e terminal. Os executáveis foram compilados sem certificado de assinatura. Os hashes de distribuição estão em `dist/SHA256SUMS.txt`.

| Ensaio | Resultado |
| --- | --- |
| Compilação, tipos e lint | Builds padrão e standalone concluídos. A suíte final de `npm test` passou em 33 grupos, sem falhas ou grupos ignorados. |
| Teste HTTP com demonstração | 40 respostas conferidas, incluindo os PDFs de duas filiais, os dois formatos térmicos, busca e exportação CSV. |
| Banco e permissões | 450 verificações na suíte de banco. O PostgreSQL nativo carregou 57 migrações, incluindo as duas de identidade local. |
| Restauração nativa | Duas instâncias temporárias de PostgreSQL 17.12. Com a origem desligada, o destino reproduziu as 16 métricas do backup e as permissões. |
| Windows | 5.534 arquivos do servidor conferidos no PowerShell 5.1 e 7. Verificação dos 3.233 arquivos listados no manifesto do ZIP da demo. A cópia extraída em diretório de teste abriu quatro empresas e oito filiais. |
| Interface | Inspeção do painel, fotos do catálogo e alternância do PDV Express para o Comercial. Nenhuma operação financeira pela interface. |
| Desempenho da leitura de XML | O teste de 150 itens atingiu o limite de 10 segundos em uma rodada sob carga. Passou isoladamente e na repetição da suíte com o mesmo limite. Medir no computador da loja. |

Não houve atualização de uma base comercial, instalação de serviços do Windows, cobrança ou envio fiscal. A contingência continua desligada na configuração padrão.

## Situação das tarefas

As linhas indicam o trabalho realizado e a evidência que ainda falta. Um teste local aprovado cobre apenas o cenário descrito.

| Nº | Trabalho desta versão | Verificação ou dependência restante |
| --- | --- | --- |
| 01 | Servidor, banco e recursos de navegação locais. O teste HTTP verifica recursos externos declarados nas páginas. | Iniciar e operar com o acesso à internet realmente desligado. |
| 02 | A chave do caixa muda a cada sucesso. O banco conserva a chave para reenvios. | Três suprimentos e três sangrias pela interface no mesmo formulário. Verificar o saldo ao final. |
| 03 | Cálculo exato de quantidades em centavos e rateio do resíduo no recebimento parcial. | Testes de frações e entregas de meia unidade em banco sintético. |
| 04 | Bases R26 criadas em memória. A suíte compara os tipos de retorno das funções do banco usadas no aplicativo. | Executar novamente sempre que mudar uma migração. |
| 05 | PostgreSQL 17 nativo inicializado em diretório descartável. Duas conexões disputaram a última unidade e o teste conferiu os dados após reinício do banco. | Repetir após reinício do computador com os serviços instalados. |
| 06 | Gateway local com pareamento, vínculo de filial e repasse autenticado ao aplicativo. | Rede física com servidor e duas estações. |
| 07 | Validação da origem local, vínculo exato de sessão e estação, separação de demonstração e CLI de equipe. | Verificar os perfis nos instaladores e a revogação com terminais reais. |
| 08 | Fila persistente de pendências em dinheiro, com controle de operador e reenvio. | Desativada por padrão. Conferir perda de rede, reinício, reconciliação e regras de entrega antes de habilitar. |
| 09 | O backup grava métricas da mesma captura do banco que o arquivo de restauração. A restauração nativa com origem desligada passou. | Ensaiar o agendamento instalado, retenção, perda da máquina e recuperação sob outro administrador. |
| 10 | Pasta dedicada e remoção seletiva. O gerenciador está legível no Windows PowerShell 5.1. Entraram os XSD originais e correções de dependências do Terminal. | O teste sintético preserva arquivos externos e alterados. Restam 11 alertas moderados na cadeia de empacotamento. |
| 11 | Scripts de distribuição do servidor, Terminal e demonstração portátil. Guia atual independente dos manuais históricos ausentes. | Instalação limpa, atualização, recuperação, remoção e assinatura digital. |
| 12 | PDV Express mantido. Testes de carrinho, baixa, pagamento único e comprovantes em ambiente isolado. | Conferir o fluxo completo de balcão com operador da loja. |
| 13 | Frente comercial integrada, histórico e retomada por identificador após mais de 30 vendas. | Testar rotinas completas de loja de móveis e de materiais elétricos. |
| 14 | Gestão de operadores, vínculo de vendedores e restrição por empresa ou filial. | [Gestão local da equipe](local-staff.md). Conferir os perfis no servidor instalado. |
| 15 | Paginação financeira e baixa de títulos antigos, despesas recorrentes e períodos em horário local. | O teste sintético cobre 151 lançamentos e baixa parcial e total na quarta página. Revisar categorias, combustível e conciliação com os responsáveis. |
| 16 | Revisão de pedido pendente, conversão em venda e recebimentos fracionados. | Conferir as aprovações, cancelamentos e documentos da operação real. |
| 17 | Inventário paginado com cancelamento e reabertura que preservam o histórico. | O teste de 501 saldos verifica mudança de estoque, conflito e nova contagem. |
| 18 | Destinatário e fornecedor conferidos na entrada de NF-e. Correção dos arquivos XSD e do XML de 150 itens. | Importar modelos representativos autorizados. Parcelas e rateios sem suporte seguem bloqueados. |
| 19 | Simulador de Pix e cartão em testes separados da venda. | Escolher provedor ou TEF, obter homologação, testar confirmação, recusa, estorno e conciliação. Nenhuma cobrança real foi habilitada. |
| 20 | Leitura de XML, assinatura com certificado de teste e respostas fiscais controladas. | Definir modelo de emissão, ambiente, provedor e certificado aplicáveis. Sem autorização real de NF-e ou NFC-e. |
| 21 | Edição de orçamento preserva a versão com microssegundos. | Conferir conflitos entre duas estações. |
| 22 | Consultas tabulares compartilhadas. PDFs de estoque aprovados via HTTP em duas filiais. O teste do banco conferiu 0, 5 e 501 produtos, sem repetir códigos. | Repetir a exportação no servidor instalado. |
| 23 | Logotipo no banco e PDFs comerciais com dados da empresa e cliente. | Revisar a apresentação com a identidade de cada estabelecimento. |
| 24 | Compartilhamento do arquivo PDF quando o dispositivo oferece esse recurso e download como alternativa. | Testar em aplicativo compatível sem dados reais. |
| 25 | Comprovante A4 e térmico de 58 e 80 mm. Prévia de documentos no Terminal para rotas permitidas. | PDFs térmicos testados com 2 e 100 itens. Revisar prévias no Windows instalado. |
| 26 | Modelos de etiquetas e códigos de barras mantidos. | Impressão, corte, leitura e margens em equipamentos reais. |
| 27 | Menus com destinos ativos, indicação de conexão, foco de teclado, ajustes responsivos e aviso de demonstração. | Revisar visualmente os fluxos com usuários e resoluções da loja. |
| 28 | Dashboard com períodos, projeção, despesas, estoque e dias sem vendas. | Conferir indicadores com dados de referência de cada filial. |
| 29 | Pesquisa operacional e ensaio de catálogo sintético disponíveis. | Medir o desempenho na rede do cliente com usuários simultâneos. |
| 30 | Suíte integrada, testes HTTP e ensaios dos pacotes separados. | Guardar a evidência de cada repetição com o identificador do build. |
| 31 | Roteiro de teste sem internet abaixo. | Pendente em um ambiente onde seja possível desligar somente a internet. |
| 32 | Testes separados de concorrência, gateway e reconciliação de pendências. | Pendente com máquinas distintas e perda real da conexão. |
| 33 | Empacotamento, manifesto e teste de remoção seletiva. | Instalar e atualizar em computadores limpos, restaurar em outro ambiente e desinstalar. |
| 34 | Versão de avaliação local. | Sem liberação comercial até homologação e confirmação das dependências externas. |

## Operar sem internet e tratar interrupções

**Internet desligada, servidor funcionando.** Em laboratório, manter a rede interna ligada e interromper apenas a saída para a internet. Iniciar o servidor, entrar com usuário local e cadastrar produto e cliente. Fazer orçamento, pedido e venda em dinheiro. Conferir estoque, financeiro, comprovante e logo. Reiniciar o computador e comparar os registros. Pix, cartão e serviços fiscais externos ficam fora desse ensaio.

**Terminal sem acesso ao servidor.** A opção experimental `TR_CONTROL_CASH_CONTINGENCY=1` só atua no modo `local`. Ativar apenas em uma instância de teste e reiniciar o aplicativo. Usar uma aba do PDV já carregada. A fila não permite iniciar o aplicativo, autenticar ou obter um catálogo novo sem o servidor. O modo PWA oferece uma página informativa para navegação sem conexão.

1. Com sessão de caixa aberta e carrinho preenchido, interromper o acesso desse terminal ao servidor. Aguardar a verificação de conexão.
2. Usar **Guardar pendência** para venda nova em dinheiro, sem cliente, acréscimo ou desconto. Guardar a referência visível antes de repetir a operação.
3. O registro fica no IndexedDB daquele perfil do navegador, por empresa, filial e operador. A fila não reserva estoque nem é um backup. Não apagar dados do navegador, reinstalar o terminal ou fechar o caixa com pendências. Não entregar produtos com base em uma confirmação local.
4. Ao retornar a conexão, manter o PDV aberto com o mesmo operador e origem. O aplicativo tenta reconciliar na ordem de gravação e preserva a chave original. Uma falha de negócio interrompe a fila para conferência.
5. Em conflito de preço, estoque ou caixa encerrado, preservar a pendência, consultar o histórico e acionar o responsável. Não lançar a mesma venda com outra chave sem averiguar o registro anterior. A resolução gerencial dessas divergências ainda pede homologação.

**Queda e recuperação.** Conferir o último backup verificado antes de atualização. Manter o destino fora da pasta de instalação. Restaurar em instância separada, comparar dados e permissões, testar login de operador e validar o saldo da última sessão.

## Backup diário no Windows

O utilitário auxiliar `scripts/export-backup-task.ps1` do código-fonte gera um XML para o Agendador de Tarefas. Ele não ativa tarefas no sistema. Execute sob a mesma conta Windows que provisionou o segredo DPAPI, depois de testar o backup manual. Exemplo para uma instalação de laboratório com o destino em outra unidade:

```powershell
.\scripts\export-backup-task.ps1 -ServerRoot 'C:\Program Files\TR Design\TR Control\Server' -InstanceRoot 'C:\ProgramData\TR Design\TR Control\Server' -BackupDir 'D:\Backups\TRControl' -OutputXml 'D:\Backups\TRControl-diario.xml' -At '18:00'
```

Revise os caminhos e a permissão de gravação antes de importar o XML. A tarefa exige que a conta configurada esteja conectada. A agenda não remove cópias antigas. Defina uma política de retenção e faça um teste de restauração antes de confiar nas cópias.

Para repetir o ensaio descartável em Windows, aponte `TR_TEST_PG_ARCHIVE` para o ZIP oficial de binários EDB 17.12 revisão 4 e `TR_TEST_PG_BIN` para a pasta dos programas do PostgreSQL do pacote de servidor. Execute `node scripts/native-backup-check.mjs`. O teste confere a origem dos programas e cria duas instâncias temporárias sem registrar serviços.

## Guias

- [Demonstração portátil](demo-portatil.md)
- [Operação, instalação e backup no Windows](operacao-windows.md)
- [Equipe, filiais e sessões](local-staff.md)
- [Pagamentos e integração fiscal](pagamentos-e-fiscal.md)
