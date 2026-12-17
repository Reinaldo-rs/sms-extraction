/**
 * Parser de SMS a partir do texto bruto do OCR.
 *
 * Heurísticas (documentadas de propósito, para dar para ajustar depois):
 *
 * 1. Remetente: linha explícita "De: X" tem prioridade. Senão, a primeira
 *    linha "limpa" do topo da tela (nome, número ou shortcode, até 40
 *    caracteres, sem cara de data/hora/mensagem) é tratada como remetente,
 *    como acontece no cabeçalho dos apps de mensagens. Ruído de OCR nas
 *    bordas da linha (símbolos soltos) é removido.
 * 2. Data: aceita dd/mm/aaaa, dd/mm/aa, dd-mm-aaaa, dd/mm (sem ano) e
 *    "19 de jan" / "19 de janeiro de 2026", com ou sem dia da semana antes
 *    ("segunda-feira, 19 de jan"). Com ano, normaliza para ISO (aaaa-mm-dd);
 *    sem ano, mantém dd/mm e baixa a confiança. "Hoje"/"ontem" NÃO viram
 *    data inventada: ficam como null com aviso.
 * 3. Mensagens: uma linha que é só data e/ou hora (ex.: "segunda-feira •
 *    16:34") abre uma nova mensagem com aquela hora; as linhas seguintes
 *    são o corpo até o próximo separador. Hora no fim da linha
 *    ("...obrigado 14:32") também é reconhecida. Sem nenhum separador,
 *    blocos separados por linha em branco viram mensagens com hora null.
 * 4. Tolerância a OCR: em horários, a letra O é lida como 0 ("16h3O" ->
 *    16:30) e separadores variados (•, +, -, |) são aceitos entre data e
 *    hora. Linhas de interface ("Digite uma mensagem", "RCS", etc.) são
 *    descartadas.
 * 5. Nada é inventado: o que não for encontrado volta null/vazio, com a
 *    confiança correspondente em 0 e um aviso em `warnings`.
 */

const MONTHS = {
  jan: 1, janeiro: 1,
  fev: 2, fevereiro: 2,
  mar: 3, marco: 3, 'março': 3,
  abr: 4, abril: 4,
  mai: 5, maio: 5,
  jun: 6, junho: 6,
  jul: 7, julho: 7,
  ago: 8, agosto: 8,
  set: 9, setembro: 9,
  out: 10, outubro: 10,
  nov: 11, novembro: 11,
  dez: 12, dezembro: 12
}

const WEEKDAY = '(?:segunda|terca|terça|quarta|quinta|sexta|sabado|sábado|domingo)(?:-feira)?'
const TIME_CORE = '([0-2]?[0-9O])[:hH]([0-5][0-9O])'
const TIME_RE = new RegExp(`\\b${TIME_CORE}\\b`)
const DATE_NUMERIC_RE = /\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/
const DATE_WRITTEN_RE = new RegExp(
  `\\b(\\d{1,2})\\s+de\\s+(${Object.keys(MONTHS).join('|')})(?:\\s+de\\s+(\\d{4}))?\\b`,
  'i'
)
const NOISE_LINES = [
  /^digite uma mensagem/i,
  /^mensagem de texto/i,
  /^rcs$/i,
  /^sms$/i,
  /^enviar$/i,
  /^para:/i,
  /^conversa/i
]

function normalizeTime(hourRaw, minuteRaw) {
  const hour = parseInt(String(hourRaw).replace(/O/g, '0'), 10)
  const minute = parseInt(String(minuteRaw).replace(/O/g, '0'), 10)
  if (Number.isNaN(hour) || Number.isNaN(minute)) return null
  if (hour > 23 || minute > 59) return null
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

function findTime(line) {
  const match = line.match(TIME_RE)
  if (!match) return null
  return normalizeTime(match[1], match[2])
}

function findDate(line) {
  const written = line.match(DATE_WRITTEN_RE)
  if (written) {
    const day = parseInt(written[1], 10)
    const month = MONTHS[written[2].toLowerCase()]
    const year = written[3] ? parseInt(written[3], 10) : null
    if (day >= 1 && day <= 31 && month) {
      return buildDate(day, month, year)
    }
  }
  const numeric = line.match(DATE_NUMERIC_RE)
  if (numeric) {
    const day = parseInt(numeric[1], 10)
    const month = parseInt(numeric[2], 10)
    let year = numeric[3] ? parseInt(numeric[3], 10) : null
    if (year !== null && year < 100) year += 2000
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      return buildDate(day, month, year)
    }
  }
  return null
}

