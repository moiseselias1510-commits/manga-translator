// models/models.config.classic.js — cópia "script clássico" de models.config.js.
// Workers carregados com importScripts() (detector e limpeza) não podem usar
// `import`, e o redirecionamento de módulo não funciona dentro de importScripts
// em todos os navegadores. Este arquivo expõe self.MODELS_CONFIG.
//
// Mantenha os valores idênticos aos de models.config.js.

self.MODELS_CONFIG = {
  MODELS: {
    translator: {
      id: "OptimaMT/en-pt",
      task: "translation",
      dtype: "q8",
      prefix: ">>pt_br<<",
    },
    detector: {
      id: "ogkalu/comic-text-and-bubble-detector",
      url: "https://huggingface.co/ogkalu/comic-text-and-bubble-detector/resolve/e54ee15be0dde1f47a919b49f4aa316682b928fc/detector_int8.onnx",
      inputSize: 640,
      labels: ["bubble", "text_bubble", "text_free"],
    },
  },
  CDNS: {
    ortDist: "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/",
  },
};
