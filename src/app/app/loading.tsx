import { Brand } from '@/components/brand';
import { BrandMark } from '@/components/brand-mark';

export default function Loading() {
  return <main className="min-h-screen bg-[#f5f7fb]" aria-busy="true" aria-label="Carregando TR Control">
    <header className="border-b border-[#e8ecf3] bg-white px-6 py-5"><Brand /></header>
    <div className="mx-auto max-w-5xl px-6 py-16">
      <div className="mb-7 flex items-center gap-4"><BrandMark size={48} /><div><div className="text-xl font-semibold tracking-[-.04em]">Preparando sua visão geral</div><div className="mt-1 text-sm text-[#8190a5]">Carregando dados autorizados da empresa e filial.</div></div></div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{[1,2,3,4].map(n => <div key={n} className="h-36 animate-pulse rounded-2xl bg-white" />)}</div>
      <div className="mt-5 h-64 animate-pulse rounded-2xl bg-white" />
    </div>
  </main>;
}
