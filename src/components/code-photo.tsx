'use client';
import {useState} from 'react';
import {Camera} from 'lucide-react';

async function readCode(file:File){
  if(!/^image\/(png|jpe?g|webp)$/i.test(file.type)||file.size>10*1024*1024)throw Error('Use uma foto JPEG, PNG ou WebP de até 10 MB.');
  const image=await createImageBitmap(file);
  try {
    const {RGBLuminanceSource,BinaryBitmap,HybridBinarizer,MultiFormatReader,DecodeHintType,BarcodeFormat}=await import('@zxing/library');
    const hints=new Map();
    hints.set(DecodeHintType.TRY_HARDER,true);
    hints.set(DecodeHintType.POSSIBLE_FORMATS,[BarcodeFormat.CODE_128,BarcodeFormat.EAN_13,BarcodeFormat.EAN_8,BarcodeFormat.UPC_A,BarcodeFormat.QR_CODE]);
    const ctx=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
    if(!ctx)throw Error('Leitura de imagem indisponível.');
    const factor=Math.min(1,2200/Math.max(image.width,image.height));
    const w=ctx.canvas.width=Math.max(1,Math.round(image.width*factor)),h=ctx.canvas.height=Math.max(1,Math.round(image.height*factor));
    ctx.fillStyle='white';ctx.fillRect(0,0,w,h);ctx.drawImage(image,0,0,w,h);
    const rgba=ctx.getImageData(0,0,w,h).data,gray=new Uint8ClampedArray(w*h);
    for(let i=0;i<gray.length;i++)gray[i]=(rgba[i*4]+2*rgba[i*4+1]+rgba[i*4+2])>>2;
    return new MultiFormatReader().decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(gray,w,h))),hints).getText();
  }finally{image.close()}
}
export function CodePhoto({onRead,label='Ler código por foto'}:{onRead:(value:string)=>void;label?:string}){
  const [reading,setReading]=useState(false),[error,setError]=useState('');
  return <div><label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-blue-300 bg-white px-4 py-3 text-sm font-semibold text-blue-800 focus-within:ring-2">
    <Camera size={18}/>{reading?'Lendo imagem…':label}
    <input className="sr-only" type="file" disabled={reading} accept="image/jpeg,image/png,image/webp" capture="environment"
      onChange={async e=>{
        const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(!file)return;
        setReading(true);setError('');
        try{onRead(await readCode(file))}catch{setError('Código não identificado. Aproxime a imagem, tire outra foto ou digite o código.')}
        finally{setReading(false)}
      }}/></label>
    {error&&<p role="alert" className="mt-2 text-sm text-red-800">{error}</p>}</div>;
}
