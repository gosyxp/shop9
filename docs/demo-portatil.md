# TR Control • demonstração portátil para Windows x64

Este pacote é para avaliação local com dados sintéticos. A demonstração usa uma identidade fictícia compartilhada. Não insira senhas, certificados, documentos, dados de clientes ou transações reais.

1. Se recebeu um ZIP, extraia tudo em uma pasta nova, curta e gravável, por exemplo `C:\TRDemo`. Evite diretórios sincronizados e unidades de rede. Mantenha todos os arquivos juntos.
2. Abra `INICIAR-DEMO.cmd`. Aguarde a inicialização do servidor. Ele escuta somente em `127.0.0.1`.
3. Acesse [Empresas de demonstração](http://127.0.0.1:3167/app/companies) no navegador do mesmo computador. O primeiro acesso cria o banco e pode demorar alguns minutos. Escolha uma das quatro empresas e uma filial.
4. Mantenha a janela do servidor aberta durante o uso. Para encerrar, aguarde as operações em andamento, volte à janela e pressione Ctrl+C.

Se a porta estiver ocupada, não encerre outros programas. Para usar outra porta, abra o PowerShell na pasta extraída e execute `.\runtime\node.exe .\demo-portable.mjs 3168`. Nesse caso, abra [a demonstração na porta 3168](http://127.0.0.1:3168/app/companies).

## Dados e funcionamento sem internet

O servidor, o Node e o banco PGlite ficam na pasta extraída. O pacote não registra serviços do Windows nem usa o PostgreSQL da loja. Os dados persistem em `dados-demo\pgdata`. Inicie somente um processo por cópia. Para recomeçar, extraia o pacote original em outra pasta vazia. Evite misturar versões ou reutilizar outras bases.

A demonstração dispensa conexão externa para os dados locais. Pagamentos reais, emissão fiscal, integração com serviços externos, acesso de vários terminais e restauração de produção estão fora do ensaio. Um teste em loopback não comprova operação em rede física.

O iniciador verifica os arquivos de inicialização, scripts e migrações. Para conferir todos os componentes sem iniciar o servidor, execute `.\runtime\node.exe .\demo-portable.mjs --verificar` no PowerShell. Se um arquivo tiver sido alterado, use outra cópia de origem confiável. Para redistribuir, confira as licenças do runtime e das dependências. A versão do Node consta em `manifesto.json`.

## Gerar outra cópia a partir do repositório

Em uma cópia limpa sem .env ou credenciais de serviços, use Windows x64 e Node.js 24.10 ou superior. Instale previamente as dependências do arquivo de bloqueio com `npm.cmd ci`. No PowerShell, a partir da raiz, execute

```powershell
$env:TR_CONTROL_PACKAGE = '1'
$env:TR_CONTROL_BUILD_DIST_DIR = '.next-package'
npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw 'Build incompleto' }
Remove-Item Env:TR_CONTROL_PACKAGE, Env:TR_CONTROL_BUILD_DIST_DIR
node scripts/package-demo-windows.mjs
node scripts/test-demo-portable.mjs
```

O gerador usa o Node local e os arquivos do build, sem baixar componentes. A pasta padrão é `dist\TR-Control-Demo-Portable`. Para uma nova saída, passe o mesmo caminho inédito como primeiro argumento aos dois scripts. O teste usa uma cópia isolada e não inicia interface gráfica. Se for distribuir um ZIP, compacte apenas a pasta original ainda sem `dados-demo`.
