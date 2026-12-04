// workers/detector.worker.js — detecção de balões e textos via ONNX Runtime Web.
// Modelo: ogkalu/comic-text-and-bubble-detector (RT-DETR-v2 r50vd, int8).
// Classes: 0=bubble, 1=text_bubble, 2=text_free.
//
// Worker CLÁSSICO (importScripts), porque o ort.min.js UMD não pode ser
// importado como módulo em todos os navegadores — e assim o mesmo arquivo
// funciona com new Worker(url) sem {type:"module"}.
//
// Correções:
//  • numThreads = 1 (GitHub Pages não define COOP/COEP, então sem SAB);
//  • heartbeat {"type":"tick"} para o watchdog do pipeline;
//  • o bitmap recebido é sempre fechado (antes vazava em caminhos de erro);
//  • origem das caixas padronizada em xyxy (a ordem ambígua do export antigo
//    gerava caixas invertidas/deslocadas);
//  • "cancel" aborta a sessão de detecção atual.

importScripts("../models/models.config.classic.js");

const { MODELS, CDNS } = self.MODELS_CONFIG;

let ort = null;
let session = null;
let creating = null;
let cancelled = false;

function postError(err) {
  postMessage({ type: "error", message: String((err && err.message) || err) });
}

async function loadOrt() {
  if (ort) return ort;
  // Worker clássico: o bundle UMD entra por importScripts (mais compatível que
  // import() dinâmico). Se nenhum arquivo UMD existir, ainda tentamos o ESM.
  if (!self.ort) {
    for (const file of ["ort.min.js", "ort.all.min.js", "ort.webgpu.min.js"]) {
      try {
        importScripts(CDNS.ortDist + file);
        if (self.ort) break;
      } catch (err) {
        postMessage({ type: "tick", warning: "Falha ao carregar " + file + ": " + (err.message || err) });
      }
    }
  }
  ort = self.ort || (await import(/* @vite-ignore */ CDNS.ortDist + "ort.min.mjs"));
  if (!ort) throw new Error("ONNX Runtime Web não pôde ser carregado (CDN bloqueada?).");
  ort.env.wasm.wasmPaths = CDNS.ortDist;
  ort.env.wasm.numThreads = 1; // GitHub Pages não define COOP_COEP → sem SharedArrayBuffer
  if (ort.env.wasm.proxy === true) ort.env.wasm.proxy = false;
  return ort;
}

async function createSession(preferGPU) {
  if (session) return session;
  if (creating) return creating;
  creating = (async () => {
    await loadOrt();
    const attempts = preferGPU
      ? [{ executionProviders: ["webgpu"], graphOptimizationLevel: "all" }, { executionProviders: ["wasm"], graphOptimizationLevel: "all" }]
      : [{ executionProviders: ["wasm"], graphOptimizationLevel: "all" }];
    let lastErr = null;
    for (const opts of attempts) {
      try {
        postMessage({ type: "tick", phase: "session", ep: opts.executionProviders[0] });
        session = await ort.InferenceSession.create(MODELS.detector.url, opts);
        return session;
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error("Não foi possível criar a sessão ONNX do detector");
  })().catch(err => { creating = null; throw err; });
  creating = creating.finally(() => { creating = null; });
  return creating;
}

/** Letterbox para 640×640 e tensor NCHW float32 0–1. */
function letterbox(source, size) {
  const scale = Math.min(size / source.width, size / source.height);
  const nw = Math.max(1, Math.round(source.width * scale));
  const nh = Math.max(1, Math.round(source.height * scale));
  const padX = Math.floor((size - nw) / 2);
  const padY = Math.floor((size - nh) / 2);
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext("2d", { willReadFrequently: true, alpha: false });
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(source, padX, padY, nw, nh);
  const d = ctx.getImageData(0, 0, size, size).data;
  canvas.width = canvas.height = 0;
  const plane = size * size;
  const data = new Float32Array(3 * plane);
  for (let p = 0, i = 0; p < plane; p++, i += 4) {
    data[p] = d[i] / 255;
    data[p + plane] = d[i + 1] / 255;
    data[p + plane * 2] = d[i + 2] / 255;
  }
  return new ort.Tensor("float32", data, [1, 3, size, size]);
}

/**
 * Converte saídas do RT-DETR para caixas em pixels da imagem ORIGINAL.
 * A imagem enviada já vem reduzida pelo pipeline (≤1280 px); devolvemos as
 * caixas no sistema da imagem recebida e o pipeline reescala para a página.
 */
function decode(results, origW, origH, inputSize, threshold) {
  const entries = Object.entries(results);
  const byName = pattern => entries.find(([name]) => pattern.test(name))?.[1];

  const labels = byName(/label|class_id|classes/i);
  const scores = byName(/score|prob/i);
  const boxes =
    byName(/box|bbox|cx|xy/i) || entries.find(([, t]) => t?.dims?.at(-1) === 4)?.[1];

  // Caminho 1: RT-DETR pós-processado → boxes [N,4] xyxy + labels + scores.
  if (boxes?.data && labels?.data && scores?.data) {
    const count = Math.min(labels.data.length, scores.data.length, Math.floor(boxes.data.length / 4));
    return finish(boxes.data, count, origW, origH, inputSize, threshold, i => ({
      label: MODELS.detector.labels[Number(labels.data[i])] || "bubble",
      score: Number(scores.data[i]),
    }));
  }

  // Caminho 2: tensor concatenado [x0,y0,x1,y1,classes...] ou [cx,cy,w,h,classes...].
  // O nome pode ser "output", "logits" etc.; aceita [N,6] e [1,N,6].
  const combined = entries.find(([, t]) => {
    const d = t?.dims;
    return Array.isArray(d) && d.length >= 2 && d[d.length - 1] >= 5 && t?.data;
  })?.[1];
  if (combined) {
    const dim = combined.dims[combined.dims.length - 1];
    const q = combined.dims[combined.dims.length - 2];
    const out = [];
    for (let i = 0; i < q; i++) {
      const base = i * dim;
      let best = 0, bestScore = -Infinity;
      for (let c = 4; c < dim; c++) {
        const raw = Number(combined.data[base + c]);
        const s = raw >= 0 && raw <= 1 ? raw : 1 / (1 + Math.exp(-raw));
        if (s > bestScore) { bestScore = s; best = c - 4; }
      }
      if (!Number.isFinite(bestScore) || bestScore < threshold) continue;
      const b = normalizeBox(
        [combined.data[base], combined.data[base + 1], combined.data[base + 2], combined.data[base + 3]],
        origW, origH, inputSize
      );
      if (b) out.push({ label: MODELS.detector.labels[best] || "bubble", score: bestScore, bbox: b });
    }
    return out;
  }
  return [];
}

function finish(data, count, origW, origH, inputSize, threshold, meta) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const score = Number(meta(i).score);
    const label = meta(i).label;
    if (!Number.isFinite(score) || score < threshold) continue;
    const k = i * 4;
    const b = normalizeBox([data[k], data[k + 1], data[k + 2], data[k + 3]], origW, origH, inputSize);
    if (b) out.push({ label, score, bbox: b });
  }
  return out;
}

