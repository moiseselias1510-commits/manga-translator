// models/models.config.js — IDs, URLs e licenças verificados em 2026-12-03.
// Nenhum modelo é armazenado neste repositório: tudo é baixado de fontes públicas
// na primeira utilização e mantido em cache pelo navegador.

export const MODELS = {
  // Tradução EN→PT-BR executada com Transformers.js v3 no navegador.
  // Sucessor de Opus-MT en-ROMANCE; exige o prefixo ">>pt_br<<" em cada frase.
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
    license: "Apache-2.0 (conforme model card consultado em 03/12/2026)",
  },

  // Inpainting opcional (LaMa big-lama fp32, ~199 MB, entrada fixa 512×512, opset 17).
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
  tesseract: "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js",
  tesseractCore: "https://cdn.jsdelivr.net/npm/tesseract.js-core@5",
  jspdf: "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js",
  // Dados de OCR em inglês (melhor qualidade) servidos pela própria Tesseract.js.
  engTraineddata: "https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int/eng.traineddata.gz",
};
 
