const photos: Record<string, string> = {
  'acucar cristal': '/demo-products/acucar-cristal.webp',
  'cafe torrado': '/demo-products/cafe-torrado.webp',
  'sabao em po': '/demo-products/sabao-em-po.webp',
  'sal refinado': '/demo-products/sal-refinado.webp',
  'produto de referencia': '/demo-products/produto-referencia.webp',
  'pao frances': '/demo-products/pao-frances.webp',
  'pao doce': '/demo-products/pao-doce.webp',
  'bolo de milho': '/demo-products/bolo-de-milho.webp',
  'cafe': '/demo-products/cafe.webp',
  'leite integral': '/demo-products/leite-integral.webp',
  'refrigerante': '/demo-products/refrigerante.webp',
};

export function demoProductPhoto(name: string): string | null {
  const key = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').trim();
  return photos[key] ?? null;
}