/**
 * Normaliza e desfaz o letterbox. Aceita coordenadas 0–1 ou 0–inputSize.
 * [x0,y0,x1,y1] e [cx,cy,w,h] são distinguidos pela relação entre os valores.
 */
function normalizeBox(raw, origW, origH, inputSize) {
  let v = raw.map(Number);
  if (!v.every(Number.isFinite)) return null;
  const looksNormalized = Math.max(...v.map(Math.abs)) <= 1.5;
  if (looksNormalized) v = v.map(x => x * inputSize);

  let [a, b, c, d] = v;
  const looksLikeCxCy = (c < a) || (d < b);
  let x0, y0, x1, y1;
  if (looksLikeCxCy) { // cx,cy,w,h
    x0 = a - c / 2; y0 = b - d / 2; x1 = a + c / 2; y1 = b + d / 2;
  } else { // x0,y0,x1,y1
    x0 = Math.min(a, c); y0 = Math.min(b, d); x1 = Math.max(a, c); y1 = Math.max(b, d);
  }

  const scale = Math.min(inputSize / origW, inputSize / origH);
  const padX = (inputSize - origW * scale) / 2;
  const padY = (inputSize - origH * scale) / 2;
  const bx0 = (x0 - padX) / scale, by0 = (y0 - padY) / scale;
  const bx1 = (x1 - padX) / scale, by1 = (y1 - padY) / scale;

  const bbox = {
    x0: Math.max(0, Math.min(origW, bx0)),
    y0: Math.max(0, Math.min(origH, by0)),
    x1: Math.max(0, Math.min(origW, bx1)),
    y1: Math.max(0, Math.min(origH, by1)),
  };
  if (!Number.isFinite(bbox.x0) || !Number.isFinite(bbox.y0) || !Number.isFinite(bbox.x1) || !Number.isFinite(bbox.y1)) return null;
  const w = bbox.x1 - bbox.x0, h = bbox.y1 - bbox.y0;
  if (w < 6 || h < 6) return null;
  if (w * h > origW * origH * 0.95) return null; // caixa absurda (página inteira)
  return bbox;
}

async function handleDetect(d) {
  cancelled = false;
  const bitmap = d.bitmap;
  try {
    const s = await createSession(Boolean(d.preferGPU));
    postMessage({ type: "tick", phase: "detect" });
    const inputSize = MODELS.detector.inputSize;
    const tensor = letterbox(bitmap, inputSize);
    const origW = d.width || bitmap.width;
    const origH = d.height || bitmap.height;

    const feeds = {};
    for (const name of s.inputNames) {
      if (/orig_target_sizes|orig_size/i.test(name)) {
        feeds[name] = new ort.Tensor("int64", BigInt64Array.from([BigInt(inputSize), BigInt(inputSize)]), [1, 2]);
      } else if (/im_shape|scale_factor/i.test(name)) {
        if (/scale_factor/i.test(name)) {
          const sc = Math.min(inputSize / origW, inputSize / origH);
          feeds[name] = new ort.Tensor("float32", Float32Array.from([sc, sc]), [1, 2]);
        } else {
          feeds[name] = new ort.Tensor("float32", Float32Array.from([inputSize, inputSize]), [1, 2]);
        }
      } else {
        feeds[name] = tensor;
      }
    }
    if (!Object.values(feeds).includes(tensor)) feeds[s.inputNames[0]] = tensor;

    const results = await s.run(feeds);
    if (cancelled) { postMessage({ type: "cancelled" }); return; }
    tensor.data = null; // libera o buffer do tensor de entrada
    const detections = decode(results, origW, origH, inputSize, d.scoreThreshold ?? 0.35);
    postMessage({ type: "detections", detections });
  } finally {
    try { bitmap.close?.(); } catch {}
  }
}

onmessage = async e => {
  const d = e.data || {};
  try {
    if (d.type === "init") {
      await createSession(Boolean(d.preferGPU));
      postMessage({ type: "ready" });
      return;
    }
    if (d.type === "cancel") { cancelled = true; return; }
    if (d.type === "detect") { await handleDetect(d); return; }
  } catch (err) {
    postError(err);
  }
};
