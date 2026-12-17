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

describe('correções do print 01-R90NoExif (remetente 522, segunda-feira)', () => {
  const ocr01 = [
    'SER ADO E EXT',
    'E 1522                    N à :',
    'por SMS! Apenas',
    'RS1,99/semana.',
    'segunda-feira + 16:34',
    'NOVO RECADO!',
    'Alguem deixou uma',
    'mensagem para voce.',
    'Para resgatar, ligue',
    '*555 ou responda',
    'PREMIUMPRE e',
    'receba seus recados',
    'por SMS! Apenas                 |',
    'RS1,99/semana.',
    'Yv',
    '& E Enviarm..   e.>y+'
  ].join('\n')

  it('reconhece shortcode 522 removendo o dígito espúrio do ícone', () => {
    const result = parseSmsText(ocr01, { referenceDate: '2026-12-17' })
    assert.equal(result.sender, '522')
    assert.equal(result.confidence.sender, 0.7)
  })

  it('estima a data pelo dia da semana a partir da data do arquivo', () => {
    // 2026-12-17 é quinta-feira; a segunda-feira mais recente é 2026-12-14
    const result = parseSmsText(ocr01, { referenceDate: '2026-12-17' })
    assert.equal(result.date, '2026-12-14')
    assert.equal(result.dateEstimated, true)
    assert.equal(result.confidence.date, 0.45)
    assert.ok(result.warnings.some(w => w.includes('Data estimada pelo dia da semana')))
  })

  it('limpa o lixo de interface do corpo sem comer o preço', () => {
    const result = parseSmsText(ocr01, { referenceDate: '2026-12-17' })
    assert.equal(result.messages.length, 1)
    assert.equal(result.messages[0].hora, '16:34')
    assert.equal(
      result.messages[0].corpo,
      'NOVO RECADO! Alguem deixou uma mensagem para voce. Para resgatar, ligue ' +
      '*555 ou responda PREMIUMPRE e receba seus recados por SMS! Apenas RS1,99/semana.'
    )
  })

  it('shortcode limpo na linha é mantido como está', () => {
    const result = parseSmsText([
      '1522',
      'segunda-feira • 16:34',
      'Você tem um novo recado.'
    ].join('\n'), { referenceDate: '2026-12-17' })
    assert.equal(result.sender, '1522')
    assert.equal(result.confidence.sender, 0.8)
  })

  it('rejeita linha de lixo de OCR como remetente', () => {
    const result = parseSmsText([
      'SER ADO E EXT',
      'segunda-feira • 16:34',
      'Você tem um novo recado.'
    ].join('\n'), { referenceDate: '2026-12-17' })
    assert.equal(result.sender, null)
    assert.equal(result.confidence.sender, 0)
    assert.ok(result.warnings.some(w => w.includes('Remetente não identificado')))
  })

  it('rejeita remetente explícito que é lixo de OCR', () => {
    const result = parseSmsText([
      'De: SER ADO E EXT',
      'segunda-feira • 16:34',
      'Você tem um novo recado.'
    ].join('\n'), { referenceDate: '2026-12-17' })
    assert.equal(result.sender, null)
    assert.equal(result.confidence.sender, 0)
  })

  it('cabeçalho truncado (52) não vira shortcode inventado', () => {
    const result = parseSmsText([
      '3|ISÇVv “A AMI03s',
      '<€ 52                    NtN A :',
      'por SMS! Apenas',
      'RS1,99/semana.',
      'segunda-feira + 16:34',
      'NOVO RECADO! Alguem deixou uma mensagem para voce.',
      'por SMS! Apenas RS1,99/semana.',
      'Y',
      'PO E Enviarm..   OE'
    ].join('\n'), { referenceDate: '2026-12-17' })
    assert.equal(result.sender, null)
    assert.equal(result.messages.length, 1)
    assert.equal(result.messages[0].hora, '16:34')
  })

  it('dia da semana igual ao da referência estima o próprio dia', () => {
    // 2026-12-14 é segunda-feira
    const result = parseSmsText(ocr01, { referenceDate: '2026-12-14' })
    assert.equal(result.date, '2026-12-14')
    assert.equal(result.dateEstimated, true)
  })

  it('sem data de referência, dia da semana sozinho continua null honesto', () => {
    const result = parseSmsText(ocr01)
    assert.equal(result.date, null)
    assert.equal(result.dateEstimated, false)
    assert.equal(result.confidence.date, 0)
    assert.ok(result.warnings.some(w => w.includes('só o dia da semana')))
  })

  it('hoje/ontem com data de referência viram data estimada marcada', () => {
    const hoje = parseSmsText([
      'Banco Exemplo',
      'Hoje • 16:30',
      'Seu código de verificação é 123456.'
    ].join('\n'), { referenceDate: '2026-12-17' })
    assert.equal(hoje.date, '2026-12-17')
    assert.equal(hoje.dateEstimated, true)

    const ontem = parseSmsText([
      'Banco Exemplo',
      'Ontem • 16:30',
      'Seu código de verificação é 123456.'
    ].join('\n'), { referenceDate: '2026-12-17' })
    assert.equal(ontem.date, '2026-12-16')
    assert.equal(ontem.dateEstimated, true)
  })

  it('data explícita não é marcada como estimada', () => {
    const result = parseSmsText([
      'Claro',
      'segunda-feira, 19 de jan • 09:07',
      'No Claro controle, voce tem 20GB.'
    ].join('\n'), { referenceDate: '2026-12-17' })
    assert.equal(result.date, '19/01')
    assert.equal(result.dateEstimated, false)
    assert.equal(result.sender, 'Claro')
  })
})
