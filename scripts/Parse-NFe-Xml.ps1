$ErrorActionPreference='Stop'
try{
  [Console]::InputEncoding=[Text.Encoding]::UTF8
  [Console]::OutputEncoding=[Text.Encoding]::UTF8
  Add-Type -AssemblyName System.Xml.Linq
  $xml=[Console]::In.ReadToEnd()
  if([string]::IsNullOrWhiteSpace($xml) -or [Text.Encoding]::UTF8.GetByteCount($xml) -gt 1048576){throw 'Arquivo XML vazio ou maior que 1 MB.'}
  $settings=[System.Xml.XmlReaderSettings]::new()
  $settings.DtdProcessing=[System.Xml.DtdProcessing]::Prohibit
  $settings.XmlResolver=$null
  $settings.MaxCharactersInDocument=1048576
  $settings.MaxCharactersFromEntities=0
  $reader=[System.Xml.XmlReader]::Create([IO.StringReader]::new($xml),$settings)
  try{$doc=[System.Xml.Linq.XDocument]::Load($reader)}finally{$reader.Dispose()}
  # Scan only as far as the first matching child. A full pipeline for each field
  # is expensive on invoices with many lines and tax groups.
  function Child($parent,[string]$name){
    if($null -eq $parent){return $null}
    foreach($element in $parent.Elements()){
      if($element.Name.LocalName -eq $name){return $element}
    }
    return $null
  }
  function Text($parent,[string]$name){$item=Child $parent $name;if($null -eq $item){return ''};return [string]$item.Value}
  function ParseCents([string]$value,[string]$name){
    if($value -eq ''){return [int64]0}
    if($value -notmatch '^[0-9]{1,10}(\.[0-9]{1,2})?$'){throw "Valor tributario invalido: $name."}
    return [int64][Math]::Round([decimal]::Parse($value,[Globalization.CultureInfo]::InvariantCulture)*100,0,[MidpointRounding]::AwayFromZero)
  }
  function Cents($parent,[string]$name){return ParseCents (Text $parent $name) $name}
  function TaxCents($taxRoot,[string]$name){
    if($null -eq $taxRoot){return [int64]0}
    $sum=[int64]0
    foreach($element in $taxRoot.Descendants()){
      if($element.Name.LocalName -eq $name){$sum+=ParseCents $element.Value $name}
    }
    return $sum
  }
  $root=$doc.Root
  if($root.Name.LocalName -eq 'nfeProc'){$nfe=Child $root 'NFe'}elseif($root.Name.LocalName -eq 'NFe'){$nfe=$root}else{throw 'Raiz XML nao corresponde a uma NF-e.'}
  $info=Child $nfe 'infNFe'
  if($null -eq $info){throw 'Bloco infNFe ausente.'}
  $key=[string]$info.Attribute('Id').Value
  if($key -notmatch '^NFe[0-9]{44}$'){throw 'Chave de acesso da NF-e invalida.'}
  $emit=Child $info 'emit';$ide=Child $info 'ide';$total=Child (Child $info 'total') 'ICMSTot'
  $supplierName=Text $emit 'xNome';$supplierTax=Text $emit 'CNPJ'
  $dest=Child $info 'dest'
  $recipientCnpj=Text $dest 'CNPJ';$recipientCpf=Text $dest 'CPF'
  if(($recipientCnpj -and $recipientCpf) -or
     ($recipientCnpj -and $recipientCnpj -notmatch '^[0-9]{14}$') -or
     ($recipientCpf -and $recipientCpf -notmatch '^[0-9]{11}$')){
    throw 'CPF ou CNPJ do destinatario invalido.'
  }
  if($supplierName.Length -lt 2 -or $supplierName.Length -gt 160 -or $supplierTax -notmatch '^[0-9]{14}$')
    {throw 'Fornecedor invalido ou incompleto.'}
  $details=@(foreach($element in $info.Elements()){if($element.Name.LocalName -eq 'det'){$element}})
  if($details.Count -lt 1 -or $details.Count -gt 150){throw 'A NF-e deve conter de 1 a 150 itens.'}
  $lines=@()
  foreach($detail in $details){
    $prod=Child $detail 'prod'
    $number=[string]$detail.Attribute('nItem').Value
    $code=Text $prod 'cProd';$name=Text $prod 'xProd';$unit=Text $prod 'uCom'
    $barcode=Text $prod 'cEAN';$ncm=Text $prod 'NCM'
    $quantity=Text $prod 'qCom';$unitCost=Text $prod 'vUnCom';$lineTotal=Text $prod 'vProd'
    if($number -notmatch '^[0-9]{1,3}$' -or $code.Length -lt 1 -or $code.Length -gt 60 -or
      $name.Length -lt 2 -or $name.Length -gt 160 -or $unit.Length -lt 1 -or $unit.Length -gt 12 -or
      $quantity -notmatch '^[0-9]{1,8}(\.[0-9]{1,4})?$' -or
      $unitCost -notmatch '^[0-9]{1,10}(\.[0-9]{1,10})?$' -or
      $lineTotal -notmatch '^[0-9]{1,10}(\.[0-9]{1,2})?$')
      {throw "Item $number possui campos invalidos."}
    $q=[decimal]::Parse($quantity,[Globalization.CultureInfo]::InvariantCulture)
    $cost=[decimal]::Parse($unitCost,[Globalization.CultureInfo]::InvariantCulture)
    $amount=[decimal]::Parse($lineTotal,[Globalization.CultureInfo]::InvariantCulture)
    if($q -le 0 -or $cost -le 0 -or $amount -le 0 -or [Math]::Abs($q*$cost-$amount) -gt 0.02)
      {throw "Item $number apresenta quantidades ou valores divergentes."}
    if($barcode -and $barcode -ne 'SEM GTIN' -and $barcode -notmatch '^[0-9]{8,14}$')
      {throw "Codigo de barras invalido no item $number."}
    if($ncm -and $ncm -notmatch '^[0-9]{8}$'){throw "NCM invalido no item $number."}
    $tax=Child $detail 'imposto'
    $lines+=@{number=[int]$number;supplier_code=$code;name=$name;unit=$unit;barcode= $(if($barcode -eq 'SEM GTIN'){''}else{$barcode});ncm=$ncm;quantity=$quantity;unit_cost_raw=$unitCost;unit_cost_cents=[int64][Math]::Round($cost*100,0,[MidpointRounding]::AwayFromZero);total_cents=[int64][Math]::Round($amount*100,0,[MidpointRounding]::AwayFromZero);icms_cents=(TaxCents (Child $tax 'ICMS') 'vICMS');ipi_cents=(TaxCents (Child $tax 'IPI') 'vIPI');pis_cents=(TaxCents (Child $tax 'PIS') 'vPIS');cofins_cents=(TaxCents (Child $tax 'COFINS') 'vCOFINS')}
  }
  $totalText=Text $total 'vNF'
  $productTotalText=Text $total 'vProd'
  if($totalText -notmatch '^[0-9]{1,10}(\.[0-9]{1,2})?$' -or $productTotalText -notmatch '^[0-9]{1,10}(\.[0-9]{1,2})?$'){throw 'Totais da NF-e invalidos.'}
  $productTotal=[int64][Math]::Round([decimal]::Parse($productTotalText,[Globalization.CultureInfo]::InvariantCulture)*100)
  $lineSum=[int64]0;foreach($line in $lines){$lineSum+=$line.total_cents}
  if($lineSum -ne $productTotal){throw 'Total dos produtos diverge dos itens da NF-e.'}
  $installments=@();$seen=@{}
  $billing=Child $info 'cobr'
  if($null -ne $billing){foreach($duplicate in $billing.Elements()){
    if($duplicate.Name.LocalName -ne 'dup'){continue}
    if($installments.Count -ge 120){throw 'NF-e excede 120 duplicatas.'}
    $duplicateNumber=Text $duplicate 'nDup';$due=Text $duplicate 'dVenc';$amount=Cents $duplicate 'vDup'
    if($duplicateNumber.Length -lt 1 -or $duplicateNumber.Length -gt 20 -or $seen.ContainsKey($duplicateNumber) -or
      $due -notmatch '^\d{4}-\d{2}-\d{2}$' -or $amount -le 0){throw 'Duplicata da NF-e invalida.'}
    try{$null=[datetime]::ParseExact($due,'yyyy-MM-dd',[Globalization.CultureInfo]::InvariantCulture)}
    catch{throw 'Vencimento de duplicata invalido.'}
    $seen[$duplicateNumber]=$true
    $installments+=@{number=$duplicateNumber;due_on=$due;amount_cents=$amount}
  }}
  $details=@{freight_cents=(Cents $total 'vFrete');insurance_cents=(Cents $total 'vSeg');
    discount_cents=(Cents $total 'vDesc');other_cents=(Cents $total 'vOutro');
    ipi_cents=(Cents $total 'vIPI');st_cents=(Cents $total 'vST');
    fcp_st_cents=(Cents $total 'vFCPST');import_tax_cents=(Cents $total 'vII');
    returned_ipi_cents=(Cents $total 'vIPIDevol');installments=$installments}
  $result=@{access_key=$key.Substring(3);supplier_name=$supplierName;supplier_tax_id=$supplierTax;
    recipient_tax_id=($recipientCnpj+$recipientCpf);
    invoice_number=(Text $ide 'nNF');issued_at=(Text $ide 'dhEmi');
    invoice_total_cents=[int64][Math]::Round([decimal]::Parse($totalText,[Globalization.CultureInfo]::InvariantCulture)*100);product_total_cents=$productTotal;invoice_details=$details;
    items=$lines;note='Leitura estrutural local; sem validacao de autorizacao fiscal.'}
  [Console]::Out.Write(($result | ConvertTo-Json -Depth 8 -Compress))
}catch{
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}
