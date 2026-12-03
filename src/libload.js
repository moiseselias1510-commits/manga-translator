// src/libload.js — carregador único de bibliotecas via CDN (cache de promessa).
// Usado por export.js (jsPDF), ocr.js (Tesseract) e inpaint.js (OpenCV/ORT).

const _loaded = new Map();

export function loadScript(src) {
  if (_loaded.has(src)) return _loaded.get(src);
  const p = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.onload = () => resolve(src);
    s.onerror = () => { _loaded.delete(src); reject(new Error("Falha ao carregar: " + src)); };
    document.head.append(s);
  });
  _loaded.set(src, p);
  return p;
}

/** Carrega uma biblioteca UMD exposta em window[globalName]. */
export async function loadGlobal(src, globalName) {
  if (window[globalName]) return window[globalName];
  await loadScript(src);
  if (!window[globalName]) throw new Error(`${globalName} não ficou disponível após carregar ${src}`);
  return window[globalName];
}
