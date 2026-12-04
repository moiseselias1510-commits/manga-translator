// src/app.js — interface: seleção do PDF, ajustes, execução, revisão e exportação.
//
// Correções em relação à versão anterior:
//  • WebGPU só é usado se realmente houver adapter (antes bastava navigator.gpu);
//  • se a preparação falhar em WebGPU, tenta WASM automaticamente e avisa;
//  • erros de worker aparecem no log em vez de deixar a tela parada;
//  • Cancelar responde imediatamente (o pipeline aborta a espera do worker);
//  • revisão usa o cleanBlob salvo e a assinatura nova de recomposeFromClean;
//  • nenhuma variável global em window.

import { Pipeline, fileFingerprint } from "./pipeline.js";
import { getPages, listJobs, getJob, deleteJob, savePage } from "./idb.js";
import { buildPdf, savePdf } from "./export.js";
import { recomposeFromClean } from "./render.js";

const $ = id => document.getElementById(id);

let pipeline = null;
let currentFile = null;
let running = false;
let pendingResume = null;
let activeJobId = null;

const makeId = () =>
  `job-${crypto.randomUUID ? crypto.randomUUID() : Date.now() + "-" + Math.random().toString(16).slice(2)}`;

function log(message) {
  const li = document.createElement("li");
  li.textContent = message;
  $("log").prepend(li);
}
function status(message) { $("statusLine").textContent = message; }
function stage(message) { $("stageLine").textContent = "Etapa: " + message; }
function showDownload(message, pct = null) {
  const box = $("modelDownload");
  box.hidden = pct === null;
  if (pct !== null) {
    $("modelDownloadText").textContent = message;
    $("modelDownloadBar").style.width = `${Math.max(0, Math.min(100, pct))}%`;
  }
}
function progress(done, total, message, step) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  $("progressBar").style.width = `${pct}%`;
  $("progressText").textContent = `${done}/${total} páginas · ${pct}%`;
  $("doneCount").textContent = done;
  $("pendingCount").textContent = Math.max(0, total - done);
  if (message) status(message);
  if (step) stage(step);
}
function setStartState() { $("startBtn").disabled = !currentFile || running; }

function onFile(file) {
  if (!file) return;
  if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
    alert("Escolha um arquivo PDF.");
    return;
  }
  currentFile = file;
  $("fileLabel").textContent = `${file.name} · ${(file.size / 1048576).toFixed(1)} MB`;
  if (pendingResume && pendingResume.fingerprint !== fileFingerprint(file)) {
    log("Este não é o mesmo PDF do processamento salvo. Será iniciado um novo trabalho.");
    pendingResume = null;
  }
  setStartState();
}

$("pdfFile").addEventListener("change", e => onFile(e.target.files?.[0]));
const dropzone = document.querySelector(".dropzone");
for (const eventName of ["dragenter", "dragover", "dragleave", "drop"]) {
  dropzone.addEventListener(eventName, e => e.preventDefault());
}
dropzone.addEventListener("drop", e => onFile(e.dataTransfer?.files?.[0]));

async function findResume() {
  try {
    const jobs = await listJobs();
    const candidate = jobs
      .filter(j => !j.finishedAt && j.total > 0 && j.fingerprint)
      .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))[0];
    if (!candidate) return;
    pendingResume = candidate;
    $("resumeBox").hidden = false;
    $("resumeInfo").textContent = `${candidate.fileName}: ${candidate.done}/${candidate.total} páginas concluídas.`;
    $("resumeBtn").onclick = () => {
      log("Selecione exatamente o mesmo arquivo PDF para continuar o trabalho salvo.");
      $("pdfFile").click();
    };
    $("discardBtn").onclick = async () => {
      await deleteJob(candidate.id);
      pendingResume = null;
      $("resumeBox").hidden = true;
      log("Trabalho salvo descartado.");
    };
  } catch (error) {
    console.warn("Não foi possível consultar a retomada:", error);
  }
}

