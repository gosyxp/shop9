type ProductCode = {
  sku: string | null;
  barcode: string | null;
  scale_barcode?: string;
  internal_code?: string | null;
};

// Preserve an exact match if two catalog codes differ only in letter case.
export function exactProductCode<T extends ProductCode>(items: readonly T[], input: string) {
  const code = input.trim();
  if (!code) return undefined;
  const literal = items.find(item => item.scale_barcode === code || item.barcode === code || item.sku === code || item.internal_code === code);
  if (literal) return literal;
  const folded = code.toLocaleLowerCase('pt-BR');
  return items.find(item => item.sku?.toLocaleLowerCase('pt-BR') === folded ||
    item.internal_code?.toLocaleLowerCase('pt-BR') === folded);
}
