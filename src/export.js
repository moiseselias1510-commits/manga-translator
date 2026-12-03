import { CDNS } from "../models/models.config.js";
import { loadGlobal } from "./libload.js";
export async function buildPdf(pages,onProgress,range=null) {
  const jspdf=await loadGlobal(CDNS.jspdf,"jspdf");
  const JsPDF=jspdf.jsPDF;
  if(!JsPDF)throw new Error("jsPDF não foi carregado corretamente.");
  if(range && (range[0]<1||range[1]<range[0]))throw new Error("Intervalo de páginas inválido.");
  const selected=pages.filter(p=>p.finalBlob&&(!range||(p.n>=range[0]&&p.n<=range[1]))).sort((a,b)=>a.n-b.n);
  if(!selected.length)throw new Error("Nenhuma página pronta dentro do intervalo.");
  let doc=null;
  for(let i=0;i<selected.length;i++){
    const p=selected[i],w=p.width,h=p.height;
    const orientation=w>h?"landscape":"portrait";
    if(!doc)doc=new JsPDF({orientation,unit:"px",format:[w,h],hotfixes:["px_scaling"],compress:true});
    else doc.addPage([w,h],orientation);
    const bitmap=await createImageBitmap(p.finalBlob);
    const canvas=document.createElement("canvas");canvas.width=w;canvas.height=h;
    canvas.getContext("2d").drawImage(bitmap,0,0,w,h);bitmap.close?.();
    doc.addImage(canvas.toDataURL("image/jpeg",.9),"JPEG",0,0,w,h,undefined,"FAST");
    canvas.width=canvas.height=0;
    onProgress?.(i+1,selected.length);
    await new Promise(r=>setTimeout(r,0));
  }
  return doc;
}
export function savePdf(doc,name="manga-traduzido-ptbr.pdf"){doc.save(name);}
 
