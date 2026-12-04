// models/models.config.js — IDs, URLs, licenças e limites de memória.
// Nenhum modelo é armazenado neste repositório: tudo é baixado de fontes públicas
// na primeira utilização e mantido em cache pelo navegador.

export const MODELS = {
  // Tradução EN→PT-BR executada com Transformers.js v3 no navegador.
  // Pesos de Helsinki-NLP/opus-mt-en-ROMANCE (CC BY 4.0) → export ONNX.
  translator: {
    id: "OptimaMT/en-pt",
    task: "translation",
    dtype: "q8",
    prefix: ">>pt_br<<",
    license: "CC BY 4.0",
    credits: [
      "Pesos: Helsinki-NLP/opus-mt-en-ROMANCE — University of Helsinki (CC BY 4.0)",
      "Exportação ONNX: Xenova/opus-mt-en-ROMANCE (CC BY 4.0)",
      "Reconstrução leve do decoder: OptimaMT (AmerAlreyahi)",
    ],
  },

  // Detector de balões/textos de quadrinhos (RT-DETR-v2 r50vd, ~43 MB int8).
  // Classes: 0=bubble, 1=text_bubble, 2=text_free (texto fora de balão / efeito sonoro).
  detector: {
    id: "ogkalu/comic-text-and-bubble-detector",
    url: "https://huggingface.co/ogkalu/comic-text-and-bubble-detector/resolve/e54ee15be0dde1f47a919b49f4aa316682b928fc/detector_int8.onnx",
    sizeMB: 42,
    inputSize: 640,
    labels: ["bubble", "text_bubble", "text_free"],
    license: "Apache-2.0",
  },

  // Inpainting opcional (LaMa). Continua desativado até ser validado.
  inpainter: {
    id: "Carve/LaMa-ONNX",
    url: "https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx",
    sizeMB: 199,
    inputSize: 512,
    license: "Apache-2.0 (porta ONNX do modelo original SDE/Linux-AND)",
  },
};

export const CDNS = {
  transformers: "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2",
  ortDist: "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/",
  opencv: "https://docs.opencv.org/4.9.0/opencv.js",
  pdfjs: "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js",
  pdfjsWorker: "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js",
  tesseract: "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js",
  // ATENÇÃO: corePath precisa terminar com "/" e apontar para a versão exata,
  // senão o Tesseract procura tesseract-core-simd.wasm em uma URL inexistente.
  tesseractCore: "https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1/",
  jspdf: "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js",
  // Diretório dos dados de idioma (o Tesseract acrescenta "eng.traineddata.gz").
  tesseractLangPath: "https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int/",
  tesseractLang: "eng",
};

// Limites usados para manter o navegador responsivo e a memória sob controle.
export const LIMITS = {
  // Teto de pixels por página renderizada (~12 MP ≈ 2000×6000). Acima disso a
  // escala é reduzida automaticamente para não estourar a memória.
  maxPagePixels: 12_000_000,
  // Lado máximo da imagem enviada ao detector (o modelo redimensiona para 640).
  detectMaxSide: 1280,
  // Bloco máximo de inpainting: cada chamada síncrona do OpenCV fica em ~384² px.
  inpaintTile: 384,
  // Proporção máxima de pixels marcados na máscara. Acima disso a região é
  // considerada desenho (não texto) e é preservada em vez de apagada.
  maskMaxRatio: 0.55,
  // Tempo máximo sem NENHUMA mensagem do worker antes de abortar (watchdog).
  translateIdleTimeout: 180_000,
  detectIdleTimeout: 120_000,
  prepareIdleTimeout: 300_000,
};
