// src/pdfio.js — leitura do PDF com PDF.js, renderização página a página
// e fatiamento em lotes para não estourar a memória.

import { CDNS } from "../models/models.config.js";

let pdfjsReady = null;
function ensurePdfjs() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  if (!pdfjsReady) {
    pdfjsReady = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = CDNS.pdfjs;
      s.onload = () => resolve(window.pdfjsLib);
      s.onerror = () => reject(new Error("Falha ao carregar PDF.js"));
      document.head.append(s);
    });
  }
  return pdfjsReady;
}

export async function loadPdf(file) {
  const pdfjs = await ensurePdfjs();
  pdfjs.GlobalWorkerOptions.workerSrc = CDNS.pdfjsWorker;
  const data = await file.arrayBuffer();
  const task = pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: true });
  try { return await task.promise; }
  catch (error) { task.destroy?.(); throw new Error("Não foi possível abrir o PDF: " + (error.message || error)); }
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
 * Renderiza UMA página em ImageBitmap na escala pedida.
 * O chamador é responsável por chamar bitmap.close() após o uso.
 */
export async function renderPageToBitmap(pdf, n, scale) {
  const page = await pdf.getPage(n);
  const viewport = page.getViewport({ scale });
  const canvas = new OffscreenCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  const ctx = canvas.getContext("2d", { willReadFrequently: false });
  try {
    await page.render({ canvasContext: ctx, viewport }).promise;
    const bitmap = await createImageBitmap(canvas);
    const width = bitmap.width, height = bitmap.height;
    return { bitmap, width, height };
  } finally {
    canvas.width = canvas.height = 0;
    page.cleanup();
  }
}

/** Heurística simples de página em branco (proporção de pixels não-brancos). */
export async function isBlank(bitmap, threshold = 0.995) {
  const c = new OffscreenCanvas(160, 160);
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, 160, 160);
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
