'use client';

import { useMemo, useState } from 'react';
import { formatMoney } from '@/lib/money';
import './sales-trend.css';

type Day = { day: string; sales: number; revenue_cents: number };

export function SalesTrend({ days }: { days: Day[] }) {
  const [mode, setMode] = useState<'daily' | 'cumulative'>('daily');
  const points = useMemo(() => {
    return days.map((day, index) => ({
      ...day,
      value: mode === 'daily' ? day.revenue_cents : days.slice(0, index + 1).reduce((sum, row) => sum + row.revenue_cents, 0),
    }));
  }, [days, mode]);
  const ceiling = Math.max(1, ...points.map(point => point.value));

  if (!days.length) return <p className="mt-4 text-sm text-[#61728a]">Sem vendas no período.</p>;

  return <div className="sales-trend">
    <div className="sales-trend-toolbar">
      <p>{mode === 'daily' ? 'Faturamento de cada dia' : 'Faturamento acumulado no período'}</p>
      <div role="group" aria-label="Visualização das vendas">
        <button type="button" aria-pressed={mode === 'daily'} onClick={() => setMode('daily')}>Diário</button>
        <button type="button" aria-pressed={mode === 'cumulative'} onClick={() => setMode('cumulative')}>Acumulado</button>
      </div>
    </div>
    <div className="sales-trend-scroll">
      <div className="sales-trend-plot" role="img" aria-label={`${mode === 'daily' ? 'Faturamento diário' : 'Faturamento acumulado'} de ${days.length} dias. Valores exatos na tabela abaixo.`}>
        {points.map(point => <div className="sales-trend-column" key={point.day}>
          <div className="sales-trend-bar-space"><div className="sales-trend-bar" style={{ height: `${Math.max(point.value > 0 ? 3 : 0, point.value / ceiling * 100)}%` }} title={`${point.day}: ${formatMoney(point.value)}`}/></div>
          <time dateTime={point.day}>{point.day.slice(5)}</time>
        </div>)}
      </div>
    </div>
    <details className="sales-trend-details"><summary>Ver valores por dia</summary><div className="overflow-x-auto"><table className="w-full min-w-[420px] text-sm"><thead><tr><th className="p-2 text-left">Data</th><th className="p-2 text-right">Vendas</th><th className="p-2 text-right">Faturamento</th></tr></thead><tbody>{days.map(row => <tr key={row.day}><td className="p-2">{row.day}</td><td className="p-2 text-right">{row.sales}</td><td className="p-2 text-right font-semibold">{formatMoney(row.revenue_cents)}</td></tr>)}</tbody></table></div></details>
  </div>;
}
