import Link from 'next/link';
import { pageSize } from '@/lib/receiving-pages';

export function ReceivingPages({page, pending, count, keep={}}:{
  page:number; pending:boolean; count:number; keep?:Record<string,string>;
}) {
  const href = (number:number, open = pending) =>
    '?' + new URLSearchParams({...keep, page:String(number), ...(open?{pending:'1'}:{})}) + '#registros';
  const pages=Math.max(1,Math.ceil(count/pageSize));
  return <nav aria-label="Páginas de recebimentos" className="mt-4 flex flex-wrap items-center gap-4 text-sm">
    <Link className="font-semibold text-[#005DB8] underline" href={href(1,!pending)}>
      {pending?'Ver todos os registros':'Ver somente pendentes'}
    </Link>
    <span>{pending?'Pendentes':'Todos'} · {count} {count===1?'registro':'registros'}</span>
    {(pages>1||page>1)&&<div className="ml-auto flex flex-wrap items-center gap-3">
      {page>1&&<Link href={href(Math.min(pages,page-1))} className="font-semibold text-[#005DB8]">← Anterior</Link>}
      {page<=pages?<span>Página {page} de {pages}</span>:<Link href={href(1)}>Voltar à primeira página</Link>}
      {page<pages&&<Link href={href(page+1)} className="font-semibold text-[#005DB8]">Próxima →</Link>}
    </div>}
  </nav>;
}
