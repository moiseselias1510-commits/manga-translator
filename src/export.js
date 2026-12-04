// src/export.js — monta o PDF final com jsPDF.
// Correções: o canvas é passado direto ao jsPDF (sem toDataURL, que gerava
// strings base64 gigantes e estourava a memória em páginas grandes), o bitmap
// é sempre fechado e o canvas é descartado após cada página.

import { CDNS } from "../models/models.config.js";
import { loadGlobal } from "./libload.js";

export async function buildPdf(pages, onProgress, range = null) {
  const jspdf = await loadGlobal(CDNS.jspdf, "jspdf");
  const JsPDF = jspdf.jsPDF || jspdf;
  if (!JsPDF) throw new Error("jsPDF não foi carregado corretamente.");
  if (range && (range[0] < 1 || range[1] < range[0])) throw new Error("Intervalo de páginas inválido.");

  const selected = pages
    .filter(p => p.finalBlob && (!range || (p.n >= range[0] && p.n <= range[1])))
    .sort((a, b) => a.n - b.n);
  if (!selected.length) throw new Error("Nenhuma página pronta dentro do intervalo.");

  let doc = null;
  for (let i = 0; i < selected.length; i++) {
    const p = selected[i];
    const w = Math.max(1, Math.round(p.width));
    const h = Math.max(1, Math.round(p.height));
    const orientation = w > h ? "landscape" : "portrait";

    if (!doc) doc = new JsPDF({ orientation, unit: "px", format: [w, h], hotfixes: ["px_scaling"], compress: true });
    else doc.addPage([w, h], orientation);

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { alpha: false });
    let bitmap = null;
    try {
      bitmap = await createImageBitmap(p.finalBlob);
      ctx.drawImage(bitmap, 0, 0, w, h);
      // Passar o canvas evita a base64 intermediária.
      doc.addImage(canvas, "JPEG", 0, 0, w, h, `p${p.n}`, "FAST");
    } finally {
      try { bitmap?.close?.(); } catch {}
      canvas.width = canvas.height = 0;
    }
    onProgress?.(i + 1, selected.length);
    await new Promise(r => setTimeout(r, 0)); // devolve o controle ao navegador
  }
  return doc;
}

export function savePdf(doc, name = "manga-traduzido-ptbr.pdf") {
  doc.save(name);
}
