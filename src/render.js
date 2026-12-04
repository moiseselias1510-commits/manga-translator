// src/render.js — composição final: texto traduzido desenhado sobre a página limpa.
// As fontes são do sistema (via canvas), então acentos (ç, ã, é, õ) são
// renderizados corretamente sem precisar embutir TTF.

import { fitFontSize, safeBox, luminance, readingOrder } from "./textfit.js";

const FONT_STACK = '"Comic Sans MS", "Segoe UI", "DejaVu Sans", Arial, sans-serif';

/** Cor do texto conforme o fundo ao redor da região (preto em fundo claro). */
export function pickInkColor(ctx, bbox) {
  const { x0, y0, x1, y1 } = bbox;
  const pts = [
    [x0, (y0 + y1) / 2], [x1, (y0 + y1) / 2],
    [(x0 + x1) / 2, y0], [(x0 + x1) / 2, y1],
  ];
  let sum = 0, n = 0;
  for (const [x, y] of pts) {
    const px = Math.max(0, Math.min(ctx.canvas.width - 1, Math.round(x)));
    const py = Math.max(0, Math.min(ctx.canvas.height - 1, Math.round(y)));
    const d = ctx.getImageData(px, py, 1, 1).data;
    sum += luminance(d[0], d[1], d[2]);
    n++;
  }
  return (sum / Math.max(1, n)) < 110 ? "#ffffff" : "#111111";
}

/** Desenha o texto dentro da caixa: fonte automática, quebra de linha, nunca vaza. */
export function drawRegionText(ctx, region) {
  const box = safeBox(region.bbox, ctx.canvas.width, ctx.canvas.height);
  const maxW = box.w * 0.92;
  const maxH = box.h * 0.9;
  const text = String(region.translation || "").trim();
  if (!text) return;

  const measure = (t, size) => {
    ctx.font = `600 ${size}px ${FONT_STACK}`;
    return ctx.measureText(t).width;
  };
  const { size, lines } = fitFontSize(text, measure, maxW, maxH, { start: Math.min(34, Math.max(8, box.h)) });
  if (!lines.length) return;

  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.w, box.h);
  ctx.clip(); // garante que nada escape da região, mesmo em casos extremos
  ctx.font = `600 ${size}px ${FONT_STACK}`;
  ctx.fillStyle = region.inkColor || "#111111";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const lh = size * 1.12;
  const startY = box.y + box.h / 2 - ((lines.length - 1) * lh) / 2;
  lines.forEach((line, i) => {
    if (line.trim()) ctx.fillText(line, box.x + box.w / 2, startY + i * lh, maxW);
  });
  ctx.restore();
}

/**
 * Página final = imagem limpa + textos traduzidos, na ordem de leitura.
 * O bitmap recebido é consumido (fechado).
 */
export async function composePage(bitmap, regions) {
  const width = bitmap.width, height = bitmap.height;
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true, alpha: false });
  try {
    ctx.drawImage(bitmap, 0, 0);
    try { bitmap.close?.(); } catch {}

    for (const r of readingOrder(regions || [], width)) {
      const text = String(r.translation || "").trim();
      if (!text) continue;
      const safe = { ...r, inkColor: pickInkColor(ctx, r.bbox) }; // não muta o objeto salvo
      drawRegionText(ctx, safe);
    }
    return await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
  } finally {
    canvas.width = canvas.height = 0;
  }
}

/** Versão "limpa" (sem texto) salva para permitir revisão sem reprocessar. */
export async function bitmapToJpegBlob(bitmap, quality = 0.9) {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  try {
    const ctx = canvas.getContext("2d", { alpha: false });
    ctx.drawImage(bitmap, 0, 0);
    try { bitmap.close?.(); } catch {}
    return await canvas.convertToBlob({ type: "image/jpeg", quality });
  } finally {
    canvas.width = canvas.height = 0;
  }
}

/** Re-renderiza a página a partir da imagem limpa (usado na revisão manual). */
export async function recomposeFromClean(cleanBlob, regions) {
  const bitmap = await createImageBitmap(cleanBlob);
  return composePage(bitmap, regions);
}
