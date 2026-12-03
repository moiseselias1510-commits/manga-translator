# THIRD_PARTY_NOTICES — MangaTradutor

Este projeto não distribui nenhum modelo de IA: todos são baixados de repositórios
públicos na primeira utilização. Créditos e licenças:

## Modelos

### OptimaMT/en-pt — tradução EN→PT-BR
- Fonte: https://huggingface.co/OptimaMT/en-pt
- Pesos originais: Helsinki-NLP/opus-mt-en-ROMANCE, Universidade de Helsinki — **CC BY 4.0**
- Exportação ONNX: Xenova/opus-mt-en-ROMANCE — **CC BY 4.0**
- Reconstrução leve do decoder: OptimaMT (AmerAlreyahi) — **CC BY 4.0**
- Uso: iniciar cada frase com o prefixo `>>pt_br<<` ( Transformers.js 3.x ).

### ogkalu/comic-text-and-bubble-detector — detecção de balões/textos
- Fonte: https://huggingface.co/ogkalu/comic-text-and-bubble-detector
- Arquitetura: RT-DETR-v2 r50vd fine-tuned (~11k imagens de mangá/webtoon/quadrinhos)
- Arquivo usado: `detector_int8.onnx` (~43 MB), classes 0=bubble, 1=text_bubble, 2=text_free
- Licença: Apache-2.0, conforme model card consultado em 03/12/2026. Arquivo `detector_int8.onnx` fixado no commit `e54ee15be0dde1f47a919b49f4aa316682b928fc`.

### Carve/LaMa-ONNX — inpainting (opcional)
- Fonte: https://huggingface.co/Carve/LaMa-ONNX
- Porta ONNX do modelo big-lama (advimman/lama), arquivo `lama_fp32.onnx` (~199 MB),
  entrada fixa 512×512, opset 17.
- Licença: Apache-2.0 (porta ONNX); verifique a licença do modelo original SDE/Linux-AND
  antes de uso comercial.

## Bibliotecas (via CDN)

| Biblioteca | Uso | Licença |
|---|---|---|
| PDF.js 3.11.174 (cdnjs) | leitura/render de PDF | Apache-2.0 |
| Tesseract.js 5 (+ tesseract.js-core, tessdata eng) | OCR | Apache-2.0 |
| Transformers.js 3.7.2 (jsDelivr) | tradução local | Apache-2.0 |
| ONNX Runtime Web 1.20.1 (jsDelivr) | detector e LaMa | MIT |
| OpenCV.js 4.9.0 (docs.opencv.org) | máscara e inpaint Telea | Apache-2.0 |
| jsPDF 2.5.1 (cdnjs) | geração do PDF final | MIT |

Se você redistribuir este projeto, mantenha as atribuições acima e respeite as licenças
de cada componente. Processe apenas mangás que você tenha o direito de traduzir.
