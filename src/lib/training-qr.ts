
/** Local demonstration only. Encode plain text, without following a URL or opening a payment app. */
export async function trainingQR(value:string){
  const {QRCodeWriter,BarcodeFormat}=await import('@zxing/library');
  const matrix=new QRCodeWriter().encode(value,BarcodeFormat.QR_CODE,0,0,new Map());
  const canvas=document.createElement('canvas'),scale=8;
  canvas.width=matrix.getWidth()*scale;canvas.height=matrix.getHeight()*scale;
  const ctx=canvas.getContext('2d');
  if(!ctx)throw Error('Use a referência em texto.');
  ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#061730';
  for(let x=0;x<matrix.getWidth();x++)for(let y=0;y<matrix.getHeight();y++){
    if(matrix.get(x,y))ctx.fillRect(x*scale,y*scale,scale,scale);
  }
  return canvas.toDataURL('image/png');
}
