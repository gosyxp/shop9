'use client';

export function PrintDocumentButton(){return <button type="button" onClick={()=>window.print()} className="rounded-xl border border-[#bbcee9] bg-white px-4 py-2 text-sm font-semibold text-[#16427b] print:hidden">Imprimir / salvar PDF</button>;}