function buildDate(day, month, year) {
  const dd = String(day).padStart(2, '0')
  const mm = String(month).padStart(2, '0')
  if (year) {
    return { value: `${year}-${mm}-${dd}`, confidence: 0.95 }
  }
  return { value: `${dd}/${mm}`, confidence: 0.6 }
}

/**
 * Uma linha é separador quando, removendo data, hora, dia da semana e
 * símbolos, não sobra texto de verdade.
 */
function isSeparatorLine(line) {
  const rest = line
    .replace(new RegExp(WEEKDAY, 'i'), ' ')
    .replace(DATE_WRITTEN_RE, ' ')
    .replace(DATE_NUMERIC_RE, ' ')
    .replace(TIME_RE, ' ')
    .replace(/\b(hoje|ontem)\b/i, ' ')
    .replace(/[^a-zA-ZÀ-ÿ0-9]/g, ' ')
    .trim()
  return rest.length <= 2
}

function cleanEdgeNoise(line) {
  return line
    .replace(/^[^a-zA-ZÀ-ÿ0-9+]+/, '')
    .replace(/[^a-zA-ZÀ-ÿ0-9)]+$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function stripEdgeSingleLetters(line) {
  const tokens = line.split(' ').filter(Boolean)
  while (tokens.length > 1 && tokens[0].length === 1) tokens.shift()
  while (tokens.length > 1 && tokens[tokens.length - 1].length === 1) tokens.pop()
  return tokens.join(' ')
}

function looksLikeSender(line) {
  if (!line || line.length > 40) return false
  if (findDate(line) || isSeparatorLine(line)) return false
  if (NOISE_LINES.some(re => re.test(line))) return false
  // Nome (letras), número/shortcode (dígitos e símbolos de telefone)
  const isName = /^[a-zA-ZÀ-ÿ][a-zA-ZÀ-ÿ0-9 ._-]*$/.test(line)
  const isNumber = /^\+?[\d\s()-]{3,20}$/.test(line)
  return isName || isNumber
}

export function parseSmsText(rawText) {
  const warnings = []
  const text = typeof rawText === 'string' ? rawText : ''
  const lines = text
    .split(/\r?\n/)
    .map(line => line.replace(/\s+/g, ' ').trim())

  let sender = null
  let senderConfidence = 0
  let date = null
  let dateConfidence = 0
  const messages = []
  let current = null
  let senderConsumed = false

  // Cabeçalho da tela: linhas antes do primeiro separador de data/hora.
  // A primeira pode ser ruído da barra de status, então procuramos o
  // melhor candidato a remetente entre elas e descartamos o resto do
  // cabeçalho (ícones, relógio, etc. lidos pelo OCR).
  const firstSeparatorIdx = lines.findIndex(line =>
    line && isSeparatorLine(line) && (findDate(line) || findTime(line))
  )
  const headerLines = new Set()
  if (firstSeparatorIdx > 0) {
    for (let i = 0; i < firstSeparatorIdx; i++) {
      if (!lines[i] || NOISE_LINES.some(re => re.test(lines[i]))) continue
      const explicit = lines[i].match(/^de:\s*(.+)$/i)
      const candidate = stripEdgeSingleLetters(cleanEdgeNoise(explicit ? explicit[1] : lines[i]))
      if (!sender && looksLikeSender(candidate)) {
        sender = candidate
        senderConfidence = explicit ? 0.9 : 0.75
        senderConsumed = true
      }
      headerLines.add(i)
    }
    if (!sender) headerLines.clear()
  }

  const pushCurrent = () => {
    if (current && current.corpo.trim()) {
      messages.push({ hora: current.hora, corpo: current.corpo.trim() })
    }
    current = null
  }

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i]
    if (!rawLine) {
      // Linha em branco separa blocos quando não há separador de hora
      if (current && current.hora === null) pushCurrent()
      continue
    }
    if (NOISE_LINES.some(re => re.test(rawLine))) continue
    if (headerLines.has(i)) continue

    // Remetente explícito: "De: Banco Exemplo"
    const explicit = rawLine.match(/^de:\s*(.+)$/i)
    if (explicit && !sender) {
      sender = cleanEdgeNoise(explicit[1]) || null
      senderConfidence = sender ? 0.9 : 0
      senderConsumed = true
      continue
    }

    const lineDate = findDate(rawLine)
    const lineTime = findTime(rawLine)
    const separator = isSeparatorLine(rawLine) && (lineDate || lineTime || /\b(hoje|ontem)\b/i.test(rawLine))

    if (separator) {
      pushCurrent()
      if (lineDate && !date) {
        date = lineDate.value
        dateConfidence = lineDate.confidence
      }
      if (/\b(hoje|ontem)\b/i.test(rawLine) && !lineDate && !date) {
        warnings.push('Data relativa ("hoje"/"ontem") encontrada; data não preenchida para não inventar o dia.')
      }
      current = { hora: lineTime, corpo: '' }
      continue
    }

    // Cabeçalho: primeira linha limpa do topo pode ser o remetente,
    // mas só antes de qualquer mensagem e se a próxima linha for
    // separador ou outra linha curta de cabeçalho.
    if (!sender && !senderConsumed && messages.length === 0 && !current) {
      const candidate = cleanEdgeNoise(rawLine)
      const next = lines.slice(i + 1).find(l => l.length > 0) || ''
      const nextIsSeparator = isSeparatorLine(next) && (findDate(next) || findTime(next))
      if (looksLikeSender(candidate) && (nextIsSeparator || i === 0)) {
        sender = candidate
        senderConfidence = nextIsSeparator ? 0.75 : 0.55
        senderConsumed = true
        continue
      }
      senderConsumed = true
    }

    // Hora no fim da linha de corpo: "...obrigado 14:32"
    let bodyLine = rawLine
    let trailingTime = null
    const trailing = rawLine.match(new RegExp(`^(.*\\S)\\s+${TIME_CORE}$`))
    if (trailing && trailing[1].length >= 3) {
      trailingTime = normalizeTime(trailing[2], trailing[3])
      if (trailingTime) bodyLine = trailing[1].trim()
    }

    if (!current) current = { hora: null, corpo: '' }
    current.corpo = current.corpo ? `${current.corpo} ${bodyLine}` : bodyLine
    if (trailingTime && !current.hora) {
      current.hora = trailingTime
      pushCurrent()
    }
  }
  pushCurrent()

  if (!sender) warnings.push('Remetente não identificado no texto do OCR.')
  if (!date && !warnings.some(w => w.includes('Data relativa'))) {
    warnings.push('Data não identificada no texto do OCR.')
  }
  if (messages.length === 0) warnings.push('Nenhuma mensagem identificada no texto do OCR.')

  const withTime = messages.filter(m => m.hora).length
  const messagesConfidence = messages.length === 0
    ? 0
    : Math.round((0.5 + 0.5 * (withTime / messages.length)) * 100) / 100
  const overall = Math.round(
    ((senderConfidence + dateConfidence + messagesConfidence) / 3) * 100
  ) / 100

  return {
    sender,
    date,
    messages,
    confidence: {
      overall,
      sender: senderConfidence,
      date: dateConfidence,
      messages: messagesConfidence
    },
    warnings
  }
}

export default parseSmsText
