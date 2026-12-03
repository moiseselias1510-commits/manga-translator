// workers/detector.worker.js — detecção de balões e textos de quadrinhos via ONNX Runtime Web.
// Modelo: ogkalu/comic-text-and-bubble-detector (RT-DETR-v2 r50vd, int8, ~43 MB).
// Classes: 0=bubble, 1=text_bubble, 2=text_free (texto fora de balão / efeito sonoro).
// Worker de módulo: carrega ort.min.mjs (ESM) por import dinâmico.
// GitHub Pages não define COOP/COEP → sem SharedArrayBuffer; usa WASM puro ou WebGPU.

import { CDNS, MODELS } from "../models/models.config.js";

let ort = null, session = null;

async function loadOrt() {
  if (ort) return ort;
  ort = await import(CDNS.ortDist + "ort.min.mjs");
  ort.env.wasm.wasmPaths = CDNS.ortDist;
  return ort;
}

async function createSession(preferGPU) {
  if (session) return session;
  await loadOrt();
  const attempts = preferGPU
    ? [{ executionProviders: ["webgpu", "wasm"] }, { executionProviders: ["wasm"] }]
    : [{ executionProviders: ["wasm"] }];
  let lastErr;
  for (const o of attempts) {
    try { session = await ort.InferenceSession.create(MODELS.detector.url, o); return session; }
    catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("Não foi possível criar a sessão ONNX do detector");
}

/** Normaliza a página para 640×640 (letterbox) e gera tensor NCHW 0–1. */
function letterbox(source, size) {
  const scale = Math.min(size / source.width, size / source.height);
  const nw = Math.round(source.width * scale), nh = Math.round(source.height * scale);
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(source, (size - nw) / 2, (size - nh) / 2, nw, nh);
  const d = ctx.getImageData(0, 0, size, size).data;
  const data = new Float32Array(3 * size * size);
  const plane = size * size;
  for (let p = 0, i = 0; p < plane; p++, i += 4) {
    data[p] = d[i] / 255;
    data[p + plane] = d[i + 1] / 255;
    data[p + plane * 2] = d[i + 2] / 255;
  }
  canvas.width = canvas.height = 0;
  return { tensor: new ort.Tensor("float32", data, [1, 3, size, size]) };
}


function sigmoid(x) { return 1 / (1 + Math.exp(-x)); }
function mapBox(cx,cy,bw,bh,origW,origH,inputSize,normalized=true) {
  if (normalized) { cx*=inputSize; cy*=inputSize; bw*=inputSize; bh*=inputSize; }
  const scale=Math.min(inputSize/origW,inputSize/origH);
  const padX=(inputSize-origW*scale)/2, padY=(inputSize-origH*scale)/2;
  const x0=(cx-bw/2-padX)/scale, y0=(cy-bh/2-padY)/scale;
  const x1=(cx+bw/2-padX)/scale, y1=(cy+bh/2-padY)/scale;
  return {
    x0:Math.max(0,Math.min(origW,x0)),y0:Math.max(0,Math.min(origH,y0)),
    x1:Math.max(0,Math.min(origW,x1)),y1:Math.max(0,Math.min(origH,y1)),
  };
}
function decodeSeparate(boxes,logits,origW,origH,inputSize,threshold,probabilityScores=false) {
  const q=Math.min(boxes.dims[boxes.dims.length-2],logits.dims[logits.dims.length-2]);
  const nc=logits.dims[logits.dims.length-1], out=[];
  for(let i=0;i<q;i++){
    let best=0,bestScore=-Infinity;
    for(let c=0;c<nc;c++){
      const raw=logits.data[i*nc+c];
      const score=probabilityScores?raw:sigmoid(raw);
      if(score>bestScore){bestScore=score;best=c;}
    }
    if(bestScore<threshold)continue;
    const k=i*4;
    const cx=boxes.data[k],cy=boxes.data[k+1],bw=boxes.data[k+2],bh=boxes.data[k+3];
    const normalized=Math.max(Math.abs(cx),Math.abs(cy),Math.abs(bw),Math.abs(bh))<=1.5;
    const bbox=mapBox(cx,cy,bw,bh,origW,origH,inputSize,normalized);
    if(bbox.x1-bbox.x0<6||bbox.y1-bbox.y0<6)continue;
    out.push({label:MODELS.detector.labels[best]||"bubble",score:bestScore,bbox});
  }
  return out;
}
/** Compatibilidade com exports que concatenam [x0,y0,x1,y1,class scores]. */
function decodeCombined(output,origW,origH,inputSize,threshold) {
  if(!output?.dims||output.dims.length<2)throw new Error("Formato de saída do detector não reconhecido.");
  const q=output.dims[output.dims.length-2],dim=output.dims[output.dims.length-1];
  if(dim<5)throw new Error("Saída do detector sem caixas/classes reconhecíveis.");
  const out=[];
  for(let i=0;i<q;i++){
    const base=i*dim;let best=0,bestScore=0;
    for(let c=0;c<dim-4;c++){const raw=output.data[base+4+c];const score=(raw>=0&&raw<=1)?raw:sigmoid(raw);if(score>bestScore){bestScore=score;best=c;}}
    if(bestScore<threshold)continue;
    let x0=output.data[base],y0=output.data[base+1],x1=output.data[base+2],y1=output.data[base+3];
    const normalized=Math.max(Math.abs(x0),Math.abs(y0),Math.abs(x1),Math.abs(y1))<=1.5;
    if(normalized){x0*=inputSize;y0*=inputSize;x1*=inputSize;y1*=inputSize;}
    const scale=Math.min(inputSize/origW,inputSize/origH),padX=(inputSize-origW*scale)/2,padY=(inputSize-origH*scale)/2;
    const bbox={x0:Math.max(0,Math.min(origW,(x0-padX)/scale)),y0:Math.max(0,Math.min(origH,(y0-padY)/scale)),x1:Math.max(0,Math.min(origW,(x1-padX)/scale)),y1:Math.max(0,Math.min(origH,(y1-padY)/scale))};
    if(bbox.x1-bbox.x0>=6&&bbox.y1-bbox.y0>=6)out.push({label:MODELS.detector.labels[best]||"bubble",score:bestScore,bbox});
  }
  return out;
}
function decodeOutputs(results,origW,origH,inputSize,threshold) {
  const entries=Object.entries(results);
  const boxesEntry=entries.find(([name,t])=>/box/i.test(name)&&t?.dims?.at(-1)===4)
    ||entries.find(([name,t])=>t?.dims?.at(-1)===4);
  const logitsEntry=entries.find(([name,t])=>/logit|score|class/i.test(name)&&t!==boxesEntry?.[1])
    ||entries.find(([name,t])=>t!==boxesEntry?.[1]&&t?.dims?.at(-1)>=3);
  if(boxesEntry&&logitsEntry){
    return decodeSeparate(boxesEntry[1],logitsEntry[1],origW,origH,inputSize,threshold,/score|prob/i.test(logitsEntry[0]));
  }
  const combined=entries.find(([,t])=>t?.dims?.at(-1)>=5);
  if(combined)return decodeCombined(combined[1],origW,origH,inputSize,threshold);
  throw new Error("O modelo carregou, mas suas saídas ONNX não correspondem aos formatos esperados.");
}

/** Decodifica a saída pós-processada do RT-DETR: labels, boxes (xyxy) e scores. */
function decodeRtdetrOutputs(results, origW, origH, inputSize, threshold) {
  const entries = Object.entries(results);
  const find = (pattern) => entries.find(([name]) => pattern.test(name))?.[1];
  const boxes = find(/box/i);
  const labels = find(/label|class/i);
  const scores = find(/score/i);
  if (!boxes?.data || !labels?.data || !scores?.data) {
    // Mantém compatibilidade caso uma revisão do modelo exponha outro formato.
    return decodeOutputs(results, origW, origH, inputSize, threshold);
  }

  const count = Math.min(labels.data.length, scores.data.length, Math.floor(boxes.data.length / 4));
  const scale = Math.min(inputSize / origW, inputSize / origH);
  const padX = (inputSize - origW * scale) / 2;
  const padY = (inputSize - origH * scale) / 2;
  const out = [];
  for (let i = 0; i < count; i++) {
    const score = Number(scores.data[i]);
    const labelId = Number(labels.data[i]);
    if (!Number.isFinite(score) || score < threshold) continue;
    const k = i * 4;
    // A saída do RT-DETR é xyxy em pixels do target size informado.
    const x0 = (Number(boxes.data[k]) - padX) / scale;
    const y0 = (Number(boxes.data[k + 1]) - padY) / scale;
    const x1 = (Number(boxes.data[k + 2]) - padX) / scale;
    const y1 = (Number(boxes.data[k + 3]) - padY) / scale;
    const bbox = {
      x0: Math.max(0, Math.min(origW, x0)),
      y0: Math.max(0, Math.min(origH, y0)),
      x1: Math.max(0, Math.min(origW, x1)),
      y1: Math.max(0, Math.min(origH, y1)),
    };
    if (bbox.x1 - bbox.x0 < 6 || bbox.y1 - bbox.y0 < 6) continue;
    out.push({ label: MODELS.detector.labels[labelId] || "bubble", score, bbox });
  }
  return out;
}

onmessage = async e => {
  const { type, bitmap, width, height, scoreThreshold = 0.5, preferGPU } = e.data;
  try {
    if (type === "init") {
      await createSession(preferGPU);
      postMessage({ type: "ready" });
      return;
    }
    if (type === "detect") {
      const s = await createSession(preferGPU);
      const { tensor } = letterbox(bitmap, MODELS.detector.inputSize);

      // O export RT-DETR usado aqui exige DOIS inputs: a imagem e
      // orig_target_sizes (int64 [batch, 2]). Como a imagem enviada ao
      // modelo já foi redimensionada/letterboxed para 640x640, pedimos
      // as caixas no mesmo sistema de coordenadas 640x640. Depois
      // desfazemos o letterbox em mapPostprocessedBoxes().
      const inputSize = MODELS.detector.inputSize;
      const feeds = {};
      for (const inputName of s.inputNames) {
        if (/orig_target_sizes/i.test(inputName)) {
          feeds[inputName] = new ort.Tensor(
            "int64",
            BigInt64Array.from([BigInt(inputSize), BigInt(inputSize)]),
            [1, 2]
          );
        } else if (/images|pixel_values|input/i.test(inputName)) {
          feeds[inputName] = tensor;
        }
      }
      // Fallback para o primeiro input de imagem caso o nome seja diferente.
      if (!Object.values(feeds).includes(tensor)) feeds[s.inputNames[0]] = tensor;

      const results = await s.run(feeds);
      const detections = decodeRtdetrOutputs(results, width, height, inputSize, scoreThreshold);
      postMessage({ type: "detections", detections });
      bitmap.close?.();
      return;
    }
  } catch (err) {
    bitmap?.close?.();
    postMessage({ type: "error", message: err.message || String(err) });
  }
};
