import { loadPdf, pageBatches, renderPageToBitmap, isBlank } from "./pdfio.js";
import { ocrRegions } from "./ocr.js";
import { cleanPage } from "./inpaint.js";
import { composePage, bitmapToJpegBlob } from "./render.js";
import { saveJob, getJob, savePage, getPages, deleteJob } from "./idb.js";
import { TaskQueue } from "./queue.js";
import { readingOrder } from "./textfit.js";

export function fileFingerprint(file) {
  return [file.name,file.size,file.lastModified].join("::");
}
export class Pipeline {
  constructor(ui={}) {
    this.ui=ui; this.queue=new TaskQueue(); this.detector=null; this.translator=null;
    this.workerBase=new URL("../workers/",import.meta.url);
  }
  _makeWorker(name) {
    const worker=new Worker(new URL(name,this.workerBase),{type:"module"});
    worker.addEventListener("error",e=>this.ui.onError?.(`Worker ${name}: ${e.message||"erro inesperado"}`));
    return worker;
  }
  _initWorkers() {
    this.terminate();
    this.detector=this._makeWorker("detector.worker.js");
    this.translator=this._makeWorker("translator.worker.js");
  }
  _waitFor(worker,type,timeoutMs=600000) {
    return new Promise((resolve,reject)=>{
      const clean=()=>{clearTimeout(timer);worker.removeEventListener("message",onMsg);worker.removeEventListener("error",onErr);};
      const onMsg=e=>{
        if(e.data?.type==="download"){this.ui.onModelDownload?.(e.data);return;}
        if(e.data?.type===type){clean();resolve(e.data);}
        else if(e.data?.type==="error"){clean();reject(new Error(e.data.message||"Erro no worker"));}
      };
      const onErr=e=>{clean();reject(new Error(e.message||"Falha no worker"));};
      const timer=setTimeout(()=>{clean();reject(new Error("Tempo esgotado ao carregar ou executar o modelo"));},timeoutMs);
      worker.addEventListener("message",onMsg);worker.addEventListener("error",onErr);
    });
  }
  async prepare(device="wasm") {
    this._initWorkers();
    const detectorReady=this._waitFor(this.detector,"ready");
    const translatorReady=this._waitFor(this.translator,"ready");
    this.detector.postMessage({type:"init",preferGPU:device==="webgpu"});
    this.translator.postMessage({type:"init",device});
    try { await Promise.all([detectorReady,translatorReady]); }
    catch(e){this.terminate();throw e;}
  }
  terminate(){this.detector?.terminate();this.translator?.terminate();this.detector=this.translator=null;}
  pause(){this.queue.pause();}
  resume(){this.queue.resume();}
  cancel(){this.queue.cancel();}
  async _detect(bitmap) {
    const w=bitmap.width,h=bitmap.height;
    const wait=this._waitFor(this.detector,"detections",180000);
    this.detector.postMessage({type:"detect",bitmap,width:w,height:h,scoreThreshold:0.35},[bitmap]);
    return (await wait).detections||[];
  }
  async _translateAll(texts) {
    if(!texts.length)return [];
    const wait=this._waitFor(this.translator,"translations",300000);
    this.translator.postMessage({type:"translate",texts});
    return (await wait).translations||[];
  }
  async run({file,jobId,scale=2,batchSize=5,useSfx=false,useLaMa=false,resume=false}) {
    if(!file)throw new Error("Selecione um PDF.");
    const fingerprint=fileFingerprint(file);
    const existing=await getJob(jobId);
    if(resume) {
      if(!existing)throw new Error("Não encontrei o processamento para retomar.");
      if(existing.fingerprint!==fingerprint)throw new Error("O PDF selecionado não é o mesmo arquivo usado no processamento anterior.");
    } else {
      await deleteJob(jobId);
    }
    const pdf=await loadPdf(file), total=pdf.numPages;
    if(resume && existing.total!==total)throw new Error("O número de páginas do PDF não corresponde ao processamento salvo.");
    const pages=resume?await getPages(jobId):[];
    const alreadyDone=new Set(pages.map(p=>p.n));
    const job={
      ...(resume?existing:{}),id:jobId,fileName:file.name,fingerprint,total,scale,batchSize,useSfx,useLaMa,
      done:alreadyDone.size,createdAt:resume?existing.createdAt:Date.now(),updatedAt:Date.now()
    };
    await saveJob(job);
    this.queue=new TaskQueue();
    const failed=[];
    try {
      for(const batch of pageBatches(total,batchSize)){
        for(const n of batch){
          this.queue.throwIfCancelled();await this.queue.gate();
          if(alreadyDone.has(n)){this.ui.onProgress?.(alreadyDone.size,total,`Página ${n} já concluída`,"retomada");continue;}
          try {
            await this._processPage(pdf,n,total,job);
            alreadyDone.add(n);job.done=alreadyDone.size;job.updatedAt=Date.now();await saveJob(job);
            this.ui.onProgress?.(job.done,total,`Página ${n}/${total} concluída`,"concluída");
          } catch(err) {
            if(err.message==="cancelled")throw err;
            failed.push({page:n,message:err.message||String(err)});
            this.ui.onError?.(`Página ${n}: ${err.message||err}`);
          }
        }
        await new Promise(r=>setTimeout(r,0));
      }
      job.done=alreadyDone.size;job.failed=failed;job.finishedAt=failed.length===0&&job.done===total?Date.now():null;
      await saveJob(job);
      return {total,done:job.done,failed};
    } catch(err) {
      if(err.message==="cancelled"){job.done=alreadyDone.size;job.finishedAt=null;await saveJob(job);return {cancelled:true,total,done:job.done,failed};}
      throw err;
    } finally {
      try{await pdf.destroy();}catch{}
    }
  }
  async _processPage(pdf,n,total,job) {
    this.ui.onProgress?.(job.done,total,`Renderizando página ${n}/${total}`,"renderização");
    let {bitmap,width,height}=await renderPageToBitmap(pdf,n,job.scale);
    if(await isBlank(bitmap)){
      const blob=await bitmapToJpegBlob(bitmap);
      await savePage({jobId:job.id,n,finalBlob:blob,cleanBlob:blob,width,height,regions:[]});
      bitmap.close?.();this.ui.onPageDone?.(n,[]);return;
    }
    this.ui.onProgress?.(job.done,total,`Detectando balões: página ${n}/${total}`,"detecção");
    let detections;
    try{detections=await this._detect(bitmap);}catch(e){bitmap.close?.();throw e;}
    // A detecção pode não encontrar balões; a página original é preservada.
    const bitmapForOcr=(await renderPageToBitmap(pdf,n,job.scale)).bitmap;
    // "bubble" é a caixa do balão inteiro; "text_bubble" é a caixa do texto
    // dentro dele. OCR/limpeza usam somente as caixas de texto para não apagar
    // o contorno e o desenho do balão inteiro.
    const bubbleText=detections.filter(d=>d.label==="text_bubble").map(d=>d.bbox);
    const freeText=detections.filter(d=>d.label==="text_free").map(d=>d.bbox);
    const targets=job.useSfx?[...bubbleText,...freeText]:bubbleText;
    if(!targets.length){
      const blob=await bitmapToJpegBlob(bitmapForOcr);
      await savePage({jobId:job.id,n,finalBlob:blob,cleanBlob:blob,width,height,regions:[]});
      bitmapForOcr.close?.();this.ui.onPageDone?.(n,[]);return;
    }
    const ordered=readingOrder(targets.map(bbox=>({bbox})),width).map(r=>r.bbox);
    this.ui.onProgress?.(job.done,total,`OCR: página ${n}/${total}`,"OCR");
    let ocrList;
    try{ocrList=await ocrRegions(bitmapForOcr,ordered.map(bbox=>({bbox})),p=>this.ui.onOcrProgress?.(p));}
    catch(e){bitmapForOcr.close?.();throw e;}
    this.queue.throwIfCancelled();
    this.ui.onProgress?.(job.done,total,`Traduzindo ${ocrList.length} trecho(s)`,"tradução");
    let translations;
    try { translations=await this._translateAll(ocrList.map(r=>r.text)); }
    catch(error) { bitmapForOcr.close?.(); throw error; }
    this.queue.throwIfCancelled();
    const regions=ocrList.map((r,i)=>({...r,translation:translations[i]||""}));
    this.ui.onProgress?.(job.done,total,`Limpando página ${n}/${total}`,"limpeza");
    const cleanBitmap=await cleanPage(bitmapForOcr,regions,job.useLaMa,{
      shouldCancel:()=>this.queue.cancelled,
      waitIfPaused:()=>this.queue.gate(),
      onProgress:(current,count)=>this.ui.onProgress?.(
        job.done,total,`Limpando página ${n}/${total}: região ${current}/${count}`,"limpeza"
      ),
    });
    try {
      this.queue.throwIfCancelled();
      const cleanBlob=await bitmapToJpegBlob(cleanBitmap,.94);
      this.queue.throwIfCancelled();
      const finalBitmap=await createImageBitmap(cleanBlob);
      let finalBlob;
      try { finalBlob=await composePage(finalBitmap,regions); }
      catch(error) { finalBitmap.close?.(); throw error; }
      this.queue.throwIfCancelled();
      await savePage({jobId:job.id,n,finalBlob,cleanBlob,width,height,regions});
      this.ui.onPageDone?.(n,regions);
    } catch(error) {
      cleanBitmap.close?.();
      throw error;
    }
  }
  async resetJob(jobId){await deleteJob(jobId);}
}
