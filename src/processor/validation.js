/**
 * Validação leve da extração (regras da doc 06 que cabem no MVP).
 *
 * O objetivo é o sistema saber quando NÃO confiar no próprio resultado:
 * cada problema vira um item estruturado { codigo, severidade, mensagem }
 * e, havendo problema relevante ou confiança geral abaixo do limiar, o
 * status salvo no SQLite é `review` (precisa de revisão humana) em vez
 * de `processed`.
 */

export const LIMIAR_CONFIANCA_REVIEW = 0.6

function issue(codigo, severidade, mensagem) {
  return { codigo, severidade, mensagem }
}

function parseIsoDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '')
  if (!match) return null
  const date = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3]))
  return Number.isNaN(date.getTime()) ? null : date
}

function invalidCharRatio(text) {
  const chars = [...text]
  if (chars.length === 0) return 0
  // Letras (com acento), dígitos, espaço e pontuação comum de SMS são ok.
  const invalid = chars.filter(c => !/[\p{L}\p{N}\s.,;:!?()[\]{}'"@#%&*+\-/\\:;°ºª$€£¥|<>_=~^`´¨]/u.test(c))
  return invalid.length / chars.length
}

/**
 * @param {object} extraction { sender, date, messages, confidenceOverall }
 * @param {object} [options] { referenceDate, today, threshold }
 * @returns {{ status: 'processed'|'review', threshold: number, issues: Array }}
 */
export function validateExtraction(extraction, options = {}) {
  const threshold = options.threshold ?? LIMIAR_CONFIANCA_REVIEW
  const issues = []
  const messages = extraction.messages || []

  if (!extraction.sender) {
    issues.push(issue('remetente-ausente', 'alta', 'Remetente não identificado; revisar manualmente.'))
  }

  if (messages.length === 0) {
    issues.push(issue('sem-mensagens', 'alta', 'Nenhuma mensagem extraída do print.'))
  }

  // Data futura: só dá para afirmar com data completa (ISO). A referência
  // é a data do arquivo do print; sem ela, hoje.
  const parsedDate = parseIsoDate(extraction.date)
  if (parsedDate) {
    const reference = options.referenceDate || options.today || new Date()
    const refDay = Date.UTC(reference.getFullYear(), reference.getMonth(), reference.getDate())
    if (parsedDate.getTime() > refDay) {
      issues.push(issue(
        'data-futura', 'alta',
        `Data extraída (${extraction.date}) é posterior à data de referência do print.`
      ))
    }
  }

  let previousTime = null
  messages.forEach((message, index) => {
    if (message.hora) {
      if (previousTime && message.hora < previousTime) {
        issues.push(issue(
          'horarios-fora-de-ordem', 'media',
          `Horário da mensagem ${index + 1} (${message.hora}) é anterior ao da mensagem anterior (${previousTime}).`
        ))
      }
      previousTime = message.hora
    }

    const body = (message.corpo || '').trim()
    if (body.length > 0 && body.length < 3) {
      issues.push(issue(
        'corpo-truncado', 'media',
        `Corpo da mensagem ${index + 1} é curto demais ("${body}"); pode estar truncado.`
      ))
    } else if (/(\.\.\.|…)$/.test(body)) {
      issues.push(issue(
        'corpo-truncado', 'media',
        `Corpo da mensagem ${index + 1} termina com reticências; pode estar truncado no print.`
      ))
    }

    if (body.length >= 10 && invalidCharRatio(body) > 0.15) {
      issues.push(issue(
        'muitos-caracteres-invalidos', 'media',
        `Corpo da mensagem ${index + 1} tem muitos caracteres inválidos; OCR provavelmente falhou nesse trecho.`
      ))
    }

    const previous = messages[index - 1]
    if (previous && previous.hora === message.hora &&
        (previous.corpo || '').trim().toLowerCase() === body.toLowerCase() && body.length > 0) {
      issues.push(issue(
        'mensagens-duplicadas', 'media',
        `Mensagem ${index + 1} é idêntica à anterior (mesma hora e corpo); pode ser duplicação do OCR.`
      ))
    }
  })

  const confidence = extraction.confidenceOverall ?? 0
  const lowConfidence = confidence < threshold
  if (lowConfidence) {
    issues.push(issue(
      'confianca-baixa', 'media',
      `Confiança geral ${confidence} abaixo do limiar ${threshold}; revisar manualmente.`
    ))
  }

  const relevant = issues.some(i => i.severidade === 'alta' || i.severidade === 'media')
  return {
    status: relevant ? 'review' : 'processed',
    threshold,
    issues
  }
}
