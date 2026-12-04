// workers/translator.worker.js — tradução EN→PT-BR local com Transformers.js v3.
// Modelo: OptimaMT/en-pt (pesos OPUS-MT en-ROMANCE, CC BY 4.0), prefixo ">>pt_br<<".
//
// Correções de estabilidade:
//  • heartbeat {"type":"tick"} a cada etapa, para o watchdog do pipeline saber
//    que o worker está vivo (antes, a tela ficava parada sem explicação);
//  • WebGPU só é usado se o dispositivo realmente aceitar; se falhar em
//    qualquer momento, cai para WASM e recarrega o modelo;
//  • uma frase problemática não pendura a fila: timeout por frase devolve o
//    texto original e avisa o pipeline ({"type":"stuck"} quando é definitivo);
//  • cancelamento entre frases.

import { MODELS, CDNS } from "../models/models.config.js";

let translator = null;
let loading = null;
let device = "wasm";
let cancelled = false;
let busy = false;

const PER_SENTENCE_TIMEOUT = 60000;

function tick(extra) {
  postMessage({ type: "tick", ...(extra || {}) });
}

async function buildPipeline(useDevice) {
  const mod = await import(/* @vite-ignore */ CDNS.transformers);
  mod.env.allowLocalModels = false;
  mod.env.useBrowserCache = true;
  mod.env.useFS = false;
  if (mod.env.backends?.onnx?.wasm) mod.env.backends.onnx.wasm.numThreads = 1; // GitHub Pages não tem SAB

  const opts = {
    dtype: MODELS.translator.dtype,
    progress_callback: p => {
      if (p.status === "progress" && p.file) {
        postMessage({ type: "download", file: p.file, progress: p.progress ?? 0 });
      } else if (p.status === "done" || p.status === "ready") {
        tick({ status: p.status });
      }
    },
  };
  if (useDevice === "webgpu") {
    return mod.pipeline(MODELS.translator.task, MODELS.translator.id, { ...opts, device: "webgpu" });
  }
  return mod.pipeline(MODELS.translator.task, MODELS.translator.id, opts);
}

async function getTranslator(requestedDevice = "wasm") {
  if (translator) return translator;
  if (loading) return loading;
  loading = (async () => {
    device = requestedDevice;
    if (requestedDevice === "webgpu") {
      try {
        translator = await buildPipeline("webgpu");
        tick({ device: "webgpu" });
        return translator;
      } catch (err) {
        postMessage({ type: "tick", warning: "WebGPU indisponível para tradução: " + (err.message || err) });
        translator = null;
        device = "wasm";
      }
    }
    translator = await buildPipeline("wasm");
    tick({ device: "wasm" });
    return translator;
  })().catch(err => { loading = null; throw err; });
  return loading;
}

function translateOne(text) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), PER_SENTENCE_TIMEOUT);
    Promise.resolve(translator(MODELS.translator.prefix + " " + text, { max_new_tokens: 160 }))
      .then(res => {
        clearTimeout(timer);
        resolve(res);
      }, err => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

async function translateBatch(texts, requestedDevice) {
  await getTranslator(requestedDevice);
  const out = [];
  for (const original of texts) {
    if (cancelled) throw new Error("cancelled");
    tick({ translating: out.length + 1, total: texts.length });
    try {
      const res = await translateOne(original);
      const first = Array.isArray(res) ? res[0] : res;
      let txt = String(first?.translation_text || "").trim();
      txt = txt.replace(/^>>\s*pt_br\s*<<\s*/i, "").trim();
      out.push(txt || original);
    } catch (err) {
      if (err.message === "cancelled") throw err;
      // Frase que estourou o tempo: mantém o original e sinaliza que o modelo
      // pode estar em apuros (o pipeline pode reiniciar o worker).
      out.push(original);
      if (err.message === "timeout") postMessage({ type: "stuck", message: "Tradução excedeu 60s numa frase" });
      else postMessage({ type: "tick", warning: "Falha ao traduzir uma frase: " + (err.message || err) });
    }
  }
  return out;
}

onmessage = async e => {
  const { type, texts, device: requestedDevice } = e.data || {};
  try {
    if (type === "cancel") { cancelled = true; return; }
    if (type === "init") {
      cancelled = false;
      await getTranslator(requestedDevice || "wasm");
      postMessage({ type: "ready", device });
      return;
    }
    if (type === "translate") {
      if (busy) { postMessage({ type: "error", message: "Tradução já em andamento no worker" }); return; }
      busy = true;
      cancelled = false;
      try {
        const translations = await translateBatch(texts || [], requestedDevice || device);
        postMessage({ type: "translations", translations });
      } finally {
        busy = false;
      }
      return;
    }
  } catch (err) {
    busy = false;
    postMessage({ type: "error", message: (err && err.message) || String(err) });
  }
};
