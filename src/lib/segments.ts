export const segments = [
  ['supermarket', 'Supermercado'], ['grocery', 'Mercadinho'], ['bakery', 'Padaria'],
  ['electrical', 'Materiais elétricos'], ['construction', 'Materiais de construção'],
  ['furniture', 'Móveis'], ['fashion', 'Roupas'], ['technology', 'Informática'],
  ['auto_parts', 'Autopeças'], ['distribution', 'Distribuidora'], ['pet', 'Pet shop'],
  ['variety', 'Variedades'], ['services', 'Prestação de serviços'], ['general', 'Comércio em geral'],
] as const;

export type Segment = (typeof segments)[number][0];
