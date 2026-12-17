'use client';
export function ExportCsvButton({rows,filename}:{rows:(string|number|null)[][];filename:string}){
  const exportCsv=()=>{
    const csv='\ufeff'+rows.map(row=>row.map(value=>`"${(typeof value==='string'&&/^\s*[=+@-]/.test(value)?"'"+value:String(value??'')).replaceAll('"','""')}"`).join(';')).join('\r\n');
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
    const link=document.createElement('a');link.href=url;link.download=filename;link.click();URL.revokeObjectURL(url);
  };
  return <button type="button" onClick={exportCsv} className="rounded-xl border border-[#bdd3f0] px-4 py-2 text-xs font-semibold text-[#005DB8] print:hidden">Exportar CSV</button>;
}
