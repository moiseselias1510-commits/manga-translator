// tests/textfit.test.mjs — testes unitários das funções puras de layout.
import { test } from "node:test";
import assert from "node:assert/strict";
import { wrapText, fitFontSize, safeBox, luminance, readingOrder, assignOcrToBubbles } from "../src/textfit.js";

const measure = (t, size = 10) => t.length * size * 0.5; // largura simulada

test("wrapText quebra linhas longas e mantém palavras inteiras", () => {
  const lines = wrapText("um dois tres quatro cinco seis", measure, 70);
  assert.ok(lines.length >= 2);
  for (const l of lines) assert.ok(measure(l) <= 70);
  assert.equal(lines.join(" "), "um dois tres quatro cinco seis");
});

test("fitFontSize reduz a fonte até caber na caixa", () => {
  const { size, lines } = fitFontSize("a ".repeat(80), measure, 100, 40, { start: 20, min: 6 });
  assert.ok(size >= 6);
  assert.ok(lines.length * size * 1.12 <= 40 * 0.9 || size === 6);
});

test("safeBox recolhe a caixa com margem e nunca fica negativa", () => {
  const b = safeBox({ x0: -5, y0: -5, x1: 50, y1: 60 }, 100, 100, 2);
  assert.deepEqual(b, { x: 0, y: 0, w: 48, h: 58 });
});

test("luminance distingue preto de branco", () => {
  assert.ok(luminance(0, 0, 0) < 110);
  assert.ok(luminance(255, 255, 255) > 200);
});

test("readingOrder ordena por coluna da esquerda para a direita", () => {
  const pageW = 400;
  const regions = [
    { bbox: { x0: 10, y0: 300, x1: 90, y1: 320 } },   // coluna 0, baixo
    { bbox: { x0: 10, y0: 50, x1: 90, y1: 70 } },     // coluna 0, cima
    { bbox: { x0: 250, y0: 50, x1: 330, y1: 70 } },   // coluna 2
  ];
  const sorted = readingOrder(regions, pageW);
  assert.equal(sorted[0].bbox.y0, 50);
  assert.equal(sorted[2].bbox.x0, 250);
});

test("assignOcrToBubbles classifica dentro/fora do balão", () => {
  const ocr = [{ text: "hi", bbox: { x0: 20, y0: 20, x1: 60, y1: 30 } }];
  const bubbles = [{ x0: 0, y0: 0, x1: 100, y1: 50 }];
  const res = assignOcrToBubbles(ocr, bubbles);
  assert.equal(res[0].kind, "bubble");
  const res2 = assignOcrToBubbles([{ text: "boom", bbox: { x0: 200, y0: 200, x1: 260, y1: 210 } }], bubbles);
  assert.equal(res2[0].kind, "text_free");
});

import { pageBatches } from "../src/pdfio.js";
import { fileFingerprint } from "../src/pipeline.js";

test("pageBatches cobre todas as páginas sem repetir", () => {
  assert.deepEqual([...pageBatches(12, 5)], [[1,2,3,4,5],[6,7,8,9,10],[11,12]]);
  assert.deepEqual([...pageBatches(0, 5)], []);
});

test("fileFingerprint diferencia arquivos com metadados diferentes", () => {
  assert.notEqual(
    fileFingerprint({name:"manga.pdf",size:100,lastModified:1}),
    fileFingerprint({name:"manga.pdf",size:101,lastModified:1})
  );
});
