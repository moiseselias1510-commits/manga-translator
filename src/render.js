// src/render.js — composição final: texto traduzido desenhado sobre a página limpa.

import { wrapText, fitFontSize, safeBox, luminance, readingOrder } from "./textfit.js";

/**
 * Cor do texto conforme o fundo ao redor da região na imagem JÁ LIMPA
 * (preto em fundo claro, branco em fundo escuro).
 */
export function pickInkColor(ctx, bbox) {
  const { x0, y0, x1, y1 } = bbox;
  const samples = [
    [x0, (y0 + y1) / 2], [x1, (y0 + y1) / 2],
    [(x0 + x1) / 2, y0], [(x0 + x1) / 2, y1],
  ];
  let sum = 0, n = 0;
  for (const [x, y] of samples) {
    const d = ctx.getImageData(
      Math.max(0, Math.min(ctx.canvas.width - 1, Math.round(x))),
      Math.max(0, Math.min(ctx.canvas.height - 1, Math.round(y))), 1, 1).data;
    sum += luminance(d[0], d[1], d[2]); n++;
  }
  return (sum / n) < 110 ? "#ffffff" : "#111111";
}

/**
 * Desenha o texto traduzido dentro dos limites da região.
 * Ajusta automaticamente tamanho da fonte, quebra de linha e alinhamento;
 * nunca ultrapassa os limites da caixa.
 */
export function drawRegionText(ctx, region) {
  const box = safeBox(region.bbox, ctx.canvas.width, ctx.canvas.height);
  const maxW = box.w * 0.92, maxH = box.h * 0.9;
  const measure = (t, size) => {
    ctx.font = `600 ${size}px "Comic Sans MS", "Segoe UI", Arial, sans-serif`;
    return ctx.measureText(t).width;
  };
  const { size, lines } = fitFontSize(region.translation, measure, maxW, maxH, { start: Math.min(34, box.h) });
  if (!lines.length) return;
  ctx.save();
  ctx.font = `600 ${size}px "Comic Sans MS", "Segoe UI", Arial, sans-serif`;
  ctx.fillStyle = region.inkColor || "#111111";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const lh = size * 1.12;
  const startY = box.y + box.h / 2 - ((lines.length - 1) * lh) / 2;
  lines.forEach((line, i) => {
    const y = startY + i * lh;
    if (line.trim()) ctx.fillText(line, box.x + box.w / 2, y, maxW);
  });
  ctx.restore();
}

/**
 * Compõe a página final: imagem limpa + textos traduzidos na ordem de leitura.
 * `bitmap` é consumido (fechado) por esta função.
 */
export async function composePage(bitmap, regions) {
  const width = bitmap.width, height = bitmap.height;
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close?.();
  for (const r of readingOrder(regions, width)) {
    if (r.translation && r.translation.trim()) {
      r.inkColor = pickInkColor(ctx, r.bbox);
      drawRegionText(ctx, r);
    }
  }
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 });
  canvas.width = canvas.height = 0;
  return blob;
}

/** Versão "limpa" (sem texto) salva para permitir revisão sem reprocessar. */
export async function bitmapToJpegBlob(bitmap, quality = 0.92) {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext("2d").drawImage(bitmap, 0, 0);
  bitmap.close?.();
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
  canvas.width = canvas.height = 0;
  return blob;
}

/** Re-renderiza a página a partir da imagem limpa (usado na revisão manual). */
export async function recomposeFromClean(cleanBlob, regions, width, height) {
  const bitmap = await createImageBitmap(cleanBlob);
  return composePage(bitmap, regions.map(r => ({ ...r, width, height })));
}
