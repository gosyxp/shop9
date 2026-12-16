$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.Encoding]::UTF8
[Console]::OutputEncoding=[Text.Encoding]::UTF8
function ChildText($node,[string]$name){
 $child=@($node.ChildNodes | Where-Object { $_.LocalName -eq $name -and $_.NamespaceURI -eq $node.NamespaceURI })
 if($child.Count -ne 1){throw "Missing or repeated DF-e field: $name"}
 return [string]$child[0].InnerText
}
function OptionalChildText($node,[string]$name){
 $children=@($node.ChildNodes | Where-Object { $_.LocalName -eq $name -and $_.NamespaceURI -eq $node.NamespaceURI })
 if($children.Count -gt 1){throw "Repeated DF-e document field: $name"}
 if($children.Count -eq 0){return $null}
 return [string]$children[0].InnerText
}
try {
 $inputXml=[Console]::In.ReadToEnd()
 if($inputXml.Length -gt 2000000){throw 'DF-e response exceeds 2 MB.'}
 $settings=[Xml.XmlReaderSettings]::new()
 $settings.DtdProcessing=[Xml.DtdProcessing]::Prohibit
 $settings.XmlResolver=$null
 $settings.MaxCharactersInDocument=2000000
 $settings.MaxCharactersFromEntities=0
 $doc=[Xml.XmlDocument]::new();$doc.XmlResolver=$null
 $reader=[Xml.XmlReader]::Create([IO.StringReader]::new($inputXml),$settings)
 try{$doc.Load($reader)}finally{$reader.Dispose()}
 $resultNode=$doc.SelectSingleNode('//*[local-name()="retDistDFeInt"]')
 if($null -eq $resultNode -or $resultNode.NamespaceURI -ne 'http://www.portalfiscal.inf.br/nfe'){
  throw 'Official DF-e result element unavailable.'
 }
 $status=ChildText $resultNode 'cStat'
 if($status -notmatch '^\d{3}$'){throw 'Invalid DF-e status.'}
 $reason=ChildText $resultNode 'xMotivo'
 $ult=ChildText $resultNode 'ultNSU'
 $max=ChildText $resultNode 'maxNSU'
 if($ult -notmatch '^\d{15}$' -or $max -notmatch '^\d{15}$' -or [decimal]$ult -gt [decimal]$max){throw 'Invalid DF-e checkpoint.'}
 $docs=@();$seen=@{}
 $zipNodes=@($resultNode.SelectNodes('./*[local-name()="loteDistDFeInt"]/*[local-name()="docZip"]') |
  Where-Object { $_.NamespaceURI -eq 'http://www.portalfiscal.inf.br/nfe' -and
    $_.ParentNode.NamespaceURI -eq 'http://www.portalfiscal.inf.br/nfe' })
 if($zipNodes.Count -gt 50){throw 'Too many DF-e documents in one response.'}
 if($status -ne '138' -and $zipNodes.Count -gt 0){throw 'DF-e documents attached to non-document status.'}
 $total=0
 foreach($zipNode in $zipNodes){
  $nsu=[string]$zipNode.GetAttribute('NSU')
  $schema=[string]$zipNode.GetAttribute('schema')
  if($nsu -notmatch '^\d{15}$' -or $seen.ContainsKey($nsu) -or [decimal]$nsu -gt [decimal]$ult){throw 'Invalid or duplicate document NSU.'}
  if($schema -notmatch '^[A-Za-z0-9_.-]{1,100}$'){throw 'Invalid document schema name.'}
  $seen[$nsu]=$true
  $compressed=[Convert]::FromBase64String($zipNode.InnerText.Trim())
  if($compressed.Length -gt 131072){throw 'DF-e document exceeds compressed size limit.'}
  $source=[IO.MemoryStream]::new($compressed,$false)
  $gzip=[IO.Compression.GZipStream]::new($source,[IO.Compression.CompressionMode]::Decompress)
  $target=[IO.MemoryStream]::new()
  try{
   $buffer=New-Object byte[] 8192
   while(($read=$gzip.Read($buffer,0,$buffer.Length)) -gt 0){
    $total+=$read
    if($target.Length+$read -gt 2097152 -or $total -gt 5242880){throw 'DF-e decompressed payload exceeds limit.'}
    $target.Write($buffer,0,$read)
   }
   $payload=[Text.UTF8Encoding]::new($false,$true).GetString($target.ToArray())
  }finally{$gzip.Dispose();$source.Dispose();$target.Dispose()}
  $payloadSettings=[Xml.XmlReaderSettings]::new();$payloadSettings.DtdProcessing=[Xml.DtdProcessing]::Prohibit
  $payloadSettings.XmlResolver=$null;$payloadSettings.MaxCharactersInDocument=2097152
  $payloadDoc=[Xml.XmlDocument]::new();$payloadDoc.XmlResolver=$null
  $payloadReader=[Xml.XmlReader]::Create([IO.StringReader]::new($payload),$payloadSettings)
  try{$payloadDoc.Load($payloadReader)}finally{$payloadReader.Dispose()}
  $root=$payloadDoc.DocumentElement.LocalName
  $metadata=@{supplier_cnpj=$null;supplier_name=$null;access_key=$null;issued_at=$null;
    total_cents=$null;number=$null;series=$null;availability='pending';import_state='not_imported'}
  if($root -eq 'resNFe'){
   $summary=$payloadDoc.DocumentElement
   if($summary.NamespaceURI -ne 'http://www.portalfiscal.inf.br/nfe'){throw 'Invalid DF-e summary namespace.'}
   $access=OptionalChildText $summary 'chNFe'
   $cnpj=OptionalChildText $summary 'CNPJ'
   $name=OptionalChildText $summary 'xNome'
   $issued=OptionalChildText $summary 'dhEmi'
   $totalValue=OptionalChildText $summary 'vNF'
   if($access -notmatch '^[0-9]{44}$' -or $cnpj -notmatch '^[0-9]{14}$' -or
      [string]::IsNullOrWhiteSpace($name) -or $name.Length -gt 160 -or
      $issued -notmatch '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|[+-]\d{2}:\d{2})$' -or
      $totalValue -notmatch '^\d{1,11}\.\d{2}$'){
     throw 'Invalid DF-e summary metadata.'
   }
   $parsedDate=[datetimeoffset]::MinValue
   if(-not [datetimeoffset]::TryParse($issued,[Globalization.CultureInfo]::InvariantCulture,
      [Globalization.DateTimeStyles]::None,[ref]$parsedDate)){throw 'Invalid DF-e issue date.'}
   $money=[decimal]::Parse($totalValue,[Globalization.CultureInfo]::InvariantCulture)
   $metadata=@{supplier_cnpj=$cnpj;supplier_name=$name;access_key=$access;
      issued_at=$parsedDate.ToString('o');total_cents=[long]($money*100);
      series=[int]::Parse($access.Substring(22,3));number=[int]::Parse($access.Substring(25,9));
      availability='summary_only';import_state='not_imported'}
  }
  $docs+=@{nsu=$nsu;schema=$schema;root=$root;xml=$payload;metadata=$metadata}
 }
 $nextSeconds=if($status -in @('137','656')){3600}else{0}
 [Console]::Out.Write((@{status=$status;reason=$reason;ult_nsu=$ult;max_nsu=$max;
  documents=$docs;next_poll_seconds=$nextSeconds;source='controlled_response'}|ConvertTo-Json -Compress -Depth 5))
}catch{[Console]::Error.WriteLine($_.Exception.Message);exit 1}
