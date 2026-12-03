import { CDNS } from "../models/models.config.js";
import { loadGlobal } from "./libload.js";
let cvPromise;
async function ensureOpenCV() {
  if (window.cv?.Mat) return window.cv;
  if (!cvPromise) cvPromise=(async()=>{
    await loadGlobal(CDNS.opencv,"cv");
    if (window.cv?.Mat) return window.cv;
    await new Promise((resolve,reject)=>{
      const old=window.cv?.onRuntimeInitialized;
      window.cv.onRuntimeInitialized=()=>{old?.();resolve();};
      setTimeout(()=>reject(new Error("OpenCV demorou demais para inicializar")),120000);
    });
    return window.cv;
  })().catch(e=>{cvPromise=null;throw e;});
  return cvPromise;
}
function makeMask(cv, imageData) {
  const src=cv.matFromImageData(imageData), gray=new cv.Mat(), mask=new cv.Mat();
  try {
    cv.cvtColor(src,gray,cv.COLOR_RGBA2GRAY);
    const block=Math.max(3,Math.min(31,(Math.min(imageData.width,imageData.height)|1)));
    cv.adaptiveThreshold(gray,mask,255,cv.ADAPTIVE_THRESH_GAUSSIAN_C,cv.THRESH_BINARY_INV,block,9);
    const kernel=cv.getStructuringElement(cv.MORPH_ELLIPSE,new cv.Size(3,3));
    try { cv.morphologyEx(mask,mask,cv.MORPH_CLOSE,kernel); } finally { kernel.delete(); }
    return mask;
  } finally { src.delete(); gray.delete(); }
}
function inpaint(cv,imageData,mask) {
  const src=cv.matFromImageData(imageData), dst=new cv.Mat();
  try {
    cv.inpaint(src,mask,dst,3,cv.INPAINT_TELEA);
    return new ImageData(new Uint8ClampedArray(dst.data),dst.cols,dst.rows);
  } finally { src.delete(); dst.delete(); mask.delete(); }
}
/**
 * Retorna um bitmap novo e preserva dimensões. A máscara é calculada dentro de
 * cada caixa OCR; LaMa fica desativado até validar publicamente a assinatura do modelo.
 */
export async function cleanPage(bitmap,regions,useLaMa=false) {
  const w=bitmap.width,h=bitmap.height;
  const canvas=new OffscreenCanvas(w,h),ctx=canvas.getContext("2d",{willReadFrequently:true});
  ctx.drawImage(bitmap,0,0); bitmap.close?.();
  if (!regions?.length) {
    const result=await createImageBitmap(canvas);
    canvas.width=canvas.height=0;
    return result;
  }
  const cv=await ensureOpenCV();
  for (const r of regions) {
    const b=r.bbox||{};
    const x0=Math.max(0,Math.floor(b.x0)-3), y0=Math.max(0,Math.floor(b.y0)-3);
    const x1=Math.min(w,Math.ceil(b.x1)+3), y1=Math.min(h,Math.ceil(b.y1)+3);
    const rw=x1-x0,rh=y1-y0;
    if(rw<5||rh<5)continue;
    const data=ctx.getImageData(x0,y0,rw,rh);
    const mask=makeMask(cv,data);
    const cleaned=inpaint(cv,data,mask);
    ctx.putImageData(cleaned,x0,y0);
  }
  const result=await createImageBitmap(canvas);
  canvas.width=canvas.height=0;
  return result;
}
