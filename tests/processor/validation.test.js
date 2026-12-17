import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { validateExtraction, LIMIAR_CONFIANCA_REVIEW } from '../../src/processor/validation.js'

const base = {
  sender: '522',
  date: '2026-12-14',
  messages: [{ hora: '16:34', corpo: 'NOVO RECADO! Alguem deixou uma mensagem para voce.' }],
  confidenceOverall: 0.72
}
const referenceDate = new Date(2026, 11, 17)

describe('validateExtraction', () => {
  it('extração limpa e confiante fica processed, sem problemas', () => {
    const result = validateExtraction(base, { referenceDate })
    assert.equal(result.status, 'processed')
    assert.deepEqual(result.issues, [])
  })

  it('confiança abaixo do limiar vira review', () => {
    const result = validateExtraction(
      { ...base, confidenceOverall: LIMIAR_CONFIANCA_REVIEW - 0.01 },
      { referenceDate }
    )
    assert.equal(result.status, 'review')
    assert.ok(result.issues.some(i => i.codigo === 'confianca-baixa'))
  })

  it('remetente ausente vira review', () => {
    const result = validateExtraction({ ...base, sender: null }, { referenceDate })
    assert.equal(result.status, 'review')
    assert.ok(result.issues.some(i => i.codigo === 'remetente-ausente'))
  })

  it('data futura em relação à referência vira review', () => {
    const result = validateExtraction({ ...base, date: '2026-12-25' }, { referenceDate })
    assert.equal(result.status, 'review')
    assert.ok(result.issues.some(i => i.codigo === 'data-futura'))
  })

  it('horários fora de ordem viram review', () => {
    const result = validateExtraction({
      ...base,
      messages: [
        { hora: '13:27', corpo: 'Segunda mensagem do print.' },
        { hora: '09:07', corpo: 'Primeira mensagem do print.' }
      ]
    }, { referenceDate })
    assert.equal(result.status, 'review')
    assert.ok(result.issues.some(i => i.codigo === 'horarios-fora-de-ordem'))
  })

  it('mensagens duplicadas adjacentes viram review', () => {
    const message = { hora: '16:34', corpo: 'Mensagem repetida pelo OCR.' }
    const result = validateExtraction({ ...base, messages: [message, { ...message }] }, { referenceDate })
    assert.equal(result.status, 'review')
    assert.ok(result.issues.some(i => i.codigo === 'mensagens-duplicadas'))
  })

  it('corpo truncado e muitos caracteres inválidos viram review', () => {
    const truncated = validateExtraction({
      ...base,
      messages: [{ hora: '16:34', corpo: 'Sua fatura vence amanhã e o valor total é...' }]
    }, { referenceDate })
    assert.ok(truncated.issues.some(i => i.codigo === 'corpo-truncado'))

    const garbage = validateExtraction({
      ...base,
      messages: [{ hora: '16:34', corpo: '§§§ §§§ §§§ texto §§§ §§§ §§§' }]
    }, { referenceDate })
    assert.equal(garbage.status, 'review')
    assert.ok(garbage.issues.some(i => i.codigo === 'muitos-caracteres-invalidos'))
  })

  it('sem mensagens vira review', () => {
    const result = validateExtraction({ ...base, messages: [] }, { referenceDate })
    assert.equal(result.status, 'review')
    assert.ok(result.issues.some(i => i.codigo === 'sem-mensagens'))
  })
})
