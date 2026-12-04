// src/ocr.js — OCR com Tesseract.js, restrito às regiões detectadas.
// Tesseract carregado sob demanda de models.config.js; regiões pequenas são
// ampliadas 2× antes do reconhecimento (melhora textos pequenos e estilizados).

import { CDNS } from "../models/models.config.js";
import { loadGlobal } from "./libload.js";

async function ensureTesseract() {
  return loadGlobal(CDNS.tesseract, "Tesseract");
}

let worker = null;
export async function getOcrWorker(onProgress) {
  const TesseractLib = await ensureTesseract();
  if (!worker) {
    worker = await TesseractLib.createWorker("eng", 1, {
      workerPath: CDNS.tesseract.replace(/tesseract\.min\.js$/, "worker.min.js"),
      corePath: CDNS.tesseractCore,
      langPath: "https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int/",
      logger: m => { if (onProgress) onProgress(m); },
      cacheMethod: "write", // permite reutilizar dados no cache do navegador
    });
    // PSM 6: bloco de texto uniforme — melhor para recortes de balões do que o PSM 3 padrão.
    await worker.setParameters({ tessedit_pageseg_mode: "6" });
  }
  return worker;
}

export async function terminateOcr() { if (worker) { await worker.terminate(); worker = null; } }

/** Recorta uma região do bitmap (ampliando se for pequena) e roda o OCR só nela. */
export async function ocrRegion(bitmap, bbox, onProgress) {
  const w = bbox.x1 - bbox.x0, h = bbox.y1 - bbox.y0;
  if (w < 4 || h < 4) return { text: "" };
  // Ampliação 2× em recortes pequenos melhora fontes pequenas/desenhadas à mão.
  const upscale = h < 48 ? 2 : 1;
  const c = new OffscreenCanvas(w * upscale, h * upscale);
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bitmap, bbox.x0, bbox.y0, w, h, 0, 0, c.width, c.height);
  const blob = await c.convertToBlob({ type: "image/png" });
  const w_ = await getOcrWorker(onProgress);
  const { data } = await w_.recognize(blob);
  c.width = c.height = 0;
  return { text: (data.text || "").replace(/\s+/g, " ").trim(), confidence: data.confidence };
}

/** OCR por região, em série, com filtro de ruído. */
export async function ocrRegions(bitmap, regions, onProgress) {
  const out = [];
  for (let i = 0; i < regions.length; i++) {
    const r = regions[i];
    const { text } = await ocrRegion(bitmap, r.bbox, m => {
      if (onProgress) onProgress(i / regions.length, `OCR: região ${i + 1}/${regions.length}`);
    });
    if (/[A-Za-z]{2}/.test(text)) out.push({ ...r, text });
  } 
  return out;
}
