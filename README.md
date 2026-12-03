# MangaTradutor

Aplicação estática para auxiliar na tradução de PDFs de mangá do inglês para português brasileiro. A leitura do PDF, OCR, inferência e composição acontecem no navegador. Não há servidor próprio, conta, chave de API ou cobrança da aplicação. É necessária conexão com a internet para carregar bibliotecas e baixar os modelos na primeira execução.

## Como funciona

1. PDF.js renderiza as páginas do documento.
2. Um detector ONNX tenta localizar texto em balões e texto solto.
3. Tesseract.js reconhece o inglês nas regiões detectadas.
4. OptimaMT/en-pt traduz as frases com Transformers.js e ONNX Runtime.
5. OpenCV.js aplica inpainting Telea nas regiões de texto detectadas.
6. O texto traduzido é desenhado sobre as páginas e jsPDF gera o arquivo final.
7. IndexedDB armazena páginas e progresso para permitir recuperação após recarregar a página.

## Publicar no GitHub Pages

1. Crie um repositório público chamado `MangaTradutor` no GitHub.
2. Extraia o ZIP e envie **o conteúdo da pasta** para a raiz do repositório (o `index.html` deve ficar na raiz, não dentro de uma segunda pasta).
3. Abra **Settings → Pages**.
4. Em Build and deployment, selecione **Deploy from a branch**, branch `main`, pasta `/(root)` e salve.
5. Aguarde a publicação e abra `https://SEU-USUARIO.github.io/MangaTradutor/`.

O projeto não precisa de build nem de instalação de dependências para ser hospedado. Para executar os testes localmente, use Node.js 20 ou superior: `npm test` e `npm run check`.

## Privacidade e limites

Os arquivos e o texto reconhecido não são enviados a uma API de tradução. Os navegadores baixam scripts, pesos de modelos e dados de idioma de CDNs e do Hugging Face. O primeiro carregamento pode ser demorado. O cache é controlado pelo navegador e pode ser apagado pelo usuário.

A detecção e o OCR não são perfeitos. A limpeza atual usa caixas de texto aproximadas como máscara, podendo apagar partes do desenho dentro dessas caixas. O modo LaMa foi deixado desativado porque sua entrada fixa 512×512 e seu pré/pós-processamento precisam de validação adicional. O texto do PDF exportado é rasterizado e não selecionável. Faça revisão manual antes de usar o resultado.

A inferência WebGPU depende do suporte do navegador e do dispositivo; caso contrário, o runtime usa WASM. O desempenho e a memória variam bastante conforme o PDF, o tamanho das páginas e o hardware. Comece com lotes pequenos em dispositivos limitados.

## Estrutura

```text
MangaTradutor/
├── index.html
├── style.css
├── package.json
├── README.md
├── THIRD_PARTY_NOTICES.md
├── models/models.config.js
├── src/
│   ├── app.js
│   ├── pipeline.js
│   ├── pdfio.js
│   ├── ocr.js
│   ├── inpaint.js
│   ├── render.js
│   ├── textfit.js
│   ├── export.js
│   ├── idb.js
│   └── queue.js
├── workers/
│   ├── detector.worker.js
│   └── translator.worker.js
└── tests/textfit.test.mjs
```

## Aviso

Este é um projeto experimental. Os modelos podem mudar, URLs externas podem ficar indisponíveis e o formato ONNX do detector deve ser conferido contra a revisão efetivamente baixada. Não há garantia de tradução perfeita nem de reconstrução visual sem artefatos.
