# TR Control no Windows

Guia para uma instalação nova em laboratório. Os comandos de instalação, serviço e recuperação exigem uma máquina de teste dedicada. Os dados comerciais devem ser sintéticos até que a equipe valide a operação e a restauração no ambiente de destino. Este guia cobre o fluxo atual do repositório. Os relatórios históricos GTR não acompanham o código.

## Escolha do ambiente

| Ambiente | Uso e dependências |
|---|---|
| Demonstração | Node.js 24.10 ou superior, `npm.cmd ci`, `npm.cmd run demo`, navegador em `http://127.0.0.1:3000/login`. O arquivo INICIAR-TR-CONTROL.bat também usa esse modo. |
| Servidor Windows | PostgreSQL 17 local, Node, WinSW e aplicativo standalone. A porta HTTP padrão é 3107 no próprio servidor. O PostgreSQL escuta em 127.0.0.1 na porta 54329. |
| Terminal Windows | Conecta ao servidor. Para outros computadores, requer rede local, HTTPS, certificado confiável e pareamento com uma filial. |

## Montar uma distribuição

Use uma cópia limpa do código, sem arquivos .env ou dados operacionais. Na raiz do projeto, execute os blocos em PowerShell. Troque os caminhos conforme sua máquina. O diretório de saída precisa ser novo.

```powershell
npm.cmd ci
$env:TR_CONTROL_PACKAGE = '1'
$env:TR_CONTROL_BUILD_DIST_DIR = '.next-package'
npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw 'Build incompleto' }
npm.cmd run test:http
if ($LASTEXITCODE -ne 0) { throw 'Falha no teste HTTP do standalone' }
Remove-Item Env:TR_CONTROL_PACKAGE, Env:TR_CONTROL_BUILD_DIST_DIR
```

Os insumos do servidor são o ZIP oficial do Node.js 24.14.0 para Windows x64, os binários ZIP do PostgreSQL 17.12, o executável WinSW 2.14.2 e a licença do WinSW. O empacotador verifica os hashes fixados no código. Verifique a origem dos binários antes de usar. Um manifesto SHA-256 detecta divergências e não autentica o fornecedor.

```powershell
$package = 'C:\TRBuild\Server'
$inputs = @{
  OutputDir = $package
  NodeArchive = 'C:\TRBuild\node-v24.14.0-win-x64.zip'
  PostgresArchive = 'C:\TRBuild\postgres-17.12.zip'
  WinSWExe = 'C:\TRBuild\WinSW.exe'
  WinSWLicense = 'C:\TRBuild\WinSW-LICENSE.txt'
}
.\scripts\package-server-windows.ps1 @inputs
.\scripts\verify-server-package.ps1 -PackageRoot $package
makensis.exe "/DPACKAGE_ROOT=$package" "/DOUTPUT_EXE=C:\TRBuild\TR-Control-Server.exe" installer\server-alpha.nsi
```

O último comando requer NSIS. O empacotador também aceita `-VerifiedRuntimePackage` em lugar dos quatro insumos, apontando para um pacote portátil íntegro e de origem confiável. O verificador destina-se ao pacote antes da instalação. Os serviços criam arquivos adicionais durante o uso.

Para montar o Terminal em separado, execute `npm.cmd ci --prefix terminal`, `npm.cmd test --prefix terminal` e `npm.cmd run dist:win --prefix terminal`. Confira os instaladores e a assinatura antes de distribuir. Faça o primeiro ensaio em Windows limpo.

O Terminal usa NSIS e gera instaladores sem publicar artefatos automaticamente. O arquivo `terminal/.npmrc` mantém fora da instalação as dependências exclusivas do plugin Squirrel. Para conferir o conjunto instalado, use `npm.cmd audit --prefix terminal`. Para revisar também os pacotes opcionais para esta distribuição, execute `npm.cmd audit --prefix terminal --include=peer`. Esse segundo comando inclui a versão antiga do `glob` trazida por `electron-winstaller`. Reavalie os avisos e as versões antes de habilitar outro formato de instalador.

## Instalar e operar

1. Crie um ponto de recuperação da máquina de laboratório e confirme que não existe uma instalação anterior. O instalador recusa pastas de programa e dados existentes. Não exclua uma pasta antiga para contornar esse bloqueio.
2. Execute o instalador do servidor como administrador. Escolha uma pasta nova, exclusiva e sem acentos. Informe e-mail, senha de pelo menos 14 caracteres e destino de backup fora das pastas de programa e de dados ativos. Na ausência de destino personalizado, o instalador usa a pasta backups da instância.
3. Confirme os serviços TRControlPostgres e TRControlApp. Abra `http://127.0.0.1:3107/api/local/status` e confira os valores `available` de servidor e banco. Depois abra `http://127.0.0.1:3107/login`.
4. Use o Server Manager para verificar o estado e iniciar backups. Iniciar, parar e reiniciar serviços requer elevação. A consulta opcional à internet fica desativada por padrão. Para diagnóstico, consulte a pasta logs da instância.
5. Teste o acesso de administrador, gerente, operador e visualizador com dados fictícios. Verifique operações permitidas e bloqueadas para empresa, filial e estação. Use perfis comerciais para operar o caixa.

