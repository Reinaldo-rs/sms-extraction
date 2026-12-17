# SMS Extraction

[![CI](https://github.com/Reinaldo-rs/sms-extraction/actions/workflows/ci.yml/badge.svg)](https://github.com/Reinaldo-rs/sms-extraction/actions/workflows/ci.yml)


Extrai **remetente, data e mensagens** de um print (screenshot) de SMS,
usando preprocessamento de imagem + OCR em português (Tesseract) + um
parser de texto com heurísticas documentadas. O resultado sai em JSON e
fica salvo num banco SQLite local.

É um MVP de linha de comando: um print por vez ou uma pasta inteira em
lote, sem API, sem interface web e sem machine learning.

## Como rodar

Pré-requisito: Node.js 18 ou mais novo.

```bash
git clone https://github.com/Reinaldo-rs/sms-extraction.git
cd sms-extraction
npm install

# com uma imagem de exemplo do próprio repositório:
node main.js tests/images/rotation/00-R180Exif.jpeg

# ou com o seu print:
npm run extract -- ./meu-print.png

# lote: todos os prints .jpg/.jpeg/.png de uma pasta, com um JSON por
# print gravado em ./saida com nome padronizado:
node main.js ./meus-prints --saida ./saida
```

Formatos aceitos: `.png`, `.jpg`, `.jpeg`, `.webp` (até 10MB).
O modelo de OCR em português (`por.traineddata`) já vem no repositório,
então nada é baixado na primeira execução.

Opções:

- `--saida <pasta>` — grava um JSON por print nessa pasta, com nome
  padronizado `YYYY-MM-DD_Remetente_Nmsgs.json` (ex.:
  `2026-12-14_522_1msg.json`). Data sem ano, data ausente ou remetente
  ausente geram nome honesto, sem inventar: `sem-ano-19-01_Claro_2msgs.json`,
  `sem-data_522_1msg.json`, `2026-12-14_sem-remetente_1msg.json`. Nome
  repetido no lote ganha sufixo (`-2`, `-3`).
- `--sem-salvar` — não grava o resultado no banco
- `--verbose` — mostra logs de progresso no stderr (o stdout continua JSON puro)
- `--help` — mostra o uso

**Modo lote:** passando uma pasta em vez de um arquivo, todos os prints
`.jpg`/`.jpeg`/`.png` dela são processados (sem recursão), sem parar no
primeiro erro. O stdout traz um resumo JSON com total, sucessos, falhas
e o resultado de cada arquivo (remetente, data, nº de mensagens, status
e caminho do JSON gravado, quando `--saida` é usado). Se algum print
falhar, o resumo sai mesmo assim e o código de saída é 1.

Sem argumento, o comando mostra o uso e sai com código 2. Arquivo
inexistente ou formato inválido gera erro claro e código 1.

## Exemplo de saída

Saída real de `node main.js tests/images/rotation/00-R180Exif.jpeg --sem-salvar`
(campos `id` e `tempoProcessamentoMs` omitidos, texto do OCR resumido):

```json
{
  "arquivo": "00-R180Exif.jpeg",
  "remetente": "Claro",
  "data": "19/01",
  "dataEstimada": false,
  "mensagens": [
    {
      "hora": "09:07",
      "corpo": "No Claro controle, voce tem 20GB + 30 dias do App Claro tv+ e Globoplay pra maratonar muito por APENAS R$29,90/ sm Mes. Contrate agora: (*%) claro.com.br/céfvO"
    },
    {
      "hora": "13:27",
      "corpo": "Assista videos, acumule moedas e troque por internet gratis sem precisar baixar nada com o Prezao sm FreeWeb https://prezaofree PO) .page.link/5S4650"
    }
  ],
  "confianca": {
    "geral": 0.78,
    "remetente": 0.75,
    "data": 0.6,
    "mensagens": 1,
    "ocr": 0.8
  },
  "status": "processed",
  "validacao": { "limiarConfianca": 0.6, "problemas": [] },
  "avisos": [],
  "ocr": { "texto": "= oe“ /4dhos\n€& Claro ...", "palavras": 41 },
  "preprocessamento": {
    "qualidade": { "score": 0.813, "grade": "B" },
    "rotacao": { "angulo": 0, "metodo": "exif", "aplicada": true }
  },
  "salvoNoBanco": false
}
```

Repare que o corpo das mensagens carrega o ruído do OCR do jeito que ele
veio (`sm Mes`, `céfvO`): o projeto não inventa nem "corrige" o texto.
Linhas de interface da tela (campo "Enviar mensagem", ícones lidos como
símbolos) são removidas do corpo, sem comer texto real. Quando remetente
ou data não são identificados, eles voltam `null`, com confiança 0 e um
aviso explicando — nunca um valor chutado. Linha de lixo de OCR da barra
de status (ex.: `SER ADO E EXT`) é rejeitada como remetente; shortcode
numérico no cabeçalho (ex.: `522`) é reconhecido mesmo quando o ícone ao
lado cola um dígito espúrio na frente (`1522` vira `522`, com aviso).
Data sem ano no print (como `19/01` acima) continua sem ano.

**Data estimada pelo dia da semana:** quando o print mostra só o dia da
semana (`segunda-feira • 16:34`), a data é estimada a partir da data do
arquivo do print — EXIF `DateTimeOriginal` se existir, senão a data de
modificação do arquivo. Vale a ocorrência mais recente daquele dia da
semana na data do arquivo ou antes dela. O resultado marca
`"dataEstimada": true`, a confiança da data é menor (0,45) e um aviso
explica a regra e a data de referência usada. `Hoje`/`ontem` seguem a
mesma lógica. Sem data de referência, a data continua `null`.

**Validação e status `review`:** depois do parser, uma validação leve
confere a extração: remetente ausente, nenhuma mensagem, data futura em
relação à data do arquivo, horários fora de ordem, mensagens duplicadas
adjacentes, corpo truncado (reticências ou curto demais) e corpo com
muitos caracteres inválidos. Cada problema entra estruturado em
`validacao.problemas` (`codigo`, `severidade`, `mensagem`) e também nos
`avisos`. Se houver problema relevante **ou** a confiança geral ficar
abaixo do limiar de **0,6**, o status salvo no SQLite é `review`
(precisa de revisão humana); senão, `processed`. É o sistema sabendo
quando não confiar no próprio resultado — por exemplo, o print
`03.jpg` dos testes sai com remetente `null`, confiança 0,48 e status
`review`.

## Avaliação com métricas medidas

`npm run avaliar` roda o pipeline nos prints de teste do repositório e
confere remetente, data e mensagens (quantidade e horários) contra um
gabarito manual (`tests/datasets/avaliacao/groundTruth.json`). Resultado
medido em 2026-12-17:

| Campo | Acerto |
| :--- | :--- |
| Remetente | 3/4 |
| Data | 4/4 |
| Mensagens | 4/4 |

A única falha é o remetente do `03.jpg`: nessa rotação o OCR truncou o
cabeçalho para "52" e o parser prefere devolver `null` (status `review`)
a inventar o 522. Dataset pequeno — são os 4 prints de teste do repo,
com a data de referência fixada no gabarito para o resultado ser
determinístico. É número medido, não promessa de acurácia geral.

## Como funciona

```
print ──► preprocessamento ──► OCR (Tesseract, por) ──► parser ──► JSON + SQLite
          qualidade, rotação,                            remetente,
          contraste, nitidez                             data, mensagens
```

| Parte | Onde | O que faz |
| :--- | :--- | :--- |
| Preprocessamento | `src/preprocessing/` | Analisa qualidade (`qualityAnalyzer` + `qualityPolicy`), detecta rotação (EXIF e OCR em múltiplos ângulos) e melhora a imagem com Sharp |
| OCR | `src/ocr/tesseractOCR.js` | Tesseract.js com cache, timeout e filtragem de palavras |
| Parser | `src/processor/smsParser.js` | Extrai remetente/data/mensagens do texto com heurísticas documentadas no próprio arquivo (validação do remetente, data estimada pelo dia da semana, limpeza de interface) |
| Validação | `src/processor/validation.js` | Regras leves pós-extração e status `processed`/`review` por confiança (limiar 0,6) |
| Pipeline | `src/processor/extractImage.js` | Liga preprocessamento + OCR + parser + validação + banco; usado pelo arquivo único, pelo lote e pela avaliação |
| Nome de saída | `src/processor/outputName.js` | Nome padronizado do JSON (`YYYY-MM-DD_Remetente_Nmsgs.json`), honesto quando falta data/remetente |
| Data do arquivo | `src/processor/fileDate.js` | Data de referência do print (EXIF ou modificação do arquivo) para estimar a data pelo dia da semana |
| Banco | `src/storage/database.js` | SQLite (`data/extractions.db`) com CRUD das extrações |
| CLI | `main.js` | Liga tudo: valida a imagem, roda o pipeline, imprime JSON |

Estrutura real do repositório:

```
sms-extraction/
├── main.js                  # CLI: arquivo único e lote
├── scripts/avaliar.js       # avaliação contra o gabarito (npm run avaliar)
├── config.js                # configuração (variáveis de ambiente)
├── por.traineddata          # modelo OCR português do Tesseract
├── src/
│   ├── preprocessing/       # qualidade, rotação, melhoria de imagem
│   ├── ocr/                 # engine Tesseract
│   ├── processor/           # parser, validação, pipeline, nome de saída
│   ├── storage/             # SQLite
│   └── utils/               # logger
├── tests/
│   ├── processor/           # testes unitários do parser
│   ├── cli/                 # testes do CLI (incl. pipeline numa imagem real)
│   ├── preprocessing/       # smoke test manual
│   └── images/rotation/     # prints de exemplo/teste
├── docs/                    # documentação de planejamento (ver nota abaixo)
├── examples/                # exemplo do pipeline de qualidade
└── scripts/                 # calibrador de thresholds de OCR
```

## Testes

```bash
npm test                    # parser + validação + lote + CLI (40 testes)
npm run lint                # ESLint
npm run avaliar             # métricas contra o gabarito manual
npm run test:preprocessing  # smoke test visual de preprocessamento + OCR
npm run test:ocr            # roda o CLI na imagem de exemplo
```

## Limitações conhecidas

- **OCR manda no resultado.** Print borrado, cortado ou muito comprimido
  gera texto com erros, e o parser trabalha com o que o OCR entregou.
  Prints girados sem EXIF dependem da detecção de rotação por OCR, que
  pode errar o ângulo em imagens com pouco texto.
- **Parser é heurístico**, pensado para o layout comum dos apps de
  mensagens (remetente no topo, separadores de data/hora entre
  mensagens). Layouts muito diferentes podem juntar mensagens ou perder
  o remetente — nesses casos ele prefere devolver `null` a chutar.
- **Lote sem recursão e sem paralelismo:** a pasta é processada print a
  print, na ordem do nome; subpastas não são varridas. Não há API.
- **Validação é leve:** ela aponta suspeita (status `review`), mas não
  corrige nada sozinha; a revisão continua sendo humana.
- A confiança retornada é uma estimativa das heurísticas, não uma
  probabilidade calibrada.

## Documentação antiga

A pasta `docs/` guarda o planejamento original do projeto (2025),
incluindo ideias que **não** foram implementadas, como machine learning,
API REST e serviços Python. Ela fica como registro/roadmap; o que vale
para o MVP atual é este README e o código.

## Licença

MIT — veja [LICENSE](LICENSE).
