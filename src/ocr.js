// src/ocr.js — OCR com Tesseract.js restrito às regiões detectadas.
//
// Correções em relação à versão anterior:
//  • corePath/langPath coerentes com a versão 5.x (evita o 404 de tessdata);
//  • progresso real (fração + rótulo) em vez de sempre 0;
//  • cancelamento verificado entre regiões e pausa respeitada;
//  • timeout por região: uma imagem problemática não pendura o processamento;
//  • o recorte é descartado (canvas zerado + blob liberado) após cada região.
//  • filtro de ruído menos rígido: aceita "OK", "?!", "AH!" (antes sumiam).

import { CDNS } from "../models/models.config.js";
import { loadGlobal } from "./libload.js";

let worker = null;
let workerPromise = null;
let currentLogger = null;

async function ensureTesseract() {
  return loadGlobal(CDNS.tesseract, "Tesseract");
}

export async function getOcrWorker(onProgress) {
  currentLogger = onProgress || null;
  if (worker) return worker;
  if (!workerPromise) {
    workerPromise = (async () => {
      const TesseractLib = await ensureTesseract();
      const w = await TesseractLib.createWorker(CDNS.tesseractLang, 1, {
        workerPath: CDNS.tesseract.replace(/tesseract\.min\.js$/, "worker.min.js"),
        corePath: CDNS.tesseractCore,
        langPath: CDNS.tesseractLangPath,
        cacheMethod: "write",
        logger: m => { currentLogger?.(m); },
        errorHandler: e => console.warn("[MangaTradutor] OCR:", e?.message || e),
      });
      // PSM 6 = bloco de texto uniforme: melhor para recortes de balão que o PSM 3.
      await w.setParameters({
        tessedit_pageseg_mode: "6",
        preserve_interword_spaces: "1",
      });
      worker = w;
      return w;
    })().catch(err => { workerPromise = null; throw err; });
  }
  return workerPromise;
}

export async function terminateOcr() {
  const w = worker;
  worker = null;
  workerPromise = null;
  if (w) { try { await w.terminate(); } catch {} }
}

const TIMEOUT_REGION = 45000;

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`OCR sem resposta em ${Math.round(ms / 1000)}s (${label})`)), ms);
    promise.then(v => { clearTimeout(timer); resolve(v); }, e => { clearTimeout(timer); reject(e); });
  });
}

/** Recorta a região (ampliando recortes pequenos) e roda o OCR só nela. */
export async function ocrRegion(bitmap, bbox, onProgress) {
  const x0 = Math.max(0, Math.floor(bbox.x0));
  const y0 = Math.max(0, Math.floor(bbox.y0));
  const x1 = Math.min(bitmap.width, Math.ceil(bbox.x1));
  const y1 = Math.min(bitmap.height, Math.ceil(bbox.y1));
  const w = x1 - x0, h = y1 - y0;
  if (w < 4 || h < 4) return { text: "", confidence: 0 };

  const upscale = h < 56 ? 2 : 1;
  const canvas = new OffscreenCanvas(Math.max(1, w * upscale), Math.max(1, h * upscale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true, alpha: false });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, x0, y0, w, h, 0, 0, canvas.width, canvas.height);

  let blob = null;
  try {
    blob = await canvas.convertToBlob({ type: "image/png" });
    const w_ = await getOcrWorker(onProgress);
    const { data } = await withTimeout(w_.recognize(blob), TIMEOUT_REGION, `${w}x${h}px`);
    return {
      text: (data?.text || "").replace(/\s+/g, " ").trim(),
      confidence: Number(data?.confidence) || 0,
    };
  } finally {
    canvas.width = canvas.height = 0;
    blob = null;
  }
}

/** Aceita qualquer trecho com pelo menos 2 caracteres "de texto". */
function looksLikeText(text) {
  if (!text) return false;
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length < 2) return false;
  return /[A-Za-zÀ-ÿ]{2}/.test(clean) || /[0-9]/.test(clean) || /[!?]{2,}/.test(clean);
}

/**
 * OCR por região, em série, com cancelamento, pausa e filtro de ruído.
 * Devolve [{ bbox, text, confidence }].
 */
export async function ocrRegions(bitmap, regions, options = {}) {
  const { shouldCancel = () => false, waitIfPaused = async () => {}, onProgress = () => {} } = options;
  const out = [];
  const total = regions.length;
  for (let i = 0; i < total; i++) {
    await waitIfPaused();
    if (shouldCancel()) throw new Error("cancelled");
    const r = regions[i];
    let result = { text: "", confidence: 0 };
    try {
      result = await ocrRegion(bitmap, r.bbox, () => {});
    } catch (err) {
      if (err.message === "cancelled") throw err;
      // Uma região ilegível não invalida a página.
      console.warn("[MangaTradutor] OCR da região falhou:", err.message || err);
    }
    if (looksLikeText(result.text)) out.push({ bbox: r.bbox, text: result.text, confidence: result.confidence });
    onProgress((i + 1) / total, `OCR: região ${i + 1}/${total}`);
    await new Promise(res => setTimeout(res, 0)); // devolve o controle ao navegador
  }
  return out;
}
