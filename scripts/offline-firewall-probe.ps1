param(
  [Parameter(Mandatory = $true)][ValidateSet('Run','Cleanup')][string]$Action,
  [Parameter(Mandatory = $true)][string]$PackageRoot,
  [Parameter(Mandatory = $true)][string]$InstanceRoot,
  [Parameter(Mandatory = $true)][string]$EvidenceDir,
  [int]$HttpPort = 3111,
  [int]$MaximumMinutes = 20
)

$ErrorActionPreference = 'Stop'
$principal = [Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Abra o Windows PowerShell como administrador. A sessão atual não possui token elevado.'
}
$evidence = [System.IO.Path]::GetFullPath($EvidenceDir)
if (([System.IO.Path]::GetPathRoot($EvidenceDir)).Length -lt 3) { throw 'EvidenceDir deve ser absoluto.' }
$stateFile = Join-Path $evidence 'firewall-rules.json'
$scopeFile = Join-Path $evidence 'server-processes-blocked.json'
$probeFile = Join-Path $evidence 'blocked-probe.json'
$releaseFile = Join-Path $evidence 'release.txt'

function Save-Json([string]$path, $value) {
  $value | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $path -Encoding UTF8
}
function Remove-RecordedRules {
  if (-not (Test-Path -LiteralPath $stateFile)) {
    Write-Output 'Nenhuma regra deste ensaio registrada.'
    return
  }
  $state = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
  foreach ($name in @($state.ruleNames)) {
    $rule = Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue
    if ($rule) { Remove-NetFirewallRule -Name $name -ErrorAction Stop }
  }
  $remaining = @($state.ruleNames | Where-Object {
    Get-NetFirewallRule -Name $_ -ErrorAction SilentlyContinue
  })
  if ($remaining.Count) { throw "Regras não removidas: $($remaining -join ', ')" }
  Save-Json (Join-Path $evidence 'firewall-cleanup.json') @{
    removedUtc = (Get-Date).ToUniversalTime().ToString('o')
    ruleNames = @($state.ruleNames)
    verifiedAbsent = $true
  }
  Write-Output 'Todas as regras temporárias deste ensaio foram removidas.'
}

