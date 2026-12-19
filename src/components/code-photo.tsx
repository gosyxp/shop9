'use client';
import {useState} from 'react';
import {Camera,ImagePlus} from 'lucide-react';

class PhotoError extends Error {}

async function readCode(file:File){
  if(!/^image\/(png|jpe?g|webp)$/i.test(file.type)||file.size>10*1024*1024)throw new PhotoError('Use uma foto JPEG, PNG ou WebP de até 10 MB.');
  const image=await createImageBitmap(file);
  try {
    return await decodeFrame(image,image.width,image.height);
  }finally{image.close()}
}

export async function decodeFrame(image:CanvasImageSource,width:number,height:number){
    const {RGBLuminanceSource,BinaryBitmap,HybridBinarizer,MultiFormatReader,DecodeHintType,BarcodeFormat}=await import('@zxing/library');
    const hints=new Map();
    hints.set(DecodeHintType.TRY_HARDER,true);
    hints.set(DecodeHintType.POSSIBLE_FORMATS,[BarcodeFormat.CODE_128,BarcodeFormat.EAN_13,BarcodeFormat.EAN_8,BarcodeFormat.UPC_A,BarcodeFormat.QR_CODE]);
    const ctx=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
    if(!ctx)throw new PhotoError('Leitura de imagem indisponível.');
    const factor=Math.min(1,2200/Math.max(width,height));
    const w=ctx.canvas.width=Math.max(1,Math.round(width*factor)),h=ctx.canvas.height=Math.max(1,Math.round(height*factor));
    ctx.fillStyle='white';ctx.fillRect(0,0,w,h);ctx.drawImage(image,0,0,w,h);
    const rgba=ctx.getImageData(0,0,w,h).data,gray=new Uint8ClampedArray(w*h);
    for(let i=0;i<gray.length;i++)gray[i]=(rgba[i*4]+2*rgba[i*4+1]+rgba[i*4+2])>>2;
    return new MultiFormatReader().decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(gray,w,h))),hints).getText();
}
export function CodePhoto({onRead,label='Ler código por foto'}:{onRead:(value:string)=>void;label?:string}){
  const [reading,setReading]=useState(false),[error,setError]=useState('');
  async function load(event:React.ChangeEvent<HTMLInputElement>){
    const file=event.currentTarget.files?.[0];event.currentTarget.value='';
    if(!file||reading)return;
    setReading(true);setError('');
    try{onRead(await readCode(file))}
    catch(err){setError(err instanceof PhotoError?err.message:'Código não identificado. Aproxime a imagem, tire outra foto ou digite o código.')}
    finally{setReading(false)}
  }
  const field='inline-flex cursor-pointer items-center gap-2 rounded-xl border border-blue-300 bg-white px-4 py-3 text-sm font-semibold text-blue-800 focus-within:ring-2';
  return <div className="flex flex-wrap gap-2"><label className={field}>
    <ImagePlus size={18}/>{reading?'Lendo imagem…':label}
    <input className="sr-only" type="file" disabled={reading} accept="image/jpeg,image/png,image/webp" onChange={load}/></label>
    <div className="hidden [@media(pointer:coarse)]:block"><label className={field}>
      <Camera size={18}/>Câmera
      <input className="sr-only" type="file" disabled={reading} accept="image/*" capture="environment" onChange={load}/>
    </label></div>
    {error&&<p role="alert" className="basis-full text-sm text-red-800">{error}</p>}</div>;
}
