// Retail EAN-13 layout: 20, five-digit PLU, five grams digits, check digit.
// Applied only to kg items explicitly linked to a PLU in the branch.
function digit(base:string){
  const sum=[...base].reduce((v,char,i)=>v+Number(char)*(i%2?3:1),0);
  return String((10-sum%10)%10);
}
export function scaleCode(plu:string,grams:number) {
  if(!/^\d{5}$/.test(plu)||!Number.isInteger(grams)||grams<1||grams>99999)return null;
  const base='20'+plu+String(grams).padStart(5,'0');
  return base+digit(base);
}
export function readScale(value:string) {
  if(!/^20\d{11}$/.test(value)||digit(value.slice(0,12))!==value[12])return null;
  const grams=Number(value.slice(7,12));
  return grams?{plu:value.slice(2,7),quantity:grams/1000}:null;
}
