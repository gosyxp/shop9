export function parseMoney(value: string): number | null {
  const normalized = value.trim().replace('R$', '').trim();
  if (!/^\d{1,9}(?:[,.]\d{1,2})?$/.test(normalized)) return null;
  const [whole, fraction = ''] = normalized.replace(',', '.').split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? cents : null;
}
export const formatMoney = (value: number | string | null | undefined) => value == null ? '—' : new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(value)/100);
