export const zoomOptions=[75,85,90,100,110,125,150] as const;
export const fontOptions=[90,100,110,125] as const;
export type AccessibilityPreference={zoom:number;fontSize:number;density:'compact'|'comfortable'};
export const defaultAccessibility:AccessibilityPreference={zoom:100,fontSize:100,density:'comfortable'};
const key=(operator:string)=>`tr-control-accessibility:operator:${encodeURIComponent(operator.trim().toLocaleLowerCase('pt-BR'))}`;
export function readAccessibilityPreference(operator:string):AccessibilityPreference{
  try{
    const raw=localStorage.getItem(key(operator));
    if(!raw)return defaultAccessibility;
    const value=JSON.parse(raw) as Partial<AccessibilityPreference>;
    return {zoom:zoomOptions.includes(value.zoom as typeof zoomOptions[number])?value.zoom!:100,
      fontSize:fontOptions.includes(value.fontSize as typeof fontOptions[number])?value.fontSize!:100,
      density:value.density==='compact'?'compact':'comfortable'};
  }catch{return defaultAccessibility;}
}
export function saveAccessibilityPreference(operator:string,value:AccessibilityPreference):void{
  localStorage.setItem(key(operator),JSON.stringify(value));
}
