// workers/translator.worker.js — tradução EN→PT-BR local com Transformers.js v3.
// Modelo: OptimaMT/en-pt (pesos OPUS-MT en-ROMANCE da Universidade de Helsinki, CC BY 4.0).
// Cada frase recebe o prefixo ">>pt_br<<" (variante de português brasileiro).
// O cache dos pesos é feito pelo próprio Transformers.js (Cache API interna do navegador).

import { MODELS, CDNS } from "../models/models.config.js";

let translator = null;

async function getTranslator(device) {
  if (translator) return translator;
  const mod = await import(CDNS.transformers);
  mod.env.allowLocalModels = false;
  mod.env.useBrowserCache = true;
  mod.env.useFS = false;
  const opts = {
    dtype: MODELS.translator.dtype,
    progress_callback: p => {
      if (p.status === "progress" && p.file && p.progress != null) {
        postMessage({ type: "download", file: p.file, progress: p.progress });
      }
    },
  };
  if (device === "webgpu") {
    try {
      translator = await mod.pipeline(MODELS.translator.task, MODELS.translator.id, { ...opts, device: "webgpu" });
    } catch {
      translator = null; // sem WebGPU utilizável → WASM
    }
  }
  if (!translator) translator = await mod.pipeline(MODELS.translator.task, MODELS.translator.id, opts);
  return translator;
}

async function translateBatch(texts) {
  const out = [];
  for (const t of texts) {
    const [r] = await translator(MODELS.translator.prefix + " " + t, { max_new_tokens: 180 });
    let txt = (r?.translation_text || "").trim();
    txt = txt.replace(/^>>\s*pt_br\s*<<\s*/i, "").trim(); // alguns exports dividem o token
    out.push(txt);
  }
  return out;
}

onmessage = async e => {
  const { type, texts, device } = e.data;
  try {
    if (type === "init") { await getTranslator(device); postMessage({ type: "ready" }); return; }
    if (type === "translate") {
      const translations = await translateBatch(texts || []);
      postMessage({ type: "translations", translations });
      return;
    }
  } catch (err) {
    postMessage({ type: "error", message: err.message || String(err) });
  }
};
