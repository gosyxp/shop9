import Link from 'next/link';
import { BrandMark } from '@/components/brand-mark';

export function Brand({ href = '/app', light = false }: { href?: string; light?: boolean }) {
  return <Link href={href} className="inline-flex items-center gap-3" aria-label="TR Control, início">
    <BrandMark className="shadow-[0_8px_20px_#007BFF33]" />
    <span className="flex flex-col leading-tight"><strong className={`text-[17px] tracking-[-.04em] ${light ? 'text-white' : 'text-[#111827]'}`}>TR Control</strong><small className={`text-[9px] font-semibold uppercase tracking-[.2em] ${light ? 'text-slate-400' : 'text-[#8490a4]'}`}>by TR Design</small></span>
  </Link>;
}
