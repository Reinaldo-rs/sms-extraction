import Preprocessor from '../../src/preprocessing/preprocessor.js'
import TesseractEngine from '../../src/ocr/tesseractOCR.js'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

/**
 * Smoke test manual de preprocessamento + OCR.
 * Uso: node tests/preprocessing/preprocessingSmokeTest.js [imagem]
 * Sem argumento, usa a imagem de exemplo do repositório.
 */
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const testImage = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(root, 'tests/images/rotation/03.jpg')

async function testPreprocessing() {
  if (!fs.existsSync(testImage)) {
    console.error(`Imagem não encontrada: ${testImage}`)
    process.exit(1)
  }
  console.log(`Testando preprocessamento + OCR com: ${testImage}`)

  const sharedEngine = new TesseractEngine({
    enableLogs: false,
    langPath: root,
    gzip: false,
    cachePath: path.join(root, 'data', 'tess-cache')
  })
  try {
    const preprocessor = new Preprocessor(
      { enableLogs: true, rotation: { enableLogs: true } },
      sharedEngine
    )
    const preprocessed = await preprocessor.process(testImage)
    const ocrResult = await sharedEngine.extract(preprocessed.processed.buffer)

    console.log(`\nQualidade: ${(preprocessed.quality.score * 100).toFixed(1)}% (${preprocessed.quality.grade})`)
    console.log(`Rotação: ${preprocessed.rotation.angle}° (aplicada: ${Boolean(preprocessed.rotation.needsRotation)})`)
    console.log(`OCR confiança: ${(ocrResult.confidence * 100).toFixed(1)}% | palavras: ${ocrResult.wordCount}`)
    console.log('\nTexto extraído:')
    console.log(ocrResult.fullText)
    console.log('Smoke test concluído com sucesso.')
  } finally {
    await sharedEngine.cleanup().catch(() => {})
  }
}

testPreprocessing().catch(error => {
  console.error('Erro no smoke test:', error.message)
  process.exit(1)
})
