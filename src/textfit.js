// src/textfit.js — funções puras de quebra de linha, ajuste de fonte e ordem de leitura.
// Sem dependências de navegador: testável em Node (tests/textfit.test.mjs).

/** Quebra o texto em linhas usando uma função de medida (retorna largura em px). */
export function wrapText(text, measure, maxWidth) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  for (const w of words) {
    const test = line ? line + " " + w : w;
    if (measure(test) > maxWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * Maior tamanho de fonte (px) cujo bloco de linhas cabe na caixa.
 * measure(text, fontSize) → largura px.
 */
export function fitFontSize(text, measure, maxW, maxH, {
  start = 30, min = 6, lineGap = 1.12, verticalPad = 0.9 } = {}) {
  let size = start;
  while (size > min) {
    const lines = wrapText(text, t => measure(t, size), maxW);
    if (lines.length * size * lineGap <= maxH * verticalPad) return { size, lines };
    size -= 0.5;
  }
  return { size: min, lines: wrapText(text, t => measure(t, min), maxW) };
}

/** Largura máxima disponível por região (com margem de segurança). */
export function safeBox(bbox, canvasW, canvasH, pad = 2) {
  const x0 = Math.max(0, bbox.x0 + pad), y0 = Math.max(0, bbox.y0 + pad);
  const x1 = Math.min(canvasW, bbox.x1 - pad), y1 = Math.min(canvasH, bbox.y1 - pad);
  return { x: x0, y: y0, w: Math.max(4, x1 - x0), h: Math.max(4, y1 - y0) };
}

/** Luminância aproximada 0–255 a partir de RGBA. */
export function luminance(r, g, b) { return 0.299 * r + 0.587 * g + 0.114 * b; }

/**
 * Ordem de leitura ocidental (aproximada): agrupa regiões em colunas
 * da esquerda para a direita e ordena por Y dentro da coluna.
 * (Mangá em inglês já vem com balões rearranjados; funciona como base.)
 */
export function readingOrder(regions, pageWidth) {
  const colW = Math.max(120, pageWidth * 0.28);
  return [...regions].sort((a, b) => {
    const ca = Math.floor(((a.bbox.x0 + a.bbox.x1) / 2) / colW);
    const cb = Math.floor(((b.bbox.x0 + b.bbox.x1) / 2) / colW);
    if (ca !== cb) return ca - cb;
    return a.bbox.y0 - b.bbox.y0;
  });
}

/** Mescla caixas de texto OCR dentro de uma caixa de balão única. */
export function assignOcrToBubbles(ocrRegions, bubbles, tol = 4) {
  const used = new Set();
  return ocrRegions.map(o => {
    const inside = bubbles.findIndex((b, i) =>
      !used.has(i) &&
      (o.bbox.x0 + o.bbox.x1) / 2 > b.x0 - tol && (o.bbox.x0 + o.bbox.x1) / 2 < b.x1 + tol &&
      (o.bbox.y0 + o.bbox.y1) / 2 > b.y0 - tol && (o.bbox.y0 + o.bbox.y1) / 2 < b.y1 + tol);
    if (inside >= 0) { used.add(inside); return { ...o, kind: "bubble", bubble: bubbles[inside] }; }
    return { ...o, kind: "text_free" }; // fora de balão → tratado como efeito sonoro/narração solta
  });
}
