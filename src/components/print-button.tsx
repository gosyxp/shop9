'use client';

export function PrintButton({label='Imprimir comprovante'}:{label?:string}){
  return <button type="button" onClick={()=>window.print()} className="rounded-xl border border-[#bdd3f0] px-4 py-2 text-xs font-semibold text-[#005DB8] print:hidden">{label}</button>;
}
