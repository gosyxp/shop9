type SearchTarget={label:string;href:string};
type SearchContext={base:string;canManage:boolean;canSell:boolean;targets:SearchTarget[];global?:boolean};

const normalize=(value:string)=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR').trim();

export function resolveOperationalSearch(value:string,{base,canManage,canSell,targets,global}:SearchContext):string|null{
  const query=value.trim().slice(0,120);
  if(!query)return null;
  const key=normalize(query);
  if(canManage){
    if(['estoque baixo','estoque critico','estoque zerado','sem estoque','produtos acabando'].includes(key))
      return `${base}/stock#reposicao`;
    if(['gasolina','combustivel'].includes(key))
      return `${base}/finance?q=${encodeURIComponent(query)}#pesquisa-despesas`;
    if(/^(despesa|despesas|gasto|gastos)\s+/.test(key)){
      const term=query.slice(query.indexOf(' ')+1).trim();
      return term?`${base}/finance?q=${encodeURIComponent(term)}#pesquisa-despesas`:`${base}/finance#pesquisa-despesas`;
    }
  }
  const exact=targets.find(item=>normalize(item.label)===key);
  const partial=targets.find(item=>normalize(item.label).includes(key));
  if(exact)return exact.href;
  if(!global&&partial)return partial.href;
  const term=/^(produto|cliente)\s+/i.test(query)?query.replace(/^(produto|cliente)\s+/i,''):query;
  if(global)return `${base}/search?q=${encodeURIComponent(term)}`;
  return `${base}/${canSell?'commercial':'products'}?q=${encodeURIComponent(term)}`;
}
