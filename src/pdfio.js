// src/pdfio.js — leitura do PDF com PDF.js, renderização página a página
// com teto de pixels e redução auxiliar para o detector.

import { CDNS, LIMITS } from "../models/models.config.js";

let pdfjsReady = null;
function ensurePdfjs() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  if (!pdfjsReady) {
    pdfjsReady = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = CDNS.pdfjs;
      s.onload = () => (window.pdfjsLib ? resolve(window.pdfjsLib) : reject(new Error("PDF.js carregou mas não expôs pdfjsLib")));
      s.onerror = () => { pdfjsReady = null; reject(new Error("Falha ao carregar PDF.js")); };
      document.head.append(s);
    });
  }
  return pdfjsReady;
}

export async function loadPdf(file) {
  const pdfjs = await ensurePdfjs();
  pdfjs.GlobalWorkerOptions.workerSrc = CDNS.pdfjsWorker;
  const data = await file.arrayBuffer();
  // O PDF fica em memória durante todo o processamento; por isso o teto de
  // pixels por página em renderPageToBitmap() é importante.
  const task = pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: true });
  try {
    return await task.promise;
  } catch (error) {
    task.destroy?.();
    throw new Error("Não foi possível abrir o PDF: " + (error.message || error));
  }
}

/** Gerador de lotes de números de página [1..numPages]. */
export function* pageBatches(numPages, batchSize) {
  for (let start = 1; start <= numPages; start += batchSize) {
    const batch = [];
    for (let n = start; n <= Math.min(numPages, start + batchSize - 1); n++) batch.push(n);
    yield batch;
  }
}

/**
 * Escala efetiva da página: respeita a escolha do usuário, mas reduz se o
 * resultado passar de LIMITS.maxPagePixels (evita travar com PDFs enormes).
 */
export function effectiveScale(page, requested) {
  const base = page.getViewport({ scale: 1 });
  const requestedPixels = base.width * base.height * requested * requested;
  if (requestedPixels <= LIMITS.maxPagePixels) return { scale: requested, clamped: false };
  const scale = Math.sqrt(LIMITS.maxPagePixels / (base.width * base.height));
  return { scale, clamped: true };
}

/**
 * Renderiza UMA página em ImageBitmap.
 * Devolve { bitmap, width, height, scale, clamped }.
 * O chamador é responsável por bitmap.close() após o uso.
 */
export async function renderPageToBitmap(pdf, n, scale) {
  const page = await pdf.getPage(n);
  let canvas = null, ctx = null;
  try {
    const { scale: chosen, clamped } = effectiveScale(page, scale);
    const viewport = page.getViewport({ scale: chosen });
    canvas = new OffscreenCanvas(Math.max(1, Math.ceil(viewport.width)), Math.max(1, Math.ceil(viewport.height)));
    ctx = canvas.getContext("2d", { willReadFrequently: false, alpha: false });
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport, intent: "display" }).promise;
    const bitmap = await createImageBitmap(canvas);
    return { bitmap, width: bitmap.width, height: bitmap.height, scale: chosen, clamped };
  } finally {
    if (canvas) canvas.width = canvas.height = 0;
    page.cleanup();
  }
}

/**
 * Cria uma cópia reduzida do bitmap (usada pelo detector, que só precisa de
 * 640 px). Reduz memória e o custo de transferência entre threads.
 * Não fecha o bitmap original.
 */
export async function downscaleBitmap(bitmap, maxSide) {
  const { width: w, height: h } = bitmap;
  const k = Math.min(1, maxSide / Math.max(w, h));
  if (k >= 0.999) {
    return { bitmap: await createImageBitmap(bitmap), scaleX: 1, scaleY: 1 };
  }
  const dw = Math.max(1, Math.round(w * k));
  const dh = Math.max(1, Math.round(h * k));
  const canvas = new OffscreenCanvas(dw, dh);
  const ctx = canvas.getContext("2d", { alpha: false });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, dw, dh);
  ctx.drawImage(bitmap, 0, 0, dw, dh);
  const out = await createImageBitmap(canvas);
  canvas.width = canvas.height = 0;
  return { bitmap: out, scaleX: dw / w, scaleY: dh / h };
}

/** Heurística simples de página em branco (proporção de pixels não-brancos). */
export async function isBlank(bitmap, threshold = 0.995) {
  const c = new OffscreenCanvas(160, 160);
  const ctx = c.getContext("2d", { willReadFrequently: true, alpha: false });
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, 160, 160);
  ctx.drawImage(bitmap, 0, 0, 160, 160);
  const { data } = ctx.getImageData(0, 0, 160, 160);
  let nonWhite = 0, total = 0;
  for (let i = 0; i < data.length; i += 4) {
    total++;
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    if (lum < 245) nonWhite++;
  }
  c.width = c.height = 0;
  return (nonWhite / Math.max(1, total)) < (1 - threshold);
}
