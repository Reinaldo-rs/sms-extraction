import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { parseSmsText } from '../../src/processor/smsParser.js'

describe('parseSmsText', () => {
  it('extrai remetente, data e múltiplas mensagens com separadores', () => {
    const result = parseSmsText([
      'Banco Exemplo',
      'segunda-feira, 12 de janeiro de 2026 • 08:15',
      'Sua fatura venceu.',
      'Pague pelo aplicativo.',
      'segunda-feira • 09:02',
      'Compra aprovada no cartão final 1234.'
    ].join('\n'))

    assert.equal(result.sender, 'Banco Exemplo')
    assert.equal(result.date, '2026-01-12')
    assert.equal(result.messages.length, 2)
    assert.deepEqual(result.messages[0], {
      hora: '08:15',
      corpo: 'Sua fatura venceu. Pague pelo aplicativo.'
    })
    assert.equal(result.messages[1].hora, '09:02')
    assert.equal(result.confidence.sender > 0, true)
    assert.deepEqual(result.warnings, [])
  })

  it('aceita data numérica e hora no fim da linha', () => {
    const result = parseSmsText([
      'Operadora Exemplo',
      '12/03/2026',
      'Seu plano foi renovado com sucesso 10:30',
      'Você ganhou 5GB de bônus 11:45'
    ].join('\n'))

    assert.equal(result.sender, 'Operadora Exemplo')
    assert.equal(result.date, '2026-03-12')
    assert.equal(result.messages.length, 2)
    assert.equal(result.messages[0].hora, '10:30')
    assert.equal(result.messages[1].corpo, 'Você ganhou 5GB de bônus')
  })

  it('data sem ano fica dd/mm com confiança menor, sem inventar o ano', () => {
    const result = parseSmsText([
      'Loja Exemplo',
      'terça-feira, 19 de jan • 09:07',
      'Seu pedido saiu para entrega.'
    ].join('\n'))

    assert.equal(result.date, '19/01')
    assert.equal(result.confidence.date, 0.6)
    assert.equal(result.messages[0].hora, '09:07')
  })

  it('sem remetente e sem data: null, confiança zero e avisos', () => {
    const result = parseSmsText('Oi, tudo bem?\nChego em casa às sete.')

    assert.equal(result.sender, null)
    assert.equal(result.date, null)
    assert.equal(result.confidence.sender, 0)
    assert.equal(result.confidence.date, 0)
    assert.equal(result.messages.length, 1)
    assert.equal(result.messages[0].hora, null)
    assert.equal(result.warnings.length, 2)
  })

  it('remetente explícito e shortcode', () => {
    const result = parseSmsText([
      'De: 40123',
      'Hoje • 16:30',
      'Seu código de verificação é 123456.'
    ].join('\n'))

    assert.equal(result.sender, '40123')
    assert.equal(result.confidence.sender, 0.9)
    // "Hoje" não vira data inventada
    assert.equal(result.date, null)
    assert.equal(result.messages[0].hora, '16:30')
  })

  it('tolera OCR imperfeito: O no lugar de 0 e ruído no cabeçalho', () => {
    const result = parseSmsText([
      '= oe /4dhos',
      '€& Operadora Exemplo A :',
      'segunda-feira + 16h3O',
      'Você tem uma nova mensagem de voz.'
    ].join('\n'))

    assert.equal(result.sender, 'Operadora Exemplo')
    assert.equal(result.messages.length, 1)
    assert.equal(result.messages[0].hora, '16:30')
  })

  it('texto vazio não inventa nada', () => {
    const result = parseSmsText('')
    assert.equal(result.sender, null)
    assert.equal(result.date, null)
    assert.deepEqual(result.messages, [])
    assert.equal(result.confidence.overall, 0)
  })
})
