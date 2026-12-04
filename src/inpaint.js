// src/inpaint.js — cliente da limpeza de fundo.
// O trabalho pesado do OpenCV roda em workers/inpaint.worker.js (thread separada).
// Se o worker não puder rodar (navegador antigo, CDN bloqueada), cai para a
// thread principal usando o MESMO algoritmo em blocos pequenos, que também
// cede o controle ao navegador entre blocos.

import { CDNS, LIMITS } from "../models/models.config.js";
import { loadGlobal, loadScript } from "./libload.js";

const WORKER_URL = new URL("../workers/inpaint.worker.js", import.meta.url);
const TILES_URL = new URL("./inpainttiles.js", import.meta.url).href;

let worker = null;
let workerReady = null;
let workerBroken = false;
let requestId = 0;
let inflight = null; // { id, resolve, reject, onCancelProgress }
let mainCv = null;
let mainCvPromise = null;
let mainTilesPromise = null;

function spawnWorker() {
  if (worker) return worker;
  worker = new Worker(WORKER_URL); // clássico: precisa de importScripts
  worker.addEventListener("message", onMessage);
  worker.addEventListener("error", onWorkerError);
  return worker;
}

function onWorkerError(event) {
  const err = new Error("Falha no worker de limpeza: " + (event.message || "erro inesperado"));
  workerBroken = true;
  workerReady = null;
  const f = inflight;
  inflight = null;
  if (f) f.reject(err);
}

function onMessage(event) {
  const d = event.data || {};
  if (d.type === "ready") return;
  const f = inflight;
  if (!f) return;
  if (d.requestId != null && d.requestId !== f.id) return;
  if (d.type === "progress") { f.onProgress?.(d.done, d.total); return; }
  if (d.type === "cleaned") {
    inflight = null;
    f.resolve(d.bitmap);
    return;
  }
  if (d.type === "cancelled") {
    inflight = null;
    f.reject(new Error("cancelled"));
    return;
  }
  if (d.type === "error") {
    inflight = null;
    f.reject(new Error(d.message || "Erro na limpeza"));
  }
}

/** Sobe o worker e espera o {type:"ready"}. Rejeita se o OpenCV não subir. */
async function ensureWorker() {
  if (workerBroken) throw new Error("worker de limpeza indisponível");
  if (workerReady) return workerReady;
  workerReady = new Promise((resolve, reject) => {
    const w = spawnWorker();
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("O worker de limpeza não respondeu a tempo."));
    }, 180000);
    const cleanup = () => {
      clearTimeout(timer);
      w.removeEventListener("message", onReady);
      w.removeEventListener("error", onErr);
    };
    const onReady = e => {
      if (e.data?.type !== "ready") return;
      cleanup();
      resolve();
    };
    const onErr = e => {
      cleanup();
      reject(new Error("Falha ao iniciar o worker de limpeza: " + (e.message || "erro")));
    };
    w.addEventListener("message", onReady);
    w.addEventListener("error", onErr);
    w.postMessage({ type: "init", opencvUrl: CDNS.opencv, tilesUrl: TILES_URL });
  }).catch(err => {
    workerBroken = true;
    workerReady = null;
    terminateInpaint();
    throw err;
  });
  return workerReady;
}

function cloneBitmap(bitmap) {
  const c = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = c.getContext("2d", { alpha: false });
  ctx.drawImage(bitmap, 0, 0);
  return createImageBitmap(c).finally(() => { c.width = c.height = 0; });
}

function usableRegions(regions, w, h) {
  const out = [];
  for (const r of regions || []) {
    const b = r && r.bbox ? r.bbox : r;
    if (!b) continue;
    const x0 = Math.max(0, Math.floor(b.x0) - 3), y0 = Math.max(0, Math.floor(b.y0) - 3);
    const x1 = Math.min(w, Math.ceil(b.x1) + 3), y1 = Math.min(h, Math.ceil(b.y1) + 3);
    if (x1 - x0 >= 5 && y1 - y0 >= 5) out.push({ bbox: { x0, y0, x1, y1 } });
  }
  return out;
}

/** Pede cancelamento ao worker (ele aborta no próximo bloco). */
export function cancelInpaint() {
  try { worker?.postMessage({ type: "cancel" }); } catch {}
}

export function terminateInpaint() {
  cancelInpaint();
  if (worker) {
    try { worker.terminate(); } catch {}
    worker = null;
  }
  workerReady = null;
  inflight = null;
}

