# MangaTradutor

Aplicação experimental, estática e sem backend para processar PDFs de mangá no navegador. O GitHub Pages hospeda apenas HTML, CSS e JavaScript; OCR, inferência e composição das páginas acontecem no dispositivo do visitante.

## O que está implementado

- Leitura e renderização de PDF com PDF.js, uma página por vez.
- Detecção de balões/textos com ONNX Runtime Web e modelo RT-DETR referenciado em `models/models.config.js`.
- OCR em inglês por recortes com Tesseract.js.
- Tradução EN → PT-BR com Transformers.js, no navegador.
- Limpeza experimental das caixas OCR usando OpenCV.js/Telea.
- Montagem das páginas e exportação para PDF com jsPDF.
- Persistência local das páginas concluídas e metadados do trabalho em IndexedDB.
- Retomada mediante seleção do mesmo arquivo (nome, tamanho e data de modificação são conferidos).
- Revisão manual do texto traduzido antes de exportar.

## Limitações importantes

1. **Não é totalmente offline na primeira utilização.** É necessário internet para carregar bibliotecas e baixar os pesos dos modelos. Depois, o navegador pode manter parte dos arquivos em cache, mas o cache não é garantido nem permanente.
2. **GitHub Pages não executa IA no servidor.** O desempenho depende do computador, navegador, memória e suporte a WebGPU/WASM.
3. **Mais de 50 páginas é um objetivo de uso, não uma garantia universal.** O processamento ocorre página a página e salva o resultado no IndexedDB, mas a renderização/exportação de PDFs grandes ainda pode consumir bastante RAM. Teste com cópia do documento e qualidade 1.5 primeiro.
4. **A detecção e o OCR podem errar.** Balões sobrepostos, fontes desenhadas, texto vertical, efeitos sonoros e páginas com muitos detalhes podem gerar resultados incompletos.
5. **A limpeza Telea é experimental.** A máscara adaptativa pode apagar partes do desenho junto com letras, especialmente em fundos texturizados. Revise todas as páginas antes de usar o PDF.
6. **LaMa está explicitamente desativado na interface.** O código anterior não aplicava a máscara e o recorte de maneira segura ao modelo; não foi mantido como opção funcional até validar entradas, saídas e redimensionamento.
7. A exportação gera páginas rasterizadas em JPEG dentro de um PDF; o texto final não é selecionável.
8. A retomada confere metadados do arquivo, não um hash criptográfico completo. Use exatamente o mesmo PDF para retomar.

## Publicar no GitHub Pages

1. Crie um repositório GitHub.
2. Envie o conteúdo desta pasta para a raiz do repositório (o `index.html` precisa ficar na raiz publicada).
3. Abra **Settings → Pages**.
4. Em **Build and deployment**, selecione **Deploy from a branch**.
5. Escolha a branch principal e a pasta `/ (root)`, depois salve.
6. Aguarde a publicação e abra a URL fornecida pelo GitHub Pages.

Não é necessário executar `npm install` para publicar. O `package.json` existe para executar os testes e verificações localmente.

## Verificações locais

Com Node.js 18 ou superior:

```bash
npm test
npm run check
```

Para testar no computador, use um servidor HTTP local (não abra `index.html` diretamente como `file://`, pois módulos, workers e modelos exigem contexto HTTP/HTTPS). Exemplo:

```bash
npx serve .
```

## Privacidade

O PDF e as páginas processadas não são enviados a um servidor próprio. Bibliotecas e pesos são baixados de CDNs e do Hugging Face. A aplicação usa IndexedDB do navegador para guardar resultados localmente. Não use computadores compartilhados sem limpar os dados do site ao terminar.

## Licenças

Consulte `THIRD_PARTY_NOTICES.md` e as licenças/model cards atuais dos pesos antes de redistribuir ou usar comercialmente. As condições dos modelos podem mudar; não presuma que a licença do código da aplicação cobre os modelos.
