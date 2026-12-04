/* workers/inpaint.worker.js — limpeza/inpainting FORA da thread principal.
 *
 * Worker CLÁSSICO (new Worker(url) sem {type:"module"}) porque o OpenCV.js
 * distribuído em docs.opencv.org é um script UMD e só pode ser carregado com
 * importScripts(). As URLs chegam pela mensagem "init", já que este worker não
 * consegue importar models.config.js (que é um módulo ES).
 *
 * Protocolo:
 *   ← { type:"init", opencvUrl, tilesUrl }
 *   → { type:"ready" }
 *   ← { type:"clean", requestId, bitmap, regions, tileSize, maxMaskRatio }
 *   → { type:"progress", requestId, done, total }
 *   → { type:"cleaned", requestId, bitmap }   (ImageBitmap transferido)
 *   → { type:"error", requestId, message }
 *   ← { type:"cancel" }
 */
/* eslint-env worker */
"use strict";

let initPromise = null;
let cancelled = false;
let loadedTilesUrl = null;

function postError(err, requestId) {
  postMessage({ type: "error", requestId, message: String((err && err.message) || err) });
}

/** Espera o runtime do OpenCV terminar de inicializar (cv.Mat disponível). */
function waitForCv(timeoutMs) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      const cv = self.cv;
      if (cv && cv.Mat) { resolve(cv); return; }
      if (Date.now() - started > timeoutMs) {
        reject(new Error("OpenCV não inicializou dentro do worker (tempo esgotado). Usando a thread principal."));
        return;
      }
      setTimeout(tick, 120);
    };
    tick();
  });
}

/** importScripts só pode rodar uma vez por URL; guardamos o estado. */
function initOnce(opencvUrl, tilesUrl) {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    if (!self.cv || !self.cv.Mat) {
      if (!opencvUrl) throw new Error("URL do OpenCV não informada ao worker.");
      importScripts(opencvUrl);
    }
    const cv = await waitForCv(180000);
    if (!self.InpaintTiles) {
      if (!tilesUrl) throw new Error("URL do algoritmo de limpeza não informada ao worker.");
      importScripts(tilesUrl);
      loadedTilesUrl = tilesUrl;
    }
    return cv;
  })().catch(err => {
    initPromise = null;
    throw err;
  });
  return initPromise;
}

async function handleClean(d) {
  cancelled = false;
  const cv = await initOnce(d.opencvUrl, d.tilesUrl);
  const bitmap = d.bitmap;
  if (!bitmap) throw new Error("Nenhuma imagem recebida para limpeza.");

  const W = bitmap.width, H = bitmap.height;
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext("2d", { willReadFrequently: true, alpha: false });
  ctx.drawImage(bitmap, 0, 0);
  try { bitmap.close?.(); } catch {}

  const imageData = ctx.getImageData(0, 0, W, H);
  const regions = (d.regions || []).filter(Boolean);

  if (regions.length) {
    await self.InpaintTiles.processRegions(cv, imageData, regions, {
      tileSize: d.tileSize || 384,
      maxMaskRatio: d.maxMaskRatio || 0.55,
      onTile: (done, total) => postMessage({ type: "progress", requestId: d.requestId, done, total }),
      // setTimeout(0) devolve o controle ao event loop do worker: é o que
      // permite receber a mensagem {type:"cancel"} no meio da limpeza.
      yieldFn: () => new Promise(r => setTimeout(r, 0)),
      shouldCancel: () => cancelled,
    });
    ctx.putImageData(imageData, 0, 0);
  }

  const out = await createImageBitmap(canvas);
  canvas.width = canvas.height = 0;
  postMessage({ type: "cleaned", requestId: d.requestId, bitmap: out, opencvUrl: d.opencvUrl, tilesUrl: d.tilesUrl }, [out]);
}

onmessage = async e => {
  const d = e.data || {};
  try {
    if (d.type === "init") {
      await initOnce(d.opencvUrl, d.tilesUrl);
      postMessage({ type: "ready" });
      return;
    }
    if (d.type === "cancel") { cancelled = true; return; }
    if (d.type === "clean") { await handleClean(d); return; }
  } catch (err) {
    if (err && err.message === "cancelled") {
      postMessage({ type: "cancelled", requestId: d.requestId });
      return;
    }
    postError(err, d.requestId);
  }
};