async function cleanInWorker(bitmap, regions, { onProgress, shouldCancel }) {
  await ensureWorker();
  if (shouldCancel?.()) throw new Error("cancelled");
  const id = ++requestId;
  const w = worker;
  const result = await new Promise((resolve, reject) => {
    inflight = { id, resolve, reject, onProgress };
    try {
      // O bitmap NÃO é transferido: se o worker falhar, a thread principal
      // ainda tem a imagem para o fallback.
      w.postMessage({
        type: "clean",
        requestId: id,
        bitmap,
        regions,
        tileSize: LIMITS.inpaintTile,
        maxMaskRatio: LIMITS.maskMaxRatio,
        opencvUrl: CDNS.opencv,
        tilesUrl: TILES_URL,
      });
    } catch (err) {
      inflight = null;
      reject(err);
    }
  });
  return result;
}

async function ensureMainCv() {
  if (mainCv?.Mat) return mainCv;
  if (!mainCvPromise) {
    mainCvPromise = (async () => {
      const cv = await loadGlobal(CDNS.opencv, "cv");
      if (cv?.Mat) return cv;
      await new Promise((resolve, reject) => {
        if (!window.cv) { reject(new Error("OpenCV não foi exposto em window.cv")); return; }
        const timer = setTimeout(() => reject(new Error("OpenCV demorou demais para inicializar")), 180000);
        const previous = window.cv.onRuntimeInitialized;
        window.cv.onRuntimeInitialized = () => {
          clearTimeout(timer);
          try { previous?.(); } catch {}
          resolve();
        };
      });
      return window.cv;
    })().catch(err => { mainCvPromise = null; throw err; });
  }
  mainCv = await mainCvPromise;
  return mainCv;
}

async function cleanOnMainThread(bitmap, regions, { onProgress, shouldCancel, waitIfPaused }) {
  const cv = await ensureMainCv();
  if (!mainTilesPromise) mainTilesPromise = loadScript(TILES_URL).catch(err => { mainTilesPromise = null; throw err; });
  await mainTilesPromise;
  const tiles = globalThis.InpaintTiles;
  if (!tiles) throw new Error("Algoritmo de limpeza não carregado.");

  const w = bitmap.width, h = bitmap.height;
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d", { willReadFrequently: true, alpha: false });
  ctx.drawImage(bitmap, 0, 0);
  const imageData = ctx.getImageData(0, 0, w, h);

  try {
    await tiles.processRegions(cv, imageData, regions, {
      tileSize: Math.min(LIMITS.inpaintTile, 320),
      maxMaskRatio: LIMITS.maskMaxRatio,
      onTile: (done, total) => onProgress?.(done, total),
      yieldFn: async () => {
        await waitIfPaused?.();
        if (shouldCancel?.()) throw new Error("cancelled");
        await new Promise(r => setTimeout(r, 0)); // libera a thread principal
      },
      shouldCancel: () => Boolean(shouldCancel?.()),
    });
    ctx.putImageData(imageData, 0, 0);
    const out = await createImageBitmap(canvas);
    return out;
  } finally {
    canvas.width = canvas.height = 0;
  }
}

/**
 * Limpa as caixas de texto detectadas e devolve um novo ImageBitmap.
 * O bitmap recebido é consumido (fechado) — mantém o pico de memória baixo.
 */
export async function cleanPage(bitmap, regions, useLaMa = false, options = {}) {
  const { shouldCancel = () => false, waitIfPaused = async () => {}, onProgress = () => {} } = options;
  if (shouldCancel()) { try { bitmap.close?.(); } catch {} throw new Error("cancelled"); }

  const valid = usableRegions(regions, bitmap.width, bitmap.height);
  if (!valid.length) {
    const copy = await cloneBitmap(bitmap);
    try { bitmap.close?.(); } catch {}
    return copy;
  }
  if (useLaMa) {
    // LaMa continua desativado; não impede o fluxo.
    console.warn("[MangaTradutor] LaMa não está disponível nesta versão; usando limpeza clássica.");
  }

  try {
    const cleaned = await cleanInWorker(bitmap, valid, { onProgress, shouldCancel });
    try { bitmap.close?.(); } catch {}
    return cleaned;
  } catch (err) {
    if (err.message === "cancelled") { try { bitmap.close?.(); } catch {} throw err; }
    console.warn("[MangaTradutor] Limpeza no worker falhou, usando fallback na thread principal:", err.message || err);
    try {
      const cleaned = await cleanOnMainThread(bitmap, valid, { onProgress, shouldCancel, waitIfPaused });
      try { bitmap.close?.(); } catch {}
      return cleaned;
    } catch (fallbackError) {
      try { bitmap.close?.(); } catch {}
      throw fallbackError;
    }
  }
}
