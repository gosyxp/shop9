export function quoteDateInput(value:unknown):string{
  if(value instanceof Date)return Number.isNaN(value.valueOf())?'':value.toISOString().slice(0,10);
  if(typeof value==='string'){
    const date=value.slice(0,10);
    if(/^\d{4}-\d{2}-\d{2}$/.test(date))return date;
  }
  return '';
}

export function formatQuoteDate(value:unknown):string{
  const date=quoteDateInput(value);
  return date?`${date.slice(8,10)}/${date.slice(5,7)}/${date.slice(0,4)}`:'—';
}
