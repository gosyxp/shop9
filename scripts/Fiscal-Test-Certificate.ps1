param([ValidateSet('CreateTest','ImportTest','SignTest','SignNFeXmlTest','RemoveTest')][string]$Action)

$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.Encoding]::UTF8
[Console]::OutputEncoding=[Text.Encoding]::UTF8
Add-Type -AssemblyName System.Security

function Check-Id([string]$value){
  $parsed=[guid]::Empty
  if(-not [guid]::TryParse($value,[ref]$parsed) -or $parsed -eq [guid]::Empty){throw 'Invalid scoped identifier.'}
  return $parsed.ToString('D')
}
function Storage-Path($requestData){
  $company=Check-Id ([string]$requestData.company_id)
  $branch=Check-Id ([string]$requestData.branch_id)
  $storage=Check-Id ([string]$requestData.storage_id)
  $root=Join-Path $env:LOCALAPPDATA 'TR Control\Fiscal-Test-Certificates'
  return (Join-Path (Join-Path (Join-Path $root $company) $branch) ($storage+'.dpapi'))
}
function Entropy($requestData){
  return [Text.Encoding]::UTF8.GetBytes('TR Control Fiscal Test v1|'+(Check-Id ([string]$requestData.company_id))+'|'+(Check-Id ([string]$requestData.branch_id)))
}
function Certificate-From-Bytes([byte[]]$pfx,[string]$password){
  try{
    $flags=[Security.Cryptography.X509Certificates.X509KeyStorageFlags]::EphemeralKeySet
    return [Security.Cryptography.X509Certificates.X509Certificate2]::new($pfx,$password,$flags)
  }catch{throw 'PFX invalid or password incorrect.'}
}
function Assert-Test-Certificate($cert){
  if(-not $cert.HasPrivateKey){throw 'Certificate has no private key.'}
  if($cert.NotBefore -gt (Get-Date) -or $cert.NotAfter -le (Get-Date)){throw 'Certificate is outside its validity interval.'}
  if(-not $cert.Subject.Contains('TR CONTROL TEST ONLY') -or $cert.Subject -ne $cert.Issuer){throw 'Only self-issued TR CONTROL TEST ONLY certificates are accepted in this module.'}
  foreach($extension in $cert.Extensions){
    if($extension -is [Security.Cryptography.X509Certificates.X509KeyUsageExtension]){
      if(($extension.KeyUsages -band [Security.Cryptography.X509Certificates.X509KeyUsageFlags]::DigitalSignature) -eq 0){throw 'Certificate does not permit digital signatures.'}
    }
  }
}
function Protect-Pfx($requestData,[byte[]]$pfx,[string]$password){
  $cert=Certificate-From-Bytes $pfx $password
  try{
    Assert-Test-Certificate $cert
    $path=Storage-Path $requestData
    $dir=Split-Path $path -Parent
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
    $payload=@{pfx=[Convert]::ToBase64String($pfx);password=$password}|ConvertTo-Json -Compress
    $clear=[Text.Encoding]::UTF8.GetBytes($payload)
    try{$protected=[Security.Cryptography.ProtectedData]::Protect($clear,(Entropy $requestData),[Security.Cryptography.DataProtectionScope]::CurrentUser)}
    finally{[Array]::Clear($clear,0,$clear.Length)}
    $stream=[IO.FileStream]::new($path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    try{$stream.Write($protected,0,$protected.Length);$stream.Flush($true)}finally{$stream.Dispose()}
    return @{thumbprint=$cert.Thumbprint;subject=$cert.Subject;issuer=$cert.Issuer;
      not_before=$cert.NotBefore.ToUniversalTime().ToString('o');not_after=$cert.NotAfter.ToUniversalTime().ToString('o');
      storage_id=(Check-Id ([string]$requestData.storage_id));test_only=$true}
  }finally{$cert.Dispose()}
}
function Load-Test-Certificate($requestData){
  $path=Storage-Path $requestData
  if(-not [IO.File]::Exists($path)){throw 'Protected test certificate unavailable.'}
  $protected=[IO.File]::ReadAllBytes($path)
  $clear=[Security.Cryptography.ProtectedData]::Unprotect($protected,(Entropy $requestData),[Security.Cryptography.DataProtectionScope]::CurrentUser)
  try{$payload=([Text.Encoding]::UTF8.GetString($clear)|ConvertFrom-Json)}finally{[Array]::Clear($clear,0,$clear.Length)}
  $cert=Certificate-From-Bytes ([Convert]::FromBase64String([string]$payload.pfx)) ([string]$payload.password)
  Assert-Test-Certificate $cert
  return $cert
}
try{
  $requestDataText=[Console]::In.ReadToEnd()
  if($requestDataText.Length -gt 1400000){throw 'Request too large.'}
  $requestData=$requestDataText|ConvertFrom-Json
  $null=Storage-Path $requestData
  if($Action -eq 'CreateTest'){
    $rsa=[Security.Cryptography.RSA]::Create(2048)
    try{
      $request=[Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=TR CONTROL TEST ONLY, O=TR DESIGN DEMO',$rsa,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
      $usage=[Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new([Security.Cryptography.X509Certificates.X509KeyUsageFlags]::DigitalSignature,$true)
      $request.CertificateExtensions.Add($usage)
      $cert=$request.CreateSelfSigned([DateTimeOffset]::Now.AddMinutes(-5),[DateTimeOffset]::Now.AddDays(30))
      try{
        $password=[guid]::NewGuid().ToString('N')+[guid]::NewGuid().ToString('N')
        $pfx=$cert.Export([Security.Cryptography.X509Certificates.X509ContentType]::Pkcs12,$password)
        $result=Protect-Pfx $requestData $pfx $password
      }finally{$cert.Dispose()}
    }finally{$rsa.Dispose()}
  }elseif($Action -eq 'ImportTest'){
    if(([string]$requestData.password).Length -gt 256){throw 'Password too long.'}
    $pfx=[Convert]::FromBase64String([string]$requestData.pfx)
    if($pfx.Length -lt 100 -or $pfx.Length -gt 1048576){throw 'PFX size invalid.'}
    $result=Protect-Pfx $requestData $pfx ([string]$requestData.password)
  }elseif($Action -eq 'SignTest'){
    $cert=Load-Test-Certificate $requestData
    try{
      $doc=[Xml.XmlDocument]::new();$doc.PreserveWhitespace=$true;$doc.XmlResolver=$null
      $doc.LoadXml('<TRControlTestDocument><Value>LOCAL TEST ONLY</Value></TRControlTestDocument>')
      $signed=[Security.Cryptography.Xml.SignedXml]::new($doc)
      $signed.SigningKey=[Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPrivateKey($cert)
      $signed.SignedInfo.SignatureMethod=[Security.Cryptography.Xml.SignedXml]::XmlDsigRSASHA256Url
      $reference=[Security.Cryptography.Xml.Reference]::new();$reference.Uri=''
      $reference.DigestMethod=[Security.Cryptography.Xml.SignedXml]::XmlDsigSHA256Url
      $reference.AddTransform([Security.Cryptography.Xml.XmlDsigEnvelopedSignatureTransform]::new())
      $reference.AddTransform([Security.Cryptography.Xml.XmlDsigC14NTransform]::new())
      $signed.AddReference($reference)
      $signed.ComputeSignature()
      $signature=$signed.GetXml();$signatureNode=$doc.DocumentElement.AppendChild($doc.ImportNode($signature,$true))
      $check=[Security.Cryptography.Xml.SignedXml]::new($doc);$check.LoadXml($signatureNode)
      $valid=$check.CheckSignature($cert,$true)
      $doc.DocumentElement.SelectSingleNode('Value').InnerText='ALTERED'
      $tampered=[Security.Cryptography.Xml.SignedXml]::new($doc);$tampered.LoadXml($signatureNode)
      $changedValid=$tampered.CheckSignature($cert,$true)
      $result=@{signature_valid=[bool]$valid;tampering_rejected=(-not [bool]$changedValid);algorithm='RSA-SHA256 local test';test_only=$true;thumbprint=$cert.Thumbprint}
    }finally{$cert.Dispose()}
  }elseif($Action -eq 'SignNFeXmlTest'){
    $cert=Load-Test-Certificate $requestData
    try{
      $xml=[string]$requestData.xml
      if([string]::IsNullOrWhiteSpace($xml) -or [Text.Encoding]::UTF8.GetByteCount($xml) -gt 1048576){throw 'XML size invalid.'}
      $settings=[Xml.XmlReaderSettings]::new();$settings.DtdProcessing=[Xml.DtdProcessing]::Prohibit
      $settings.XmlResolver=$null;$settings.MaxCharactersInDocument=1048576;$settings.MaxCharactersFromEntities=0
      $doc=[Xml.XmlDocument]::new();$doc.PreserveWhitespace=$true;$doc.XmlResolver=$null
      $reader=[Xml.XmlReader]::Create([IO.StringReader]::new($xml),$settings)
      try{$doc.Load($reader)}finally{$reader.Dispose()}
      if($doc.DocumentElement.LocalName -ne 'NFe' -or $doc.DocumentElement.NamespaceURI -ne 'http://www.portalfiscal.inf.br/nfe'){
        throw 'Expected NFe root.'
      }
      $infoNodes=@($doc.DocumentElement.SelectNodes('./*[local-name()="infNFe"]'))
      if($infoNodes.Count -ne 1){throw 'Expected exactly one infNFe.'}
      $info=$infoNodes[0];$infoId=[string]$info.GetAttribute('Id')
      if($infoId -notmatch '^NFe[0-9]{44}$'){throw 'Invalid infNFe Id.'}
      if(@($doc.SelectNodes('//*[@Id]')).Count -ne 1){throw 'Duplicate XML Id.'}
      if(@($doc.DocumentElement.SelectNodes('./*[local-name()="Signature"]')).Count -gt 0){throw 'XML already signed.'}
      $signed=[Security.Cryptography.Xml.SignedXml]::new($doc)
      $key=[Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPrivateKey($cert)
      try{
        $signed.SigningKey=$key
        $signed.SignedInfo.CanonicalizationMethod=[Security.Cryptography.Xml.SignedXml]::XmlDsigC14NTransformUrl
        $signed.SignedInfo.SignatureMethod=[Security.Cryptography.Xml.SignedXml]::XmlDsigRSASHA1Url
        $reference=[Security.Cryptography.Xml.Reference]::new();$reference.Uri='#'+$infoId
        $reference.DigestMethod=[Security.Cryptography.Xml.SignedXml]::XmlDsigSHA1Url
        $reference.AddTransform([Security.Cryptography.Xml.XmlDsigEnvelopedSignatureTransform]::new())
        $reference.AddTransform([Security.Cryptography.Xml.XmlDsigC14NTransform]::new())
        $signed.AddReference($reference)
        $keyInfo=[Security.Cryptography.Xml.KeyInfo]::new()
        $keyInfo.AddClause([Security.Cryptography.Xml.KeyInfoX509Data]::new($cert))
        $signed.KeyInfo=$keyInfo
        $signed.ComputeSignature()
      }finally{$key.Dispose()}
      $signatureNode=$doc.DocumentElement.AppendChild($doc.ImportNode($signed.GetXml(),$true))
      $check=[Security.Cryptography.Xml.SignedXml]::new($doc);$check.LoadXml($signatureNode)
      $valid=$check.CheckSignature($cert,$true)
      if(-not $valid){throw 'Local XML signature verification failed.'}
      $signedXml=$doc.OuterXml
      $sha=[Security.Cryptography.SHA256]::Create()
      try{$digest=([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($signedXml)))).Replace('-','')}
      finally{$sha.Dispose()}
      $info.SelectSingleNode('./*[local-name()="ide"]/*[local-name()="mod"]').InnerText='65'
      $tampered=[Security.Cryptography.Xml.SignedXml]::new($doc);$tampered.LoadXml($signatureNode)
      $changedValid=$tampered.CheckSignature($cert,$true)
      $result=@{signature_valid=[bool]$valid;tampering_rejected=(-not [bool]$changedValid);
        algorithm='RSA-SHA1 XMLDSig fiscal test';test_only=$true;thumbprint=$cert.Thumbprint;
        xml_sha256=$digest;signed_xml=$signedXml}
    }finally{$cert.Dispose()}
  }elseif($Action -eq 'RemoveTest'){
    $path=Storage-Path $requestData
    if([IO.File]::Exists($path)){[IO.File]::Delete($path)}
    $result=@{removed=$true;test_only=$true}
  }
  [Console]::Out.Write(($result|ConvertTo-Json -Compress -Depth 4))
}catch{
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}
