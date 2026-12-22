export type DeskScope={co:string;br:string;employee:string};
export type Named={id:string;name:string};
export type Receipt={reference?:string;confirmed?:boolean;count?:number;total?:number;id?:string;error?:string};
export const amount=(n:number)=>Number(n).toLocaleString('pt-BR',{maximumFractionDigits:4});
export const countLabel=(n:number,singular:string,plural=singular+'s')=>amount(n)+' '+(n===1?singular:plural);
export const dateBR=(date:string|null)=>date?date.slice(0,10).split('-').reverse().join('/'):'Sem data';
export const momentBR=(date:string)=>new Date(date).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'});
export const decimalBR=(n:number|null)=>n==null?'':(n/100).toFixed(2).replace('.',',');
export function dayPlus(day:string,days:number){
  const d=new Date(day+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+days);
  return d.toISOString().slice(0,10);
}
export function parseQuantity(raw:string,allowZero=false){
  const text=raw.trim().replace(',','.');
  return /^\d{1,9}(\.\d{1,4})?$/.test(text)&&Number(text)<=999999999&&(allowZero||Number(text)>0)?Number(text):null;
}
export function grossMargin(price:number,cost:number|null){
  return price&&cost!=null?(100*(price-cost)/price).toLocaleString('pt-BR',{maximumFractionDigits:2})+'%':'—';
}
export function adjustedPrice(price:number,cost:number|null,mode:'margin'|'relative'|'fixed',text:string){
  const normalized=text.trim().replace(',','.');
  if(!/^-?\d{1,9}(\.\d{1,2})?$/.test(normalized))return null;
  const units=Math.round(Number(normalized)*100);
  if(mode==='margin'&&(cost==null||cost<=0||units<0||units>=10000))return null;
  if(mode==='relative'&&(units< -10000||units>1000000))return null;
  // Margin is profit / selling price. Round up to the next cent to avoid
  // missing the requested margin. Percentage changes use ordinary rounding.
  const value=mode==='margin'?Math.ceil(cost!*10000/(10000-units)):
    mode==='relative'?Math.round(price*(10000+units)/10000):units;
  return Number.isSafeInteger(value)&&value>=0&&value<=99999999999?value:null;
}
export const basePath=({co,br}:DeskScope)=>'/app/'+co+'/'+br;
export function makeQuery(values:Record<string,string|number|null|undefined>){
  const q=new URLSearchParams();
  for(const [k,v] of Object.entries(values))if(v!==null&&v!==undefined&&v!=='')q.set(k,String(v));
  return q.size?'?'+q:'';
}
