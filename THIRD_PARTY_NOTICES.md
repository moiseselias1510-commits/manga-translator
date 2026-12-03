# THIRD_PARTY_NOTICES — MangaTradutor

Este projeto não inclui os pesos dos modelos no repositório; eles são obtidos de fontes externas durante a execução. Confira sempre os avisos e termos das revisões efetivamente utilizadas antes de redistribuir ou usar comercialmente.

## Modelos

### OptimaMT/en-pt
- Fonte: https://huggingface.co/OptimaMT/en-pt
- Tarefa: tradução inglês → português; compatível com Transformers.js 3.x conforme o model card.
- Prefixo de idioma: `>>pt_br<<`.
- Licença declarada no Hugging Face: CC BY 4.0.
- Créditos indicados pelo model card: pesos OPUS-MT/Universidade de Helsinki e export ONNX Xenova; consulte a página do modelo para atribuições completas.

### ogkalu/comic-text-and-bubble-detector
- Fonte: https://huggingface.co/ogkalu/comic-text-and-bubble-detector
- Arquivo utilizado: `detector_int8.onnx`.
- Classes do `config.json`: 0=bubble, 1=text_bubble, 2=text_free.
- Licença declarada atualmente no repositório: Apache-2.0.
- A saída ONNX e as classes devem ser verificadas contra a versão do arquivo efetivamente baixado.

### Carve/LaMa-ONNX
- Fonte: https://huggingface.co/Carve/LaMa-ONNX
- O arquivo `lama_fp32.onnx` tem entrada fixa de 512×512 e o repositório declara Apache-2.0.
- O recurso LaMa está desativado nesta versão do aplicativo até que o pré e pós-processamento sejam validados.

## Bibliotecas via CDN

| Biblioteca | Uso | Licença declarada pelo projeto |
|---|---|---|
| PDF.js 3.11.174 | Leitura/renderização de PDF | Apache-2.0 |
| Tesseract.js 5 | OCR | Apache-2.0 |
| Transformers.js 3.7.2 | Pipeline de tradução | Apache-2.0 |
| ONNX Runtime Web 1.20.1 | Inferência ONNX | MIT |
| OpenCV.js 4.9.0 | Inpainting Telea | Apache-2.0 |
| jsPDF 2.5.1 | Exportação PDF | MIT |

A tabela é informativa, não substitui os textos oficiais das licenças. Ao redistribuir, mantenha as atribuições e consulte os avisos de cada dependência e modelo.