if ($Action -eq 'Cleanup') { Remove-RecordedRules; return }
$package = (Resolve-Path -LiteralPath $PackageRoot).Path
$instance = (Resolve-Path -LiteralPath $InstanceRoot).Path
$node = Join-Path $package 'runtime\node.exe'
$pg = Join-Path $package 'postgres\bin\postgres.exe'
$probe = Join-Path $PSScriptRoot 'network-probe.mjs'
$config = Get-Content -LiteralPath (Join-Path $instance 'instance.json') -Raw | ConvertFrom-Json
$configuredPgBin = (Resolve-Path -LiteralPath $config.PgBin).Path.TrimEnd('\')
$packagePgBin = (Resolve-Path -LiteralPath (Split-Path $pg -Parent)).Path.TrimEnd('\')
if (-not $configuredPgBin.Equals($packagePgBin, [StringComparison]::OrdinalIgnoreCase)) {
  throw 'A instância usa outro PostgreSQL. A regra do pacote não bloquearia o processo ativo.'
}
foreach ($required in @($node,$pg,$probe)) {
  if (-not (Test-Path -LiteralPath $required)) { throw "Componente ausente: $required" }
}
if (Test-Path -LiteralPath $evidence) { throw 'Escolha EvidenceDir novo para cada ensaio.' }
if ($MaximumMinutes -lt 2 -or $MaximumMinutes -gt 60) { throw 'MaximumMinutes deve ser de 2 a 60.' }
$ports = @(@{ port=$HttpPort; expected=$node; label='Node' },
  @{ port=[int]$config.Port; expected=$pg; label='PostgreSQL' })
foreach ($item in $ports) {
  $owners = @(Get-NetTCPConnection -LocalPort $item.port -State Listen -ErrorAction Stop |
    Select-Object -ExpandProperty OwningProcess -Unique)
  if ($owners.Count -ne 1) { throw "Porta $($item.port) não tem um único processo de escuta." }
  $running = Get-CimInstance Win32_Process -Filter "ProcessId=$($owners[0])" -ErrorAction Stop
  if (-not $running -or -not ([string]$running.ExecutablePath).Equals($item.expected, [StringComparison]::OrdinalIgnoreCase)) {
    throw "$($item.label) da porta $($item.port) não usa o executável esperado do pacote."
  }
}
New-Item -ItemType Directory -Path $evidence | Out-Null
$createdNames = @()
try {
  $baseline = & $node $probe $HttpPort $config.Port | ConvertFrom-Json
  Save-Json (Join-Path $evidence 'baseline.json') $baseline
  if ($baseline.external -ne 'connected' -or $baseline.http -ne 'connected' -or
      $baseline.postgres -ne 'connected') {
    throw 'Pré-teste inconclusivo: é necessário comprovar internet e loopback antes do bloqueio.'
  }

  foreach ($entry in @(@{ suffix='Node'; program=$node },@{ suffix='Postgres'; program=$pg })) {
    $name = "TRControl-Alpha-Offline-$($entry.suffix)-$([guid]::NewGuid().ToString('N'))"
    $createdNames += $name
    New-NetFirewallRule -Name $name -DisplayName $name -Direction Outbound `
      -Action Block -Program $entry.program -RemoteAddress Internet -Profile Any `
      -Enabled True -PolicyStore PersistentStore | Out-Null
  }
  Save-Json $stateFile @{
    createdUtc = (Get-Date).ToUniversalTime().ToString('o')
    packageRoot = $package
    nodeExe = $node
    postgresExe = $pg
    remoteAddress = 'Internet'
    direction = 'Outbound'
    ruleNames = $createdNames
  }
  $observed = foreach ($name in $createdNames) {
    $rule = Get-NetFirewallRule -Name $name -ErrorAction Stop
    [pscustomobject]@{
      name = $name
      enabled = $rule.Enabled.ToString()
      action = $rule.Action.ToString()
      direction = $rule.Direction.ToString()
      program = (Get-NetFirewallApplicationFilter -AssociatedNetFirewallRule $rule).Program
      remoteAddress = @((Get-NetFirewallAddressFilter -AssociatedNetFirewallRule $rule).RemoteAddress)
    }
  }
  Save-Json (Join-Path $evidence 'firewall-rules-observed.json') @($observed)
  try {
    $profiles = Get-NetFirewallProfile -PolicyStore ActiveStore -ErrorAction Stop |
      Select-Object Name, Enabled, DefaultOutboundAction, AllowLocalFirewallRules
    Save-Json (Join-Path $evidence 'firewall-profiles.json') @($profiles)
  } catch {
    Save-Json (Join-Path $evidence 'firewall-profiles.json') @{ error = $_.Exception.Message }
  }
  $blocked = & $node $probe $HttpPort $config.Port | ConvertFrom-Json
  Save-Json $probeFile $blocked
  if ($blocked.external -eq 'connected' -or $blocked.externalHttp -eq 'connected' -or
      ($baseline.externalIpv6 -eq 'connected' -and $blocked.externalIpv6 -eq 'connected') -or
      $blocked.http -ne 'connected' -or
      $blocked.postgres -ne 'connected') {
    if ($blocked.external -eq 'connected' -or $blocked.externalHttp -eq 'connected') {
      $diagnosticName = "TRControl-Alpha-Offline-Diagnostic-$([guid]::NewGuid().ToString('N'))"
      $createdNames += $diagnosticName
      New-NetFirewallRule -Name $diagnosticName -DisplayName $diagnosticName -Direction Outbound `
        -Action Block -Program $node -RemoteAddress '1.1.1.1' -Profile Any `
        -Enabled True -PolicyStore PersistentStore | Out-Null
      Save-Json $stateFile @{
        createdUtc = (Get-Date).ToUniversalTime().ToString('o')
        packageRoot = $package
        ruleNames = $createdNames
      }
      $diagnostic = & $node $probe $HttpPort $config.Port | ConvertFrom-Json
      Save-Json (Join-Path $evidence 'explicit-address-probe.json') $diagnostic
    }
    throw "Bloqueio não comprovado: HTTPS=$($blocked.external), HTTP externo=$($blocked.externalHttp), IPv6=$($blocked.externalIpv6), HTTP local=$($blocked.http), PostgreSQL=$($blocked.postgres)."
  }
  Save-Json $scopeFile @{
    scope = 'Node/PostgreSQL do pacote; não inclui Terminal, navegador, DNS, proxy ou fluxo comercial'
    checkedUtc = (Get-Date).ToUniversalTime().ToString('o')
    probe = $blocked
    gate08Approved = $false
  }
  Write-Output "Bloqueio dos processos Server verificado. Gate offline integral continua pendente: $evidence"
  Write-Output "Execute o fluxo na janela isolada. Para encerrar antes de $MaximumMinutes minutos, crie release.txt nessa pasta."
  $deadline = (Get-Date).AddMinutes($MaximumMinutes)
  while ((Get-Date) -lt $deadline -and -not (Test-Path -LiteralPath $releaseFile)) {
    Start-Sleep -Seconds 2
  }
} finally {
  if (-not (Test-Path -LiteralPath $stateFile) -and $createdNames.Count) {
    Save-Json $stateFile @{ ruleNames = $createdNames; createdUtc = (Get-Date).ToUniversalTime().ToString('o') }
  }
  Remove-RecordedRules
}
