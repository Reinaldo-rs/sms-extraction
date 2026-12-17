#!/usr/bin/env node
/**
 * CLI do sms-extraction (MVP).
 *
 * Uso:
 *   node main.js <imagem> [--sem-salvar] [--verbose]
 *   npm run extract -- <imagem>
 *
 * Roda preprocessamento + OCR (Tesseract, português) + parser de SMS,
 * salva o resultado no SQLite (data/extractions.db) e imprime o JSON
 * no stdout. Logs de progresso vão para o stderr apenas com --verbose,
 * para o stdout continuar sendo JSON puro (dá para redirecionar/pipar).
 */
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { randomUUID } from 'crypto'
import config from './config.js'
import Preprocessor from './src/preprocessing/preprocessor.js'
import TesseractEngine from './src/ocr/tesseractOCR.js'
import { parseSmsText } from './src/processor/smsParser.js'
import { getFileReferenceDate } from './src/processor/fileDate.js'
import DatabaseManager from './src/storage/database.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const VALID_EXTS = ['.png', '.jpg', '.jpeg', '.webp']

function printUsage() {
  console.error(`Uso: node main.js <imagem> [--sem-salvar] [--verbose]

Extrai remetente, data e mensagens de um print de SMS e imprime o
resultado em JSON no stdout, salvando também no banco SQLite local.
Se o print mostra só o dia da semana, a data é estimada a partir da
data do arquivo (EXIF ou modificação) e marcada como dataEstimada.

Argumentos:
  <imagem>       Caminho do print (.png, .jpg, .jpeg ou .webp, até 10MB)
  --sem-salvar   Não grava o resultado no banco de dados
  --verbose      Mostra logs de progresso no stderr
  --help         Mostra esta ajuda

Exemplo:
  node main.js tests/images/rotation/03.jpg
  npm run extract -- ./meu-print.png`)
}

function fail(message) {
  console.error(`Erro: ${message}`)
  process.exit(1)
}

async function main() {
  const args = process.argv.slice(2)
  if (args.includes('--help') || args.includes('-h')) {
    printUsage()
    return
  }
  const verbose = args.includes('--verbose')
  const save = !args.includes('--sem-salvar')
  const imageArg = args.find(a => !a.startsWith('--'))

  if (!imageArg) {
    printUsage()
    process.exit(2)
  }

  const imagePath = path.resolve(imageArg)
  if (!fs.existsSync(imagePath)) {
    fail(`arquivo não encontrado: ${imageArg}`)
  }
  const ext = path.extname(imagePath).toLowerCase()
  if (!VALID_EXTS.includes(ext)) {
    fail(`formato inválido: ${ext || '(sem extensão)'}. Aceitos: ${VALID_EXTS.join(', ')}`)
  }

  const startedAt = Date.now()
  const log = verbose ? (...a) => console.error(...a) : () => {}

  const engine = new TesseractEngine({
    enableLogs: verbose,
    lang: config.ocr.tesseract.lang,
    // Usa o por.traineddata que já vem no repositório (sem baixar nada)
    langPath: __dirname,
    gzip: false,
    cachePath: path.join(__dirname, 'data', 'tess-cache')
  })
  const preprocessor = new Preprocessor(
    {
      enableLogs: verbose,
      rotation: { enableLogs: verbose },
      enhancement: { enableLogs: verbose }
    },
    engine
  )

  let db = null
  try {
    log('Preprocessando imagem...')
    const preprocessed = await preprocessor.process(imagePath)

    log('Rodando OCR...')
    const ocr = await engine.extract(preprocessed.processed.buffer)

    log('Interpretando texto...')
    const reference = getFileReferenceDate(imagePath)
    const parsed = parseSmsText(ocr.fullText, {
      referenceDate: reference ? reference.date : null
    })
    const processingTime = Date.now() - startedAt

    const result = {
      id: randomUUID(),
      arquivo: path.basename(imagePath),
      remetente: parsed.sender,
      data: parsed.date,
      dataEstimada: parsed.dateEstimated,
      mensagens: parsed.messages,
      confianca: {
        geral: parsed.confidence.overall,
        remetente: parsed.confidence.sender,
        data: parsed.confidence.date,
        mensagens: parsed.confidence.messages,
        ocr: Math.round(ocr.confidence * 100) / 100
      },
      avisos: parsed.warnings,
      ocr: {
        texto: ocr.fullText.trim(),
        palavras: ocr.wordCount
      },
      preprocessamento: {
        qualidade: preprocessed.quality
          ? { score: preprocessed.quality.score, grade: preprocessed.quality.grade }
          : null,
        rotacao: preprocessed.rotation
          ? { angulo: preprocessed.rotation.angle, metodo: preprocessed.rotation.method, aplicada: Boolean(preprocessed.rotation.needsRotation) }
          : null
      },
      tempoProcessamentoMs: processingTime,
      salvoNoBanco: false
    }

    if (save) {
      db = new DatabaseManager(config.database.path, { quiet: !verbose })
      db.createTables()
      db.insertExtraction({
        id: result.id,
        filename: result.arquivo,
        sender: result.remetente,
        date: result.data,
        messages: result.mensagens.map(m => ({ hora: m.hora, corpo: m.corpo, data: result.data })),
        confidence: {
          overall: result.confianca.geral,
          date: result.confianca.data,
          sender: result.confianca.remetente,
          messages: result.confianca.mensagens
        },
        processingTime,
        status: result.mensagens.length > 0 ? 'processed' : 'review'
      })
      result.salvoNoBanco = true
    }

    console.log(JSON.stringify(result, null, 2))
  } catch (error) {
    fail(error.message)
  } finally {
    if (db) db.close()
    await engine.cleanup().catch(() => {})
    await preprocessor.cleanup().catch(() => {})
  }
}

main()
