export function isValidTaxId(value: string) {
  const digits = value.replace(/\D/g, '');
  if (![11, 14].includes(digits.length) || /^(\d)\1+$/.test(digits)) return false;
  const values = [...digits].map(Number);
  if (values.length === 11) {
    for (let position = 9; position <= 10; position++) {
      const sum = values.slice(0, position).reduce((total, digit, index) => total + digit * (position + 1 - index), 0);
      if (values[position] !== ((sum * 10) % 11) % 10) return false;
    }
    return true;
  }
  for (let position = 12; position <= 13; position++) {
    const weights = position === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = values.slice(0, position).reduce((total, digit, index) => total + digit * weights[index], 0);
    const check = 11 - (sum % 11);
    if (values[position] !== (check >= 10 ? 0 : check)) return false;
  }
  return true;
}
