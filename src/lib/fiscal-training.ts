export const fiscalStatus={
  approved:'Autorização simulada',rejected:'Rejeição simulada',contingency:'Em contingência simulada',cancelled:'Cancelamento simulado',
} as const;
export type TrainingStatus=keyof typeof fiscalStatus;
export type TrainingEvent={id:string;step:number;result:TrainingStatus;note:string;created_at:string};
export type TrainingDocument={
  draft:{model:string;source_sale_id:string;total_cents:number;items:{
    product_id:string;name:string;unit:string;quantity:number;unit_price_cents:number;discount_cents:number;total_cents:number;
  }[]};
  number:number;series:number;events:TrainingEvent[];
};
const escapeXml=(value:unknown)=>String(value).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'')
  .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');
export function trainingXml({draft:d,number,series,events}:TrainingDocument){
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<treinamento xmlns="urn:trcontrol:demonstracao:v1" valorFiscal="nenhum">',
    '  <aviso>SEM VALOR FISCAL. Documento fictício sem transmissão à SEFAZ.</aviso>',
    `  <modelo>${escapeXml(d.model)}</modelo><serie>${series}</serie><numero>${number}</numero>`,
    `  <venda>${escapeXml(d.source_sale_id)}</venda><totalCentavos>${Number(d.total_cents)}</totalCentavos>`,
    '  <itens>',
    ...d.items.map(i=>`    <item><nome>${escapeXml(i.name)}</nome><quantidade>${Number(i.quantity)}</quantidade><unidade>${escapeXml(i.unit)}</unidade><precoCentavos>${Number(i.unit_price_cents)}</precoCentavos><descontoCentavos>${Number(i.discount_cents)}</descontoCentavos><totalCentavos>${Number(i.total_cents)}</totalCentavos></item>`),
    '  </itens>','  <historico>',
    ...events.map(e=>`    <evento ordem="${e.step}" situacao="${e.result}" data="${new Date(e.created_at).toISOString()}">${escapeXml(e.note)}</evento>`),
    '  </historico>','</treinamento>',
  ].join('\n');
}