$("pauseBtn").onclick = () => {
  pipeline?.pause();
  log("Pausa solicitada. O processamento para entre etapas seguras.");
};
$("resumeRunBtn").onclick = () => {
  pipeline?.resume();
  log("Continuando processamento…");
};
$("cancelBtn").onclick = () => {
  pipeline?.cancel();
  status("Cancelando…");
  log("Cancelamento solicitado. As páginas concluídas permanecem salvas.");
};

/** Só considera WebGPU utilizável se houver adapter de verdade. */
async function webgpuUsable() {
  if (!navigator.gpu) return false;
  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    return Boolean(adapter);
  } catch {
    return false;
  }
}

async function pickDevice() {
  const mode = $("deviceMode")?.value || "auto";
  if (mode === "wasm") return "wasm";
  const ok = await webgpuUsable();
  if (mode === "webgpu" && !ok) {
    log("WebGPU não está disponível neste navegador/dispositivo. Usando WebAssembly (CPU).");
    return "wasm";
  }
  if (mode === "auto") {
    log(ok ? "WebGPU disponível: será usado para os modelos." : "WebGPU indisponível: usando WebAssembly (CPU).");
    return ok ? "webgpu" : "wasm";
  }
  return ok ? "webgpu" : "wasm";
}

async function ensurePipeline() {
  if (pipeline?.ready) return;
  pipeline?.terminate();
  pipeline = new Pipeline({
    onProgress: progress,
    onPageDone: (n, regions) => addPreview(n, regions?.length || 0),
    onModelDownload: d => showDownload(`Baixando ${d.file || "modelo"}… ${Math.round((d.progress || 0))}%`, d.progress ?? 0),
    onError: message => log(message),
  });

  const device = await pickDevice();
  showDownload("Carregando modelos…", 2);
  try {
    await pipeline.prepare(device);
  } catch (error) {
    if (device !== "webgpu") throw error;
    log("Falha ao preparar com WebGPU (" + (error.message || error) + "). Tentando WebAssembly…");
    await pipeline.prepare("wasm");
  }
  pipeline.ready = true;
  showDownload("", null);
}

async function start() {
  if (!currentFile || running) return;
  running = true;
  setStartState();
  $("log").replaceChildren();
  $("exportBtn").disabled = true;
  $("failedCount").textContent = "0";
  try {
    await ensurePipeline();
    const resume = Boolean(pendingResume && pendingResume.fingerprint === fileFingerprint(currentFile));
    activeJobId = resume ? pendingResume.id : makeId();
    if (!resume) $("pageGrid").replaceChildren();

    if ($("inpaintMode").value === "lama") log("LaMa continua desativado nesta versão; usando a limpeza clássica em Worker.");

    const result = await pipeline.run({
      file: currentFile,
      jobId: activeJobId,
      resume,
      scale: Number($("quality").value),
      batchSize: Number($("batchSize").value),
      useSfx: $("sfxMode").value === "translate",
      useLaMa: false,
    });

    if (result.cancelled) {
      pendingResume = await getJob(activeJobId);
      log(`Cancelado. ${result.done} página(s) concluídas foram preservadas para retomada.`);
      status("Cancelado.");
    } else if (result.failed?.length) {
      pendingResume = await getJob(activeJobId);
      log(`Processamento terminou com ${result.failed.length} página(s) com erro: ${result.failed.map(x => x.page).join(", ")}.`);
      log("As páginas com erro podem ser tentadas novamente retomando o mesmo PDF.");
      status("Concluído com erros.");
    } else {
      if (resume) pendingResume = null;
      log("Processamento concluído. Revise as páginas e exporte o PDF.");
      status("Concluído.");
    }

    $("exportBtn").disabled = result.done === 0;
    const pages = await getPages(activeJobId);
    $("pageGrid").replaceChildren();
    for (const page of pages) addPreview(page.n, (page.regions || []).length);
    $("doneCount").textContent = pages.length;
    $("pendingCount").textContent = Math.max(0, result.total - pages.length);
    $("failedCount").textContent = result.failed?.length || 0;
  } catch (error) {
    showDownload("", null);
    log("Não foi possível iniciar: " + (error.message || error));
    status("Erro.");
    pipeline?.terminate();
    pipeline = null;
  } finally {
    running = false;
    setStartState();
  }
}
$("startBtn").addEventListener("click", start);

