/* src/inpainttiles.js — algoritmo de limpeza (inpainting) compartilhado.
 *
 * É um script "clássico" (NÃO é módulo ES) de propósito: precisa ser carregado
 * tanto por importScripts() dentro de workers/inpaint.worker.js quanto por uma
 * tag <script> na thread principal (caminho de fallback).
 *
 * Depende apenas do objeto `cv` do OpenCV.js, então funciona nos dois lugares.
 * A regra de ouro aqui é: NUNCA chamar OpenCV em blocos grandes. Cada chamada
 * síncrona trabalha em um bloco de no máximo `tileSize` px, e entre blocos o
 * chamador pode ceder o controle ao navegador (yieldFn) — é o que mantém o
 * botão Cancelar respondendo.
 */
(function (root) {
  "use strict";

  /** Maior tamanho de bloco ímpar válido para adaptiveThreshold. */
  function oddBlock(w, h, max) {
    let n = Math.min(w, h, max);
    if (n % 2 === 0) n -= 1;
    return Math.max(3, n);
  }

  function toBox(b) {
    if (!b) return null;
    const x0 = Number(b.x0 ?? b.left ?? 0);
    const y0 = Number(b.y0 ?? b.top ?? 0);
    const x1 = Number(b.x1 ?? b.right ?? 0);
    const y1 = Number(b.y1 ?? b.bottom ?? 0);
    if (![x0, y0, x1, y1].every(Number.isFinite)) return null;
    return { x0, y0, x1, y1 };
  }

  /** Recorta a caixa dentro da página. Caixas degeneradas viram null. */
  function clampBox(box, W, H, pad) {
    const b = toBox(box);
    if (!b) return null;
    // Caixa minúscula = ruído de detecção. Descartar ANTES de aplicar o pad,
    // senão o pad transforma um ponto de 2 px em um bloco "válido".
    if (Math.abs(b.x1 - b.x0) < 6 || Math.abs(b.y1 - b.y0) < 6) return null;
    const x0 = Math.max(0, Math.floor(Math.min(b.x0, b.x1) - pad));
    const y0 = Math.max(0, Math.floor(Math.min(b.y0, b.y1) - pad));
    const x1 = Math.min(W, Math.ceil(Math.max(b.x0, b.x1) + pad));
    const y1 = Math.min(H, Math.ceil(Math.max(b.y0, b.y1) + pad));
    if (x1 - x0 < 5 || y1 - y0 < 5) return null;
    return { x0, y0, x1, y1 };
  }

  /**
   * Limpa um único bloco: monta a máscara de texto, protege desenhos e aplica
   * cv.inpaint. Se a máscara cobrir quase todo o bloco, nada é alterado
   * (é arte, não texto).
   */
  function cleanTile(cv, src, x, y, w, h, maxMaskRatio) {
    const roiSrc = src.roi(new cv.Rect(x, y, w, h));
    const back = src.roi(new cv.Rect(x, y, w, h));
    const tile = new cv.Mat();
    const gray = new cv.Mat();
    const mask = new cv.Mat();
    const dst = new cv.Mat();
    let kernel = null;
    try {
      roiSrc.copyTo(tile);
      cv.cvtColor(tile, gray, cv.COLOR_RGBA2GRAY);
      const block = oddBlock(w, h, 31);
      cv.adaptiveThreshold(gray, mask, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY_INV, block, 9);

      const ratio = cv.countNonZero(mask) / Math.max(1, w * h);
      // Nada marcado → não há texto. Marcado demais → é desenho/preenchimento.
      if (ratio < 0.0008 || ratio > maxMaskRatio) return false;

      kernel = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(3, 3));
      cv.morphologyEx(mask, mask, cv.MORPH_CLOSE, kernel);
      cv.dilate(mask, mask, kernel); // engloba o antialiasing das letras

      cv.inpaint(tile, mask, dst, 3, cv.INPAINT_TELEA);
      dst.copyTo(back);
      return true;
    } finally {
      if (kernel) kernel.delete();
      roiSrc.delete();
      back.delete();
      tile.delete();
      gray.delete();
      mask.delete();
      dst.delete();
    }
  }

  /** Conta quantos blocos serão processados (para a barra de progresso). */
  function countTiles(regions, W, H, tileSize, pad) {
    let total = 0;
    for (const r of regions || []) {
      const box = clampBox(r && r.bbox ? r.bbox : r, W, H, pad);
      if (!box) continue;
      const cols = Math.ceil((box.x1 - box.x0) / tileSize);
      const rows = Math.ceil((box.y1 - box.y0) / tileSize);
      total += Math.max(1, cols * rows);
    }
    return total;
  }

  /**
   * Limpa todas as regiões de um ImageData, em blocos.
   * - imageData: ImageData da página inteira (mutado no local e devolvido).
   * - regions: [{ bbox: {x0,y0,x1,y1} }]
   * - opts: { tileSize, halo, pad, maxMaskRatio, onTile(done,total), yieldFn, shouldCancel }
   */
  async function processRegions(cv, imageData, regions, opts) {
    const o = opts || {};
    const tileSize = Math.max(64, o.tileSize || 384);
    const halo = Math.max(0, o.halo ?? 8);
    const pad = o.pad ?? 3;
    const maxMaskRatio = o.maxMaskRatio || 0.55;
    const W = imageData.width, H = imageData.height;
    const total = countTiles(regions, W, H, tileSize, pad);
    let done = 0;

    if (!regions || !regions.length) return imageData;

    const src = cv.matFromImageData(imageData); // RGBA
    try {
      for (const region of regions) {
        if (o.shouldCancel && o.shouldCancel()) throw new Error("cancelled");
        const box = clampBox(region && region.bbox ? region.bbox : region, W, H, pad);
        if (!box) continue;

        for (let ty = box.y0; ty < box.y1; ty += tileSize) {
          for (let tx = box.x0; tx < box.x1; tx += tileSize) {
            if (o.shouldCancel && o.shouldCancel()) throw new Error("cancelled");
            const x0 = Math.max(0, tx - halo);
            const y0 = Math.max(0, ty - halo);
            const x1 = Math.min(W, Math.min(tx + tileSize, box.x1) + halo);
            const y1 = Math.min(H, Math.min(ty + tileSize, box.y1) + halo);
            const w = x1 - x0, h = y1 - y0;
            if (w >= 8 && h >= 8) cleanTile(cv, src, x0, y0, w, h, maxMaskRatio);
            done++;
            if (o.onTile) o.onTile(done, total);
            // Cede o controle: aqui o worker consegue receber "cancel" e a
            // thread principal consegue pintar a tela.
            if (o.yieldFn) await o.yieldFn();
          }
        }
      }
      imageData.data.set(src.data); // devolve o resultado sem alocar outra página
      return imageData;
    } finally {
      src.delete();
    }
  }

  root.InpaintTiles = { processRegions, countTiles, clampBox, cleanTile };
})(typeof self !== "undefined" ? self : globalThis);
