param([ValidateSet('VerifyPackage','Validate')][string]$Action='Validate')

$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.Encoding]::UTF8
[Console]::OutputEncoding=[Text.Encoding]::UTF8
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\assets\fiscal-schemas\010i-v1.02')).Path
$zipPath=Join-Path $root 'PL_010i_v1.02.zip'
$extracted=Join-Path $root 'extracted'
$expected='47816C411EFAC8B585E98D2F7526E9CCF30C96AA4824599F3684270ADAF5F25B'
function File-Hash([string]$file){
  $stream=[IO.File]::OpenRead($file)
  try{$sha=[Security.Cryptography.SHA256]::Create();try{return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','')}finally{$sha.Dispose()}}
  finally{$stream.Dispose()}
}
if((File-Hash $zipPath) -ne $expected){throw 'Official XSD archive hash differs from pinned package.'}
$archive=[IO.Compression.ZipFile]::OpenRead($zipPath)
try{
  $count=0
  foreach($entry in $archive.Entries){
    if($entry.FullName.EndsWith('/')){continue}
    if(-not $entry.FullName.StartsWith('PL_010i_v1.02/') -or $entry.FullName -match '(^/|^\\|\.\.|:)'){throw 'Unsafe XSD archive entry.'}
    $file=Join-Path $extracted ($entry.FullName.Replace('/','\'))
    if(-not [IO.File]::Exists($file)){throw "XSD file missing: $($entry.FullName)"}
    $inputStream=$entry.Open()
    try{
      $sha=[Security.Cryptography.SHA256]::Create()
      try{$zipHash=[BitConverter]::ToString($sha.ComputeHash($inputStream)).Replace('-','')}finally{$sha.Dispose()}
    }finally{$inputStream.Dispose()}
    if((File-Hash $file) -ne $zipHash){throw "XSD file changed: $($entry.FullName)"}
    $schemaText=[IO.File]::ReadAllText($file)
    foreach($match in [regex]::Matches($schemaText,'schemaLocation="([^"]+)"')){
      if($match.Groups[1].Value -match '(^/|^\\|\.\.|:)' ){throw 'XSD refers outside pinned package.'}
    }
    $count++
  }
}finally{$archive.Dispose()}
if($Action -eq 'VerifyPackage'){
  [Console]::Out.Write((@{valid=$true;package='PL_010i_v1.02';schema_files=$count;sha256=$expected}|ConvertTo-Json -Compress))
  return
}

try{
  $requestText=[Console]::In.ReadToEnd()
  if([Text.Encoding]::UTF8.GetByteCount($requestText) -gt 2097152){throw 'Validation request exceeds 2 MB.'}
  $request=$requestText|ConvertFrom-Json
  $xml=[string]$request.xml
  if([string]::IsNullOrWhiteSpace($xml) -or [Text.Encoding]::UTF8.GetByteCount($xml) -gt 1048576){throw 'XML must be between 1 byte and 1 MB.'}
  $kind=[string]$request.kind
  $expectedModel=[string]$request.expected_model
  if($kind -eq 'NFe'){
    if($expectedModel -notin @('55','65')){throw 'Expected NF-e model must be 55 or 65.'}
    $schema=Join-Path $extracted 'PL_010i_v1.02\NFe\nfe_v4.00.xsd'
    $rootName='NFe'
  }elseif($kind -eq 'EventDetail'){
    $eventCode=[string]$request.event_code
    if($eventCode -notmatch '^[0-9]{6}$'){throw 'Invalid event code.'}
    $schema=Join-Path $extracted "PL_010i_v1.02\Evento\e$eventCode`_v1.00.xsd"
    if(-not [IO.File]::Exists($schema)){throw 'Event schema is not in pinned package.'}
    $rootName='detEvento'
  }else{throw 'Unsupported schema kind.'}
  $schemas=[Xml.Schema.XmlSchemaSet]::new()
  $schemas.XmlResolver=[Xml.XmlUrlResolver]::new()
  $null=$schemas.Add('http://www.portalfiscal.inf.br/nfe',$schema)
  $schemas.Compile()
  $settings=[Xml.XmlReaderSettings]::new()
  $settings.DtdProcessing=[Xml.DtdProcessing]::Prohibit
  $settings.XmlResolver=$null
  $settings.MaxCharactersInDocument=1048576
  $settings.MaxCharactersFromEntities=0
  $settings.ValidationType=[Xml.ValidationType]::Schema
  $settings.Schemas=$schemas
  $settings.ValidationFlags=[Xml.Schema.XmlSchemaValidationFlags]::ReportValidationWarnings
  $issues=[Collections.Generic.List[string]]::new()
  $settings.add_ValidationEventHandler({param($sender,$args) $issues.Add([string]$args.Message)})
  $reader=[Xml.XmlReader]::Create([IO.StringReader]::new($xml),$settings)
  try{
    $reader.MoveToContent()|Out-Null
    if($reader.LocalName -ne $rootName -or $reader.NamespaceURI -ne 'http://www.portalfiscal.inf.br/nfe'){
      throw 'XML root does not match selected official schema.'
    }
    $foundModel=''
    while($reader.Read()){
      if($kind -eq 'NFe' -and $reader.NodeType -eq [Xml.XmlNodeType]::Element -and
        $reader.LocalName -eq 'mod' -and $reader.NamespaceURI -eq 'http://www.portalfiscal.inf.br/nfe'){
        $foundModel=$reader.ReadElementContentAsString()
      }
    }
    if($kind -eq 'NFe' -and $foundModel -ne $expectedModel){$issues.Add("Modelo XML $foundModel diverge do esperado $expectedModel.")}
  }finally{$reader.Dispose()}
  [Console]::Out.Write((@{valid=($issues.Count -eq 0);kind=$kind;package='PL_010i_v1.02';issues=@($issues)}|ConvertTo-Json -Compress -Depth 4))
}catch{
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}
