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
