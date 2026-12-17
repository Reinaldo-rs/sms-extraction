#!/usr/bin/env node
/**
 * Avaliação do pipeline contra o gabarito manual
 * (tests/datasets/avaliacao/groundTruth.json).
 *
 * Uso: npm run avaliar [-- --json]
 *
 * Roda preprocessamento + OCR + parser + validação em cada imagem do
 * gabarito (sem salvar no banco) e reporta acerto de remetente, data e
 * mensagens (quantidade e horários), por imagem e no total. A data de
 * referência da estimativa por dia da semana vem do gabarito, para o
 * resultado não depender do mtime do clone.
 */
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { createExtractor } from '../src/processor/extractImage.js'

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const groundTruth = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'tests/datasets/avaliacao/groundTruth.json'), 'utf8')
)
const referenceDate = new Date(`${groundTruth.referenciaArquivo}T12:00:00`)

async function main() {
  const asJson = process.argv.includes('--json')
  const extractor = createExtractor()
  const rows = []
  try {
    for (const expected of groundTruth.imagens) {
      const result = await extractor.extract(path.join(rootDir, expected.arquivo), {
        save: false,
        referenceDate
      })
      const horarios = result.mensagens.map(m => m.hora)
      rows.push({
        arquivo: path.basename(expected.arquivo),
        remetenteEsperado: expected.remetente,
        remetenteObtido: result.remetente,
        remetenteOk: result.remetente === expected.remetente,
        dataEsperada: expected.data,
        dataObtida: result.data,
        dataOk: result.data === expected.data && result.dataEstimada === expected.dataEstimada,
        mensagensEsperadas: expected.mensagens,
        mensagensObtidas: result.mensagens.length,
        horariosEsperados: expected.horarios,
        horariosObtidos: horarios,
        mensagensOk: result.mensagens.length === expected.mensagens &&
          JSON.stringify(horarios) === JSON.stringify(expected.horarios),
        status: result.status
      })
    }
  } finally {
    await extractor.cleanup()
  }

  const total = rows.length
  const count = key => rows.filter(r => r[key]).length
  const summary = {
    imagens: total,
    referenciaArquivo: groundTruth.referenciaArquivo,
    remetente: { acertos: count('remetenteOk'), total },
    data: { acertos: count('dataOk'), total },
    mensagens: { acertos: count('mensagensOk'), total },
    detalhes: rows
  }

  if (asJson) {
    console.log(JSON.stringify(summary, null, 2))
    return
  }

  const mark = ok => (ok ? 'ok' : 'FALHOU')
  console.log(`Avaliação em ${total} imagens (referência de data: ${groundTruth.referenciaArquivo})\n`)
  for (const row of rows) {
    console.log(row.arquivo)
    console.log(`  remetente: ${mark(row.remetenteOk)} (esperado ${row.remetenteEsperado}, obtido ${row.remetenteObtido})`)
    console.log(`  data:      ${mark(row.dataOk)} (esperado ${row.dataEsperada}, obtido ${row.dataObtida})`)
    console.log(`  mensagens: ${mark(row.mensagensOk)} (esperado ${row.mensagensEsperadas} ${JSON.stringify(row.horariosEsperados)}, obtido ${row.mensagensObtidas} ${JSON.stringify(row.horariosObtidos)})`)
    console.log(`  status:    ${row.status}`)
  }
  console.log('\nTotal:')
  console.log(`  remetente: ${summary.remetente.acertos}/${total}`)
  console.log(`  data:      ${summary.data.acertos}/${total}`)
  console.log(`  mensagens: ${summary.mensagens.acertos}/${total}`)
  console.log('\nDataset pequeno (prints de teste do repo): número medido, não promessa de acurácia geral.')
}

main().catch(error => {
  console.error(`Erro: ${error.message}`)
  process.exit(1)
})
