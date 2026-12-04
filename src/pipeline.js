// src/pipeline.js — orquestração: renderização → detecção → OCR → tradução →
// limpeza → composição → IndexedDB.
//
// Regras de estabilidade aplicadas aqui:
//  • cada página é processada isoladamente e todo ImageBitmap é fechado em finally;
//  • o detector recebe uma cópia reduzida (640 px), não a página inteira;
//  • a limpeza roda em Worker (ver src/inpaint.js);
//  • toda espera de Worker tem watchdog e é abortável pelo botão Cancelar;
//  • a tradução vai em lotes pequenos, com reinício do worker se ele travar.

import { loadPdf, pageBatches, renderPageToBitmap, downscaleBitmap, isBlank } from "./pdfio.js";
import { ocrRegions, terminateOcr } from "./ocr.js";
import { cleanPage, cancelInpaint, terminateInpaint } from "./inpaint.js";
import { composePage, bitmapToJpegBlob } from "./render.js";
import { saveJob, getJob, savePage, getPages, deleteJob } from "./idb.js";
import { TaskQueue, CancelledError } from "./queue.js";
import { readingOrder } from "./textfit.js";
import { LIMITS } from "../models/models.config.js";

export function fileFingerprint(file) {
  return [file.name, file.size, file.lastModified].join("::");
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

export class Pipeline {
  constructor(ui = {}) {
    this.ui = ui;
    this.queue = new TaskQueue();
    this.detector = null;
    this.translator = null;
    this.ready = false;
    this.device = "wasm";
    this.workerBase = new URL("../workers/", import.meta.url);
    this._device = "wasm";
  }

  /** Detector e limpeza são workers CLÁSSICOS (usam importScripts/UMD). */
  _makeClassicWorker(name) {
    const worker = new Worker(new URL(name, this.workerBase));
    worker.addEventListener("error", e => this.ui.onError?.(`Worker ${name}: ${e.message || "erro inesperado"}`));
    worker.addEventListener("messageerror", () => this.ui.onError?.(`Worker ${name}: mensagem não pôde ser lida`));
    return worker;
  }

  /** O tradutor é ESM (Transformers.js é um pacote ES). */
  _makeModuleWorker(name) {
    const worker = new Worker(new URL(name, this.workerBase), { type: "module" });
    worker.addEventListener("error", e => this.ui.onError?.(`Worker ${name}: ${e.message || "erro inesperado"}`));
    worker.addEventListener("messageerror", () => this.ui.onError?.(`Worker ${name}: mensagem não pôde ser lida`));
    return worker;
  }

  _initWorkers(device = "wasm", preferGPU = false) {
    this.terminate();
    this._device = device;
    this.detector = this._makeClassicWorker("detector.worker.js");
    this.translator = this._makeModuleWorker("translator.worker.js");
    this.detector.postMessage({ type: "init", preferGPU });
    this.translator.postMessage({ type: "init", device });
  }

  /**
   * Espera uma mensagem do tipo `type`. O timeout é de INATIVIDADE: qualquer
   * mensagem do worker (inclusive "tick"/"download") reinicia a contagem, então
   * downloads longos não dão falso positivo, mas um travamento real dá.
   */
  _waitFor(worker, type, idleMs = LIMITS.detectIdleTimeout) {
    return new Promise((resolve, reject) => {
      let timer = null;
      const clean = () => {
        if (timer) clearTimeout(timer);
        worker.removeEventListener("message", onMsg);
        worker.removeEventListener("error", onErr);
      };
      const arm = () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          clean();
          const err = new Error(`O worker ficou ${Math.round(idleMs / 1000)}s sem responder (etapa "${type}").`);
          err.stalled = true;
          reject(err);
        }, idleMs);
      };
      const onMsg = e => {
        const d = e.data || {};
        if (d.type === "download" || d.type === "tick" || d.type === "progress") {
          if (d.type === "download") this.ui.onModelDownload?.(d);
          arm();
          return;
        }
        if (d.type === type) { clean(); resolve(d); return; }
        if (d.type === "error") { clean(); reject(new Error(d.message || "Erro no worker")); return; }
        if (d.type === "stuck") { clean(); const err = new Error(d.message || "Worker travado"); err.stalled = true; reject(err); }
      };
      const onErr = e => { clean(); reject(new Error(e.message || "Falha no worker")); };
      worker.addEventListener("message", onMsg);
      worker.addEventListener("error", onErr);
      arm();
    });
  }

  async prepare(device = "wasm") {
    const preferGPU = device === "webgpu";
    this._initWorkers(device, preferGPU);
    const detectorReady = this._waitFor(this.detector, "ready", LIMITS.prepareIdleTimeout);
    const translatorReady = this._waitFor(this.translator, "ready", LIMITS.prepareIdleTimeout);
    try {
      await Promise.all([detectorReady, translatorReady]);
    } catch (e) {
      this.terminate();
      throw e;
    }
    this.device = device;
  }

  terminate() {
    try { this.detector?.terminate(); } catch {}
    try { this.translator?.terminate(); } catch {}
    this.detector = this.translator = null;
    terminateOcr();
    terminateInpaint();
    this.ready = false;
  }

  pause() { this.queue.pause(); }
  resume() { this.queue.resume(); }

  cancel() {
    this.queue.cancel();
    cancelInpaint();
    try { this.translator?.postMessage({ type: "cancel" }); } catch {}
    try { this.detector?.postMessage({ type: "cancel" }); } catch {}
  }

  /** Detecta balões numa cópia reduzida da página e devolve caixas em escala cheia. */
  async _detect(bitmap) {
    const { bitmap: small, scaleX, scaleY } = await downscaleBitmap(bitmap, LIMITS.detectMaxSide);
    try {
      const wait = this._waitFor(this.detector, "detections", LIMITS.detectIdleTimeout);
      this.detector.postMessage(
        { type: "detect", bitmap: small, width: small.width, height: small.height, scoreThreshold: 0.35 },
        [small]
      );
      const { detections = [] } = await this.queue.race(wait);
      return detections.map(d => ({
        ...d,
        bbox: {
          x0: d.bbox.x0 / scaleX, y0: d.bbox.y0 / scaleY,
          x1: d.bbox.x1 / scaleX, y1: d.bbox.y1 / scaleY,
        },
      }));
    } finally {
      try { small.close?.(); } catch {} // no-op se já foi transferido
    }
  }

  /** Traduz em lotes pequenos; reinicia o worker uma vez se ele travar. */
  async _translateAll(texts, { onChunk } = {}) {
    if (!texts.length) return [];
    const out = [];
    const chunkSize = 6;
    for (let start = 0; start < texts.length; start += chunkSize) {
      this.queue.throwIfCancelled();
      const chunk = texts.slice(start, start + chunkSize);
      let attempt = 0;
      for (;;) {
        try {
          const wait = this._waitFor(this.translator, "translations", LIMITS.translateIdleTimeout);
          this.translator.postMessage({ type: "translate", texts: chunk });
          const res = await this.queue.race(wait);
          out.push(...(res.translations || []));
          break;
        } catch (err) {
          if (err instanceof CancelledError || err.message === "cancelled") throw err;
          attempt++;
          if (attempt > 1) {
            // Duas falhas seguidas: devolve o texto original em vez de perder a página.
            this.ui.onError?.(`Tradução falhou (${err.message || err}). Mantendo o texto original neste trecho.`);
            out.push(...chunk);
            break;
          }
          this.ui.onError?.(`Tradutor travou (${err.message || err}). Reiniciando o worker…`);
          try { this.translator?.terminate(); } catch {}
          this.translator = this._makeModuleWorker("translator.worker.js");
          this.translator.postMessage({ type: "init", device: this._device });
          await this.queue.race(this._waitFor(this.translator, "ready", LIMITS.prepareIdleTimeout));
        }
      }
      onChunk?.(Math.min(texts.length, start + chunk.length), texts.length);
      await sleep(0); // respira entre lotes
    }
    return out;
  }

  async run({ file, jobId, scale = 2, batchSize = 5, useSfx = false, useLaMa = false, resume = false }) {
    if (!file) throw new Error("Selecione um PDF.");
    const fingerprint = fileFingerprint(file);
    const existing = await getJob(jobId);
    if (resume) {
      if (!existing) throw new Error("Não encontrei o processamento para retomar.");
      if (existing.fingerprint !== fingerprint) throw new Error("O PDF selecionado não é o mesmo arquivo usado no processamento anterior.");
    } else {
      await deleteJob(jobId);
    }

    const pdf = await loadPdf(file);
    const total = pdf.numPages;
    if (resume && existing.total !== total) {
      try { await pdf.destroy(); } catch {}
      throw new Error("O número de páginas do PDF não corresponde ao processamento salvo.");
    }

    const pages = resume ? await getPages(jobId) : [];
    const alreadyDone = new Set(pages.map(p => p.n));
    const job = {
      ...(resume ? existing : {}),
      id: jobId, fileName: file.name, fingerprint, total, scale, batchSize, useSfx, useLaMa,
      done: alreadyDone.size,
      createdAt: resume ? existing.createdAt : Date.now(),
      updatedAt: Date.now(),
      finishedAt: null,
    };
    await saveJob(job);

    this.queue = new TaskQueue();
    const failed = [];

    try {
      for (const batch of pageBatches(total, batchSize)) {
        for (const n of batch) {
          await this.queue.gate();
          if (alreadyDone.has(n)) {
            this.ui.onProgress?.(alreadyDone.size, total, `Página ${n} já concluída`, "retomada");
            continue;
          }
          try {
            await this._processPage(pdf, n, total, job);
            alreadyDone.add(n);
            job.done = alreadyDone.size;
            job.updatedAt = Date.now();
            await saveJob(job);
            this.ui.onProgress?.(job.done, total, `Página ${n}/${total} concluída`, "concluída");
          } catch (err) {
            if (err instanceof CancelledError || err.message === "cancelled") throw new CancelledError();
            failed.push({ page: n, message: err.message || String(err) });
            this.ui.onError?.(`Página ${n}: ${err.message || err}`);
          }
        }
        // Pausa entre lotes: dá tempo ao navegador para liberar memória.
        await sleep(60);
      }
      job.done = alreadyDone.size;
      job.failed = failed;
      job.finishedAt = failed.length === 0 && job.done === total ? Date.now() : null;
      await saveJob(job);
      return { total, done: job.done, failed };
    } catch (err) {
      if (err instanceof CancelledError || err.message === "cancelled") {
        job.done = alreadyDone.size;
        job.finishedAt = null;
        job.failed = failed;
        try { await saveJob(job); } catch {}
        return { cancelled: true, total, done: job.done, failed };
      }
      throw err;
    } finally {
      try { await pdf.destroy(); } catch {}
    }
  }

  async _processPage(pdf, n, total, job) {
    const open = new Set(); // bitmaps vivos nesta página
    const track = b => { if (b) open.add(b); return b; };
    const release = b => { if (b && open.has(b)) { try { b.close?.(); } catch {} open.delete(b); } };
    const releaseAll = () => { for (const b of [...open]) release(b); };

    try {
      this.ui.onProgress?.(job.done, total, `Renderizando página ${n}/${total}`, "renderização");
      const rendered = await renderPageToBitmap(pdf, n, job.scale);
      const bitmap = track(rendered.bitmap);
      const { width, height } = rendered;
      if (rendered.clamped) this.ui.onError?.(`Página ${n}: resolução reduzida automaticamente para caber na memória (escala ${rendered.scale.toFixed(2)}).`);

      if (await isBlank(bitmap)) {
        const blob = await bitmapToJpegBlob(bitmap); // consome o bitmap
        release(bitmap);
        await savePage({ jobId: job.id, n, finalBlob: blob, cleanBlob: blob, width, height, regions: [] });
        this.ui.onPageDone?.(n, []);
        return;
      }

      this.ui.onProgress?.(job.done, total, `Detectando balões: página ${n}/${total}`, "detecção");
      const detections = await this._detect(bitmap);

      const bubbleText = detections.filter(d => d.label === "text_bubble").map(d => d.bbox);
      const freeText = detections.filter(d => d.label === "text_free").map(d => d.bbox);
      const targets = job.useSfx ? [...bubbleText, ...freeText] : bubbleText;

      if (!targets.length) {
        const blob = await bitmapToJpegBlob(bitmap);
        release(bitmap);
        await savePage({ jobId: job.id, n, finalBlob: blob, cleanBlob: blob, width, height, regions: [] });
        this.ui.onPageDone?.(n, []);
        return;
      }

      const ordered = readingOrder(targets.map(bbox => ({ bbox })), width).map(r => r.bbox);
      this.ui.onProgress?.(job.done, total, `OCR: página ${n}/${total} (${ordered.length} região(ões))`, "OCR");
      const ocrList = await ocrRegions(bitmap, ordered.map(bbox => ({ bbox })), {
        shouldCancel: () => this.queue.isCancelled,
        waitIfPaused: () => this.queue.gate(),
        onProgress: (frac, label) => {
          const pct = Math.round(frac * 100);
          this.ui.onProgress?.(job.done, total, `${label || "OCR"} — ${pct}%`, "OCR");
        },
      });
      await this.queue.gate();

      if (!ocrList.length) {
        const blob = await bitmapToJpegBlob(bitmap);
        release(bitmap);
        await savePage({ jobId: job.id, n, finalBlob: blob, cleanBlob: blob, width, height, regions: [] });
        this.ui.onPageDone?.(n, []);
        return;
      }

      this.ui.onProgress?.(job.done, total, `Traduzindo ${ocrList.length} trecho(s)`, "tradução");
      const texts = ocrList.map(r => r.text);
      const translations = await this._translateAll(texts, {
        onChunk: (done, all) => this.ui.onProgress?.(job.done, total, `Traduzindo ${done}/${all} trecho(s)`, "tradução"),
      });
      await this.queue.gate();

      const regions = ocrList.map((r, i) => ({ ...r, translation: translations[i] || "" }));

      this.ui.onProgress?.(job.done, total, `Limpando página ${n}/${total}`, "limpeza");
      const cleanBitmap = await cleanPage(bitmap, regions, job.useLaMa, { // consome `bitmap`
        shouldCancel: () => this.queue.isCancelled,
        waitIfPaused: () => this.queue.gate(),
        onProgress: (current, count) =>
          this.ui.onProgress?.(job.done, total, `Limpando página ${n}/${total}: bloco ${current}/${count}`, "limpeza"),
      });
      release(bitmap);
      track(cleanBitmap);

      await this.queue.gate();
      const cleanBlob = await bitmapToJpegBlob(cleanBitmap); // consome cleanBitmap
      release(cleanBitmap);
      await this.queue.gate();

      const finalBitmap = track(await createImageBitmap(cleanBlob));
      const finalBlob = await composePage(finalBitmap, regions); // consome finalBitmap
      release(finalBitmap);

      await this.queue.gate();
      await savePage({ jobId: job.id, n, finalBlob, cleanBlob, width, height, regions });
      this.ui.onPageDone?.(n, regions);
    } finally {
      releaseAll();
    }
  }

  async resetJob(jobId) { await deleteJob(jobId); }
}