function addPreview(n, count) {
  let card = $("page-" + n);
  if (!card) {
    card = document.createElement("div");
    card.className = "pageCard";
    card.id = "page-" + n;
    $("pageGrid").append(card);
  }
  card.replaceChildren();
  const title = document.createElement("b");
  title.textContent = `Página ${n}`;
  const countEl = document.createElement("span");
  countEl.textContent = `${count} trecho(s)`;
  const button = document.createElement("button");
  button.textContent = "Revisar";
  button.addEventListener("click", () => openReviewer(n));
  card.append(title, countEl, button);
}

async function openReviewer(n) {
  if (!activeJobId) { alert("Nenhum processamento ativo."); return; }
  const pages = await getPages(activeJobId);
  const page = pages.find(p => p.n === n);
  if (!page) { alert("Página não encontrada."); return; }

  const editor = $("editor");
  editor.replaceChildren();
  const heading = document.createElement("h3");
  heading.textContent = `Revisão da página ${n}`;
  editor.append(heading);

  if (!(page.regions || []).length) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = "Esta página não tem trechos de texto detectados.";
    editor.append(empty);
  }

  (page.regions || []).forEach((region, index) => {
    const wrap = document.createElement("div");
    wrap.className = "editRow";
    const original = document.createElement("small");
    original.textContent = "Original: " + (region.text || "—");
    const textarea = document.createElement("textarea");
    textarea.value = region.translation || "";
    textarea.dataset.idx = String(index);
    wrap.append(original, textarea);
    editor.append(wrap);
  });

  const save = document.createElement("button");
  save.textContent = "Salvar revisão e recompor";
  save.onclick = async () => {
    save.disabled = true;
    try {
      editor.querySelectorAll("textarea").forEach(ta => {
        const idx = Number(ta.dataset.idx);
        if (page.regions[idx]) page.regions[idx].translation = ta.value;
      });
      const finalBlob = await recomposeFromClean(page.cleanBlob, page.regions);
      await savePage({ ...page, finalBlob });
      log(`Página ${n} atualizada.`);
    } catch (error) {
      log("Erro ao salvar revisão: " + (error.message || error));
    } finally {
      save.disabled = false;
    }
  };
  const close = document.createElement("button");
  close.className = "ghost";
  close.textContent = "Fechar";
  close.onclick = () => { editor.hidden = true; editor.replaceChildren(); };

  const actions = document.createElement("div");
  actions.className = "controls";
  actions.append(save, close);
  editor.append(actions);
  editor.hidden = false;
}

$("exportBtn").onclick = async () => {
  if (!activeJobId) return;
  const pages = await getPages(activeJobId);
  const value = $("pageRange").value.trim();
  let range = null;
  if (value) {
    const match = value.match(/^(\d+)\s*-\s*(\d+)$/);
    if (!match || Number(match[1]) > Number(match[2])) {
      alert("Intervalo inválido. Use, por exemplo, 1-20.");
      return;
    }
    range = [Number(match[1]), Number(match[2])];
  }
  try {
    stage("exportação");
    log("Montando PDF…");
    const doc = await buildPdf(pages, (i, total) => {
      status(`Exportando página ${i}/${total}`);
      $("progressBar").style.width = `${(i / total) * 100}%`;
    }, range);
    savePdf(doc);
    log("PDF exportado.");
    status("Exportação concluída.");
  } catch (error) {
    log("Falha na exportação: " + (error.message || error));
    status("Erro na exportação.");
  }
};

if (navigator.deviceMemory && navigator.deviceMemory <= 4) {
  document.body.classList.add("lowmem");
  $("modelHint").textContent += " Seu dispositivo tem memória limitada: prefira qualidade 1.5 e lotes de 5 páginas.";
}
window.addEventListener("beforeunload", event => {
  if (running) { event.preventDefault(); event.returnValue = ""; }
});

findResume();
setStartState();
