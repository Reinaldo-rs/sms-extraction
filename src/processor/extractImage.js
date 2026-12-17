/**
 * Pipeline reutilizável de extração de um print:
 * preprocessamento -> OCR -> parser -> validação -> (opcional) SQLite.
 *
 * Usado pelo CLI de arquivo único, pelo modo lote e pelo script de
 * avaliação, para a lógica existir num lugar só.
 */
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { randomUUID } from 'crypto'
import config from '../../config.js'
import Preprocessor from '../preprocessing/preprocessor.js'
import TesseractEngine from '../ocr/tesseractOCR.js'
import { parseSmsText } from './smsParser.js'
import { getFileReferenceDate } from './fileDate.js'
import { validateExtraction } from './validation.js'
import DatabaseManager from '../storage/database.js'

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

export function createExtractor({ verbose = false } = {}) {
  const engine = new TesseractEngine({
    enableLogs: verbose,
    lang: config.ocr.tesseract.lang,
    // Usa o por.traineddata que já vem no repositório (sem baixar nada)
    langPath: rootDir,
    gzip: false,
    cachePath: path.join(rootDir, 'data', 'tess-cache')
  })
  const preprocessor = new Preprocessor(
    {
      enableLogs: verbose,
      rotation: { enableLogs: verbose },
      enhancement: { enableLogs: verbose }
    },
    engine
  )
  const log = verbose ? (...a) => console.error(...a) : () => {}
  let db = null

  /**
   * @param {string} imagePath caminho do print
   * @param {object} [options] { save=true, referenceDate } — referenceDate
   *   (Date) sobrescreve a data do arquivo; usado pela avaliação para
   *   resultado determinístico entre clones.
   */
  async function extract(imagePath, options = {}) {
    const save = options.save ?? true
    const startedAt = Date.now()

    log('Preprocessando imagem...')
    const preprocessed = await preprocessor.process(imagePath)

    log('Rodando OCR...')
    const ocr = await engine.extract(preprocessed.processed.buffer)

    log('Interpretando texto...')
    const reference = options.referenceDate
      ? { date: options.referenceDate }
      : getFileReferenceDate(imagePath)
    const parsed = parseSmsText(ocr.fullText, {
      referenceDate: reference ? reference.date : null
    })
    const processingTime = Date.now() - startedAt

    const validation = validateExtraction(
      {
        sender: parsed.sender,
        date: parsed.date,
        messages: parsed.messages,
        confidenceOverall: parsed.confidence.overall
      },
      { referenceDate: reference ? reference.date : null }
    )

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
      status: validation.status,
      validacao: {
        limiarConfianca: validation.threshold,
        problemas: validation.issues
      },
      avisos: [...parsed.warnings, ...validation.issues.map(i => i.mensagem)],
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
      if (!db) {
        db = new DatabaseManager(config.database.path, { quiet: !verbose })
        db.createTables()
      }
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
        status: result.status
      })
      result.salvoNoBanco = true
    }

    return result
  }

  async function cleanup() {
    if (db) db.close()
    await engine.cleanup().catch(() => {})
    await preprocessor.cleanup().catch(() => {})
  }

  return { extract, cleanup }
}

export const BATCH_IMAGE_EXTS = ['.jpg', '.jpeg', '.png']

/** Lista os prints de imagem de uma pasta (sem recursão), ordenados. */
export function listBatchImages(dirPath) {
  return fs.readdirSync(dirPath)
    .filter(name => BATCH_IMAGE_EXTS.includes(path.extname(name).toLowerCase()))
    .sort()
    .map(name => path.join(dirPath, name))
}
