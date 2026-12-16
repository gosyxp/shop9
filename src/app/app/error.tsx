'use client';

import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Brand } from '@/components/brand';

export default function AppError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <main className="min-h-screen bg-[#f5f7fb]"><header className="border-b border-[#e8ecf3] bg-white px-6 py-5"><Brand /></header><section className="mx-auto mt-20 max-w-lg rounded-3xl border border-[#e8ecf3] bg-white p-8 shadow-sm"><div className="mb-6 grid size-12 place-items-center rounded-xl bg-[#fff1f2] text-[#b42318]"><AlertTriangle size={23} /></div><h1 className="text-2xl font-semibold tracking-[-.04em]">Não foi possível carregar os dados</h1><p className="mt-3 text-sm leading-6 text-[#66738b]">Não foi possível confirmar o estado atual dos dados. Tente atualizar o painel em instantes.</p><button onClick={reset} className="mt-7 inline-flex items-center gap-2 rounded-xl bg-[#0065D1] px-5 py-3 text-sm font-semibold text-white"><RotateCcw size={16} /> Tentar novamente</button></section></main>;
}
