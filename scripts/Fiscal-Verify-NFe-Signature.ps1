$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.Encoding]::UTF8
[Console]::OutputEncoding=[Text.Encoding]::UTF8
Add-Type -AssemblyName System.Security
try{
 $xml=[Console]::In.ReadToEnd()
 if([string]::IsNullOrWhiteSpace($xml) -or [Text.Encoding]::UTF8.GetByteCount($xml) -gt 1048576){throw 'XML size invalid.'}
 $settings=[Xml.XmlReaderSettings]::new();$settings.DtdProcessing=[Xml.DtdProcessing]::Prohibit
 $settings.XmlResolver=$null;$settings.MaxCharactersInDocument=1048576;$settings.MaxCharactersFromEntities=0
 $doc=[Xml.XmlDocument]::new();$doc.PreserveWhitespace=$true;$doc.XmlResolver=$null
 $reader=[Xml.XmlReader]::Create([IO.StringReader]::new($xml),$settings)
 try{$doc.Load($reader)}finally{$reader.Dispose()}
 if($doc.DocumentElement.LocalName -ne 'NFe' -or $doc.DocumentElement.NamespaceURI -ne 'http://www.portalfiscal.inf.br/nfe'){
  throw 'Expected NFe root.'
 }
 $infos=@($doc.DocumentElement.SelectNodes('./*[local-name()="infNFe"]'))
 $signatures=@($doc.DocumentElement.SelectNodes('./*[local-name()="Signature" and namespace-uri()="http://www.w3.org/2000/09/xmldsig#"]'))
 if($infos.Count -ne 1 -or $signatures.Count -ne 1 -or @($doc.SelectNodes('//*[@Id]')).Count -ne 1){throw 'Ambiguous signed NFe structure.'}
 $infoId=[string]$infos[0].GetAttribute('Id')
 if($infoId -notmatch '^NFe[0-9]{44}$'){throw 'Invalid infNFe Id.'}
 $signature=$signatures[0]
 $signed=[Security.Cryptography.Xml.SignedXml]::new($doc);$signed.LoadXml($signature)
 if($signed.SignedInfo.SignatureMethod -ne [Security.Cryptography.Xml.SignedXml]::XmlDsigRSASHA1Url -or
  $signed.SignedInfo.CanonicalizationMethod -ne [Security.Cryptography.Xml.SignedXml]::XmlDsigC14NTransformUrl -or
  $signed.SignedInfo.References.Count -ne 1){throw 'Unexpected XMLDSig profile.'}
 $reference=$signed.SignedInfo.References[0]
 if($reference.Uri -ne '#'+$infoId -or $reference.DigestMethod -ne [Security.Cryptography.Xml.SignedXml]::XmlDsigSHA1Url -or
  $reference.TransformChain.Count -ne 2){throw 'Unexpected XMLDSig reference.'}
 $certificateNode=$signature.SelectSingleNode('.//*[local-name()="X509Certificate" and namespace-uri()="http://www.w3.org/2000/09/xmldsig#"]')
 if($null -eq $certificateNode){throw 'Signer certificate unavailable.'}
 $cert=[Security.Cryptography.X509Certificates.X509Certificate2]::new([Convert]::FromBase64String($certificateNode.InnerText))
 try{$valid=$signed.CheckSignature($cert,$true)}finally{$cert.Dispose()}
 [Console]::Out.Write((@{signature_valid=[bool]$valid;reference=$reference.Uri;algorithm='RSA-SHA1 XMLDSig';
  trust_chain_checked=$false;authority_checked=$false}|ConvertTo-Json -Compress))
}catch{[Console]::Error.WriteLine($_.Exception.Message);exit 1}