O diretório de dados padrão é `%ProgramData%\TR Design\TR Control\Server`. O segredo de backup é protegido pelo Windows para o usuário que provisionou a instância. Execute a rotina com essa identidade e registre uma alternativa de recuperação testada. O serviço utiliza uma credencial própria. Não copie arquivos de segredos entre contas.

### Recuperação da instalação

- Se a preparação falhar, corrija o erro e escolha **Tentar novamente**. A pasta definitiva aparece somente após criar o administrador, gravar a configuração e parar o PostgreSQL de preparação. Pastas `Server.preparacao-…` podem conter dados e segredos. Mantenha-as protegidas para diagnóstico. Ao cancelar, o instalador tenta remover somente os arquivos originais do pacote. Ele preserva o pacote quando encontra uma instância ou uma preparação possivelmente ativa.
- Se os dados já estiverem prontos, **Tentar novamente** repete apenas a etapa dos serviços. O desinstalador já está registrado. Se o diálogo foi fechado, abra o Windows PowerShell elevado com a mesma conta da instalação, ajuste o caminho e execute o comando abaixo. Se apenas um serviço estiver registrado, ou se os caminhos divergirem, interrompa a recuperação e confira os registros. Preserve a instância.

```powershell
$package = 'C:\Program Files\TR Design\TR Control\Server'
$instance = "$env:ProgramData\TR Design\TR Control\Server"
& "$package\app\scripts\complete-server-install.ps1" -PackageRoot $package -InstanceRoot $instance
```

Confirme a saúde dos dois serviços e abra o endereço de login diretamente. Os atalhos são criados quando a etapa final termina pelo instalador.

## Rede local, contingência e reconexão

O modo padrão funciona no próprio computador. Para homologar a LAN, prepare uma instância isolada com um endereço IPv4 privado da máquina, nome resolvível pelos terminais e certificado TLS correspondente. O arquivo `lan.json` fica na raiz da instância. Use UTF-8 sem BOM e adapte os caminhos conforme o exemplo. O certificado e a chave privada devem estar em PEM.

```json
{
  "bindAddress": "192.168.1.20",
  "hostname": "servidor.local",
  "port": 3443,
  "upstreamPort": 3107,
  "certificateFile": "C:\\TRLab\\instancia\\cert.pem",
  "privateKeyFile": "C:\\TRLab\\instancia\\secrets\\key.pem",
  "registryFile": "C:\\TRLab\\instancia\\secrets\\devices.json",
  "logFile": "C:\\TRLab\\instancia\\logs\\gateway.log"
}
```

1. Para um ensaio manual do pacote, execute `setup-server-first-run.ps1 -PackageRoot $package -DataRoot C:\TRLab\instancia -ProvisionOnly`. A opção prepara o banco sem registrar serviços. Defina o arquivo acima antes de iniciar a instância. Use uma pasta nova para os dados e guarde certificados e segredos sob acesso restrito.
2. No Terminal, informe o endereço HTTPS e salve o nome da estação para obter o identificador. Use o UUID real da filial de teste. Cadastre o dispositivo no servidor antes de ativar a LAN.
3. Entregue a chave de pareamento ao responsável pela estação por canal reservado. Cole-a no Terminal, salve e teste a conexão. Guarde o arquivo da chave somente enquanto necessário. Verifique o nome da estação e a filial no diagnóstico.
4. Com serviços instalados, valide os caminhos, a leitura de certificados e do cadastro pela conta LocalService e a escrita somente nos logs previstos. Não execute o supervisor manual em paralelo aos serviços.

```powershell
$lab = 'C:\TRLab\instancia'
$registry = "$lab\secrets\devices.json"
$node = "$package\runtime\node.exe"
$tools = "$package\app\scripts"
$station = Read-Host 'UUID da estacao'
$branch = Read-Host 'UUID da filial'
& $node "$tools\lan-device.mjs" register $registry $station CAIXA-01 $branch "$lab\secrets\pareamento.json"
& "$tools\server-native.ps1" -InstanceRoot $lab -Action start -BuildDir '.next-package'
& $node "$tools\lan-device.mjs" list $registry
```

