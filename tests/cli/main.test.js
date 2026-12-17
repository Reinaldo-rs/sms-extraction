import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'child_process'
import { promisify } from 'util'
import path from 'path'
import { fileURLToPath } from 'url'

const execFileAsync = promisify(execFile)
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

async function runCli(args) {
  try {
    const { stdout, stderr } = await execFileAsync('node', ['main.js', ...args], { cwd: root })
    return { code: 0, stdout, stderr }
  } catch (error) {
    return { code: error.code, stdout: error.stdout || '', stderr: error.stderr || '' }
  }
}

describe('CLI main.js', () => {
  it('sem argumento mostra o uso e sai com código 2', async () => {
    const { code, stderr } = await runCli([])
    assert.equal(code, 2)
    assert.match(stderr, /Uso: node main\.js/)
  })

  it('arquivo inexistente gera erro claro', async () => {
    const { code, stderr } = await runCli(['nao-existe.png'])
    assert.equal(code, 1)
    assert.match(stderr, /arquivo não encontrado/)
  })

  it('formato inválido gera erro claro', async () => {
    const { code, stderr } = await runCli(['README.md'])
    assert.equal(code, 1)
    assert.match(stderr, /formato inválido/)
  })

  it('pipeline completo numa imagem real devolve JSON com mensagens', { timeout: 120000 }, async () => {
    const { code, stdout } = await runCli(['tests/images/rotation/00-R180Exif.jpeg', '--sem-salvar'])
    assert.equal(code, 0)
    const result = JSON.parse(stdout)
    assert.equal(result.arquivo, '00-R180Exif.jpeg')
    assert.equal(result.salvoNoBanco, false)
    assert.ok(Array.isArray(result.mensagens))
    assert.ok(result.mensagens.length >= 1)
    assert.ok(result.ocr.texto.length > 0)
    assert.ok(result.confianca.ocr > 0)
  })
})

import fs from 'fs'
import os from 'os'

describe('CLI modo lote', () => {
  it('processa a pasta sem parar no erro e grava JSON com nome padronizado', { timeout: 180000 }, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sms-lote-'))
    const saida = path.join(dir, 'saida')
    fs.copyFileSync(
      path.join(root, 'tests/images/rotation/00-R180Exif.jpeg'),
      path.join(dir, '00-R180Exif.jpeg')
    )
    // Arquivo inválido no meio do lote: extensão de imagem, conteúdo não.
    fs.writeFileSync(path.join(dir, '01-quebrado.jpg'), 'isto nao e uma imagem')
    // Arquivo que não é imagem é ignorado pelo lote.
    fs.writeFileSync(path.join(dir, 'notas.txt'), 'ignorar')

    const { code, stdout } = await runCli([dir, '--saida', saida, '--sem-salvar'])
    assert.equal(code, 1) // houve falha, mas o resumo sai mesmo assim
    const summary = JSON.parse(stdout)
    assert.equal(summary.modo, 'lote')
    assert.equal(summary.total, 2)
    assert.equal(summary.sucessos, 1)
    assert.equal(summary.falhas, 1)

    const ok = summary.resultados.find(r => r.ok)
    assert.equal(ok.remetente, 'Claro')
    assert.equal(ok.mensagens, 2)
    assert.ok(fs.existsSync(ok.saida))
    assert.match(path.basename(ok.saida), /^(sem-ano-19-01|\d{4}-\d{2}-\d{2})_Claro_2msgs\.json$/)

    const failed = summary.resultados.find(r => !r.ok)
    assert.equal(failed.arquivo, '01-quebrado.jpg')
    assert.ok(failed.erro.length > 0)
  })
})
