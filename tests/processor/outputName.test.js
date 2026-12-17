import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { standardizedFileName, uniqueFileName } from '../../src/processor/outputName.js'

describe('standardizedFileName', () => {
  it('data completa e remetente geram o nome padronizado', () => {
    assert.equal(
      standardizedFileName({ data: '2026-12-14', remetente: '522', mensagens: [{}] }),
      '2026-12-14_522_1msg.json'
    )
    assert.equal(
      standardizedFileName({ data: '2026-01-19', remetente: 'Claro', mensagens: [{}, {}] }),
      '2026-01-19_Claro_2msgs.json'
    )
  })

  it('data sem ano não inventa ano', () => {
    assert.equal(
      standardizedFileName({ data: '19/01', remetente: 'Claro', mensagens: [{}, {}] }),
      'sem-ano-19-01_Claro_2msgs.json'
    )
  })

  it('data e remetente ausentes geram nome honesto', () => {
    assert.equal(
      standardizedFileName({ data: null, remetente: '522', mensagens: [{}] }),
      'sem-data_522_1msg.json'
    )
    assert.equal(
      standardizedFileName({ data: null, remetente: null, mensagens: [] }),
      'sem-data_sem-remetente_0msgs.json'
    )
  })

  it('remetente com acento e espaço é sanitizado', () => {
    assert.equal(
      standardizedFileName({ data: '2026-12-14', remetente: 'Banco São Paulo', mensagens: [{}] }),
      '2026-12-14_Banco-Sao-Paulo_1msg.json'
    )
  })

  it('colisão de nome no lote ganha sufixo', () => {
    const used = new Set()
    assert.equal(uniqueFileName('a.json', used), 'a.json')
    assert.equal(uniqueFileName('a.json', used), 'a-2.json')
    assert.equal(uniqueFileName('a.json', used), 'a-3.json')
  })
})
