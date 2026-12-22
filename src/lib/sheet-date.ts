// XLSX files may use the 1900 or 1904 epoch. In 1900 mode the fictitious
// 29 February at serial 60 must never be silently turned into a different day.
export function worksheetDate(raw:string,date1904=false){
  const text=raw.trim();
  if(!/^\d{1,6}(?:\.0+)?$/.test(text))return text.replace(/^(\d{2})\/(\d{2})\/(\d{4})$/,'$3-$2-$1');
  const n=Number(text);
  if(!date1904&&(n===0||n===60))return '';
  const epoch=date1904?Date.UTC(1904,0,1):Date.UTC(1899,11,n<60?31:30);
  return new Date(epoch+n*86400000).toISOString().slice(0,10);
}
