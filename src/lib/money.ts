/** Match PostgreSQL round(numeric(18,4) * bigint) without a floating point product. */
export function lineAmountCents(quantity: number | string, unitPriceCents: number | string): number | null {
  const value = String(quantity).trim().replace(',', '.');
  if (!/^\d{1,14}(?:\.\d{1,4})?$/.test(value)) return null;
  const price = Number(unitPriceCents);
  if (!/^\d+$/.test(String(unitPriceCents)) || !Number.isSafeInteger(price)) return null;
  const [whole, fraction = ''] = value.split('.');
  const units = BigInt(whole + fraction.padEnd(4, '0'));
  const rounded = Number((units * BigInt(price) + BigInt(5000)) / BigInt(10000));
  return Number.isSafeInteger(rounded) ? rounded : null;
}

export function parseMoney(value: string): number | null {
  const normalized = value.trim().replace('R$', '').trim();
  if (!/^\d{1,9}(?:[,.]\d{1,2})?$/.test(normalized)) return null;
  const [whole, fraction = ''] = normalized.replace(',', '.').split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? cents : null;
}
export const formatMoney = (value: number | string | null | undefined) => value == null ? '—' : new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(value)/100);