Para substituir a chave de uma estação, execute `& $node "$tools\lan-device.mjs" revoke $registry $station` e repita o cadastro com o mesmo UUID e **outro nome de arquivo** para a chave. Confirme que a antiga parou de funcionar. A gravação aguarda outros cadastros ou revogações por até dez segundos. Se houver uma interrupção e a pasta vazia `devices.json.lock` permanecer, verifique que nenhum comando de cadastro ou revogação está em execução antes de remover apenas essa pasta vazia. Preserve o cadastro e suas cópias.

Ensaios em laboratório com duas máquinas e dados sintéticos

| Situação | Evidência a registrar |
|---|---|
| Internet indisponível, LAN ativa | Login e venda local em dinheiro, saldo, estoque, comprovante, registro único e fechamento. Verificar separadamente serviços que dependam de conexão externa. |
| Perda da LAN ou do servidor | Suspender lançamentos sem confirmação. Anotar referência, hora e valor. Verificar retorno da conexão e consultar a operação antes de repetir qualquer pagamento ou venda. |
| Estação revogada | Usar `lan-device.mjs revoke` com o cadastro e o UUID da estação. Conferir que ela perde acesso à filial. |
| PDFs no Terminal | Abrir etiquetas, orçamento e pedido, confirmar conteúdo e impressão física. |
| Reinício | Conferir inicialização, login, dados persistidos e consistência de caixa e estoque. |

A reconexão do Terminal não garante vendas sem acesso ao servidor. Ao terminar o ensaio manual, execute `server-native.ps1` com os mesmos argumentos e `-Action stop`.

## Backup e restauração de teste

Defina responsável, frequência, prazo de retenção e tempo máximo de recuperação antes de iniciar a operação. Mantenha outra cópia protegida fora do servidor. Trate os arquivos como dados confidenciais. O dump inclui o banco. Para recuperar a instalação inteira também será preciso reprovisionar a aplicação, contas e configuração de rede.

O backup abaixo usa o mesmo snapshot PostgreSQL para calcular os indicadores e executar pg_dump. Conserve o par .dump e .json. O status inicial indica restauração pendente. Ao abrir o Server Manager ou atualizar o estado, o painel confere o tamanho e o SHA-256 do último arquivo e compara as métricas registradas na restauração. A leitura de um arquivo grande pode demorar. Se o painel indicar alteração, preserve o par para diagnóstico e verifique outra cópia em uma instância independente.

```powershell
$server = 'C:\Program Files\TR Design\TR Control\Server'
$instance = "$env:ProgramData\TR Design\TR Control\Server"
$tools = "$server\app\scripts"
& "$tools\backup-native.ps1" -InstanceRoot $instance -BackupDir 'D:\TRBackups'
```

No laboratório, use um cluster de teste separado, com porta diferente, previamente provisionado com os papéis do TR Control. O exemplo cria uma nova instância de homologação e deixa o banco de teste em execução. Use uma pasta inédita. Para uma instância já criada, pule a preparação e confirme que o PostgreSQL está ativo.

```powershell
$target = 'C:\TRLab\restauracao'
& "$tools\setup-native-homolog.ps1" -PgBin "$server\postgres\bin" -TestRoot $target -Port 55432
$archive = Read-Host 'Caminho completo do arquivo .dump'
& "$tools\verify-native-backup.ps1" -Archive $archive -TargetInstanceRoot $target
```

A verificação rejeita divergências de tamanho e SHA-256, a mesma porta ou cluster de origem e a falta das métricas do snapshot. Ela cria um banco com nome único, restaura, compara métricas e permissões e só então registra `restoreVerified` no manifesto. Para as novas cópias, o banco original pode estar desligado. Preserve cópias antigas sem métricas para recuperação manual assistida.

Registre o banco criado, a data, o tempo de recuperação e eventuais divergências. Em caso de falha, preserve a cópia e o banco de diagnóstico. Antes de qualquer troca de instância, confira o login e os fluxos comerciais no laboratório e obtenha aprovação do responsável. Pare apenas a instância temporária pelo pg_ctl daquela pasta depois do ensaio.

## Desinstalação e testes sem serviços

O desinstalador preserva os dados da instância e remove os arquivos do pacote cujo conteúdo ainda coincide com o manifesto. Arquivos alterados, extras e configurações geradas podem permanecer. Verifique backups antes da remoção. A atualização de uma instância existente exige um procedimento separado de migração.

Na raiz do repositório, execute `node --test scripts/test-backup-snapshot.mjs terminal/test/settings.test.cjs` e `powershell.exe -NoProfile -File scripts/test-server-windows.ps1` para verificar regras com objetos simulados e arquivos sintéticos. Esses testes deixam evidências em .local-demo. A instalação, operação na LAN física, restauração nativa e impressão exigem ensaios próprios.
