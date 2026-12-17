#!/usr/bin/env node
/**
 * CLI do sms-extraction (MVP).
 *
 * Uso:
 *   node main.js <imagem> [--saida <pasta>] [--sem-salvar] [--verbose]
 *   node main.js <pasta>  [--saida <pasta>] [--sem-salvar] [--verbose]
 *   npm run extract -- <imagem-ou-pasta>
 *
 * Arquivo único: roda preprocessamento + OCR (Tesseract, português) +
 * parser + validação, salva no SQLite e imprime o JSON no stdout.
 * Pasta (lote): processa todos os prints .jpg/.jpeg/.png da pasta, sem
 * parar no primeiro erro, e imprime um resumo JSON de sucessos/falhas.
 * Com --saida, grava um JSON por print com nome padronizado
 * (YYYY-MM-DD_Remetente_Nmsgs.json). Logs só no stderr com --verbose,
 * para o stdout continuar sendo JSON puro.
 */
import fs from 'fs'
import path from 'path'
import { createExtractor, listBatchImages } from './src/processor/extractImage.js'
import { standardizedFileName, uniqueFileName } from './src/processor/outputName.js'

const VALID_EXTS = ['.png', '.jpg', '.jpeg', '.webp']

function printUsage() {
  console.error(`Uso: node main.js <imagem-ou-pasta> [--saida <pasta>] [--sem-salvar] [--verbose]

Extrai remetente, data e mensagens de print(s) de SMS e imprime o
resultado em JSON no stdout, salvando também no banco SQLite local.
Se o print mostra só o dia da semana, a data é estimada a partir da
data do arquivo (EXIF ou modificação) e marcada como dataEstimada.
Extração com problema de validação ou confiança geral abaixo de 0,6
fica com status "review" (revisão humana); senão, "processed".

Argumentos:
  <imagem>       Print único (.png, .jpg, .jpeg ou .webp, até 10MB)
  <pasta>        Lote: processa os prints .jpg/.jpeg/.png da pasta,
                 sem parar no primeiro erro, e resume sucessos/falhas
  --saida <pasta> Grava um JSON por print nessa pasta, com nome
                 padronizado YYYY-MM-DD_Remetente_Nmsgs.json
                 (sem data/remetente, o nome diz isso: sem-data_522_1msg.json)
  --sem-salvar   Não grava o resultado no banco de dados
  --verbose      Mostra logs de progresso no stderr
  --help         Mostra esta ajuda

Exemplos:
  node main.js tests/images/rotation/03.jpg
  node main.js tests/images/rotation --saida ./saida
  npm run extract -- ./meu-print.png`)
}

function fail(message) {
  console.error(`Erro: ${message}`)
  process.exit(1)
}

function parseArgs(args) {
  const options = { verbose: false, save: true, saida: null, target: null }
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]
    if (arg === '--help' || arg === '-h') options.help = true
    else if (arg === '--verbose') options.verbose = true
    else if (arg === '--sem-salvar') options.save = false
    else if (arg === '--saida') {
      if (!args[i + 1] || args[i + 1].startsWith('--')) fail('--saida precisa do caminho da pasta de saída')
      options.saida = args[i + 1]
      i += 1
    } else if (arg.startsWith('--')) {
      fail(`opção desconhecida: ${arg}`)
    } else if (!options.target) {
      options.target = arg
    } else {
      fail(`argumento inesperado: ${arg}`)
    }
  }
  return options
}

function writeOutputJson(saidaDir, result, usedNames) {
  fs.mkdirSync(saidaDir, { recursive: true })
  const name = uniqueFileName(standardizedFileName(result), usedNames)
  const filePath = path.join(saidaDir, name)
  fs.writeFileSync(filePath, `${JSON.stringify(result, null, 2)}\n`)
  return filePath
}

async function runSingle(extractor, imagePath, options) {
  const ext = path.extname(imagePath).toLowerCase()
  if (!VALID_EXTS.includes(ext)) {
    fail(`formato inválido: ${ext || '(sem extensão)'}. Aceitos: ${VALID_EXTS.join(', ')}`)
  }
  const result = await extractor.extract(imagePath, { save: options.save })
  if (options.saida) {
    result.arquivoSaida = writeOutputJson(path.resolve(options.saida), result, new Set())
  }
  console.log(JSON.stringify(result, null, 2))
}

async function runBatch(extractor, dirPath, options) {
  const images = listBatchImages(dirPath)
  if (images.length === 0) {
    fail(`nenhum print (.jpg, .jpeg ou .png) encontrado na pasta: ${options.target}`)
  }
  const saidaDir = options.saida ? path.resolve(options.saida) : null
  const usedNames = new Set()
  const resultados = []

  for (const imagePath of images) {
    const arquivo = path.basename(imagePath)
    try {
      const result = await extractor.extract(imagePath, { save: options.save })
      const entry = {
        arquivo,
        ok: true,
        remetente: result.remetente,
        data: result.data,
        dataEstimada: result.dataEstimada,
        mensagens: result.mensagens.length,
        status: result.status,
        confiancaGeral: result.confianca.geral
      }
      if (saidaDir) entry.saida = writeOutputJson(saidaDir, result, usedNames)
      resultados.push(entry)
    } catch (error) {
      resultados.push({ arquivo, ok: false, erro: error.message })
    }
  }

  const sucessos = resultados.filter(r => r.ok).length
  const summary = {
    modo: 'lote',
    pasta: dirPath,
    total: resultados.length,
    sucessos,
    falhas: resultados.length - sucessos,
    resultados
  }
  console.log(JSON.stringify(summary, null, 2))
  if (summary.falhas > 0) process.exitCode = 1
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    printUsage()
    return
  }
  if (!options.target) {
    printUsage()
    process.exit(2)
  }

  const targetPath = path.resolve(options.target)
  if (!fs.existsSync(targetPath)) {
    fail(`arquivo não encontrado: ${options.target}`)
  }

  const extractor = createExtractor({ verbose: options.verbose })
  try {
    if (fs.statSync(targetPath).isDirectory()) {
      await runBatch(extractor, targetPath, options)
    } else {
      await runSingle(extractor, targetPath, options)
    }
  } catch (error) {
    fail(error.message)
  } finally {
    await extractor.cleanup()
  }
}

main()
