/**
 * Parser de SMS a partir do texto bruto do OCR.
 *
 * Heurísticas (documentadas de propósito, para dar para ajustar depois):
 *
 * 1. Remetente: linha explícita "De: X" tem prioridade, mas o valor passa
 *    pela mesma validação de plausibilidade das outras linhas. No
 *    cabeçalho da tela (linhas antes do primeiro separador de data/hora),
 *    cada linha gera um candidato com confiança própria e vence o melhor:
 *    - shortcode numérico (3 a 6 dígitos) ou telefone: confiança alta.
 *      Se o shortcode vem colado num ícone que o OCR leu como um dígito
 *      "1" espúrio no início (ex.: "E 1522" para o remetente 522, onde o
 *      "E" é a seta de voltar e o "1" é ruído do ícone), o dígito
 *      espúrio é removido e a confiança cai um pouco. Um shortcode limpo
 *      na linha (ex.: "1522" sozinho) é mantido como está.
 *    - nome plausível (1 a 4 palavras de letras, com vogais): confiança
 *      média. Linha com cara de lixo de OCR — vários fragmentos curtos em
 *      caixa alta, palavras sem vogal, símbolos misturados — é REJEITADA
 *      como remetente (ex.: "SER ADO E EXT", ruído da barra de status,
 *      nunca vira remetente). Sem candidato plausível, o remetente volta
 *      null com confiança 0 e aviso.
 *    Fragmentos do balão anterior que se repetem no corpo da mensagem
 *    seguinte e linhas de interface são descartados do cabeçalho.
 * 2. Data: aceita dd/mm/aaaa, dd/mm/aa, dd-mm-aaaa, dd/mm (sem ano) e
 *    "19 de jan" / "19 de janeiro de 2026", com ou sem dia da semana antes
 *    ("segunda-feira, 19 de jan"). Com ano, normaliza para ISO (aaaa-mm-dd);
 *    sem ano, mantém dd/mm e baixa a confiança.
 *    Quando o print mostra SÓ o dia da semana ("segunda-feira • 16:34"),
 *    a data é ESTIMADA a partir da data de referência do arquivo
 *    (options.referenceDate: EXIF do print ou data do arquivo, quem chama
 *    decide): vale a ocorrência mais recente daquele dia da semana na
 *    data de referência ou antes dela. O resultado marca
 *    `dateEstimated: true`, a confiança é menor que a de uma data
 *    explícita e um aviso explica a regra. "Hoje"/"ontem" com data de
 *    referência seguem a mesma lógica (hoje = dia do arquivo). Sem data
 *    de referência, nada é inventado: data null com aviso.
 * 3. Mensagens: uma linha que é só data e/ou hora (ex.: "segunda-feira •
 *    16:34") abre uma nova mensagem com aquela hora; as linhas seguintes
 *    são o corpo até o próximo separador. Hora no fim da linha
 *    ("...obrigado 14:32") também é reconhecida. Sem nenhum separador,
 *    blocos separados por linha em branco viram mensagens com hora null.
 * 4. Limpeza de interface: linhas do campo de digitação ("Enviar m...",
 *    "Digite uma mensagem") e linhas de lixo de OCR dos ícones da tela
 *    (ex.: "Yv", "& E Enviarm.. e.>y+") são removidas do corpo, sem comer
 *    texto real (preços, URLs e códigos são preservados).
 * 5. Tolerância a OCR: em horários, a letra O é lida como 0 ("16h3O" ->
 *    16:30) e separadores variados (•, +, -, |) são aceitos entre data e
 *    hora.
 * 6. Nada é inventado: o que não for encontrado volta null/vazio, com a
 *    confiança correspondente em 0 e um aviso em `warnings`. A única
 *    estimativa é a data pelo dia da semana, sempre marcada como tal.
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

// Dia da semana -> getDay() do JS (0 = domingo)
const WEEKDAYS = {
  domingo: 0,
  segunda: 1,
  terca: 2,
  quarta: 3,
  quinta: 4,
  sexta: 5,
  sabado: 6
}

const WEEKDAY = '(?:segunda|terca|terça|quarta|quinta|sexta|sabado|sábado|domingo)(?:-feira)?'
const WEEKDAY_CAPTURE_RE = new RegExp(`\\b(${WEEKDAY})\\b`, 'i')
const TIME_CORE = '([0-2]?[0-9O])[:hH]([0-5][0-9O])'
const TIME_RE = new RegExp(`\\b${TIME_CORE}\\b`)
const DATE_NUMERIC_RE = /\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/
const DATE_WRITTEN_RE = new RegExp(
  `\\b(\\d{1,2})\\s+de\\s+(${Object.keys(MONTHS).join('|')})(?:\\s+de\\s+(\\d{4}))?\\b`,
  'i'
)
const NOISE_LINES = [
  /^digite/i,
  /^mensagem de texto/i,
  /^rcs$/i,
  /^sms$/i,
  /^enviar\b/i,
  /enviarm/i,
  /^para:/i,
  /^conversa/i
]

function removeAccents(text) {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

function hasVowel(token) {
  return /[aeiouáéíóúâêôãõà]/i.test(token)
}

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

function findWeekday(line) {
  const match = line.match(WEEKDAY_CAPTURE_RE)
  if (!match) return null
  const name = removeAccents(match[1].toLowerCase()).replace(/-feira$/, '')
  return Object.prototype.hasOwnProperty.call(WEEKDAYS, name)
    ? { name: match[1].toLowerCase(), day: WEEKDAYS[name] }
    : null
}

function parseReferenceDate(value) {
  if (!value) return null
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value
  }
  if (typeof value === 'string') {
    const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})/)
    if (iso) {
      return new Date(parseInt(iso[1], 10), parseInt(iso[2], 10) - 1, parseInt(iso[3], 10))
    }
    const parsed = new Date(value)
    return Number.isNaN(parsed.getTime()) ? null : parsed
  }
  return null
}

function toIsoDate(date) {
  const yyyy = date.getFullYear()
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

/**
 * Estima a data de um dia da semana a partir da data de referência:
 * a ocorrência mais recente daquele dia da semana na referência ou
 * antes dela (se o arquivo é de quinta e o SMS diz segunda-feira, a
 * data estimada é a segunda-feira da mesma semana).
 */
function estimateDateFromWeekday(weekday, referenceDate) {
  const ref = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  )
  const diff = (ref.getDay() - weekday.day + 7) % 7
  ref.setDate(ref.getDate() - diff)
  return ref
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

/**
 * Linha de lixo de OCR/interface: ícones lidos como símbolos e fragmentos
 * curtos sem palavra de verdade. Preços, URLs e códigos são preservados.
 */
function isGarbageLine(line) {
  if (!line) return true
  if (NOISE_LINES.some(re => re.test(line))) return true
  // Separadores de data/hora e códigos puros nunca são lixo
  if (findDate(line) || (findTime(line) && isSeparatorLine(line))) return false
  if (/^\d{4,}$/.test(line)) return false
  // Conteúdo real que não pode ser comido pela limpeza
  if (/\d+,\d{2}/.test(line)) return false // preço: RS1,99
  if (/[a-zA-Z0-9-]+\.[a-zA-Z]{2,}(\/\S*)?/.test(line)) return false // domínio/URL
  if (/\*\d{3,}/.test(line)) return false // código tipo *555
  const tokens = line.split(' ').filter(Boolean)
  const meaningful = tokens.filter(
    token => token.length >= 3 && hasVowel(token) && /^[a-zA-ZÀ-ÿ]+$/.test(token)
  )
  if (meaningful.length > 0) return false
  // Sem nenhuma palavra de verdade: fragmentos curtos/símbolos são lixo.
  // Linhas longas sem palavra reconhecível também (ruído de barra de status).
  if (tokens.every(token => token.length <= 3)) return true
  const badTokens = tokens.filter(token => /[^a-zA-ZÀ-ÿ]/.test(token))
  if (badTokens.length >= Math.ceil(tokens.length / 2)) return true
  const letters = (line.match(/[a-zA-ZÀ-ÿ]/g) || []).length
  const symbols = (line.match(/[^a-zA-ZÀ-ÿ0-9\s]/g) || []).length
  return symbols >= letters
}

/**
 * Nome de remetente plausível? Rejeita lixo de OCR: fragmentos curtos em
 * caixa alta ("SER ADO E EXT"), palavras sem vogal, símbolos misturados.
 */
function evaluateNameCandidate(line) {
  const candidate = stripEdgeSingleLetters(cleanEdgeNoise(line))
  if (!candidate || candidate.length < 2 || candidate.length > 40) return null
  if (findDate(candidate) || findTime(candidate)) return null
  if (/[!?;:]/.test(candidate)) return null
  const tokens = candidate.split(' ').filter(Boolean)
  if (tokens.length === 0 || tokens.length > 4) return null
  const tokenOk = token => /^[a-zA-ZÀ-ÿ]+(?:[.'-][a-zA-ZÀ-ÿ]+)*$/.test(token)
  if (!tokens.every(tokenOk)) return null

  const allUpper = tokens.every(token => token === token.toUpperCase())
  const avgLength = tokens.reduce((sum, t) => sum + t.length, 0) / tokens.length
  const noVowel = tokens.filter(token => token.length > 1 && !hasVowel(token))

  // Lixo clássico da barra de status: vários fragmentos curtos em caixa
  // alta, com pelo menos um fragmento de 1-2 letras ("SER ADO E EXT").
  if (allUpper && tokens.length >= 3 && avgLength <= 4 && tokens.some(t => t.length <= 2)) {
    return null
  }
  // Metade ou mais das palavras sem vogal não é nome, é ruído.
  if (tokens.length >= 2 && noVowel.length >= Math.ceil(tokens.length / 2)) {
    return null
  }
  // Palavra única precisa ter vogal ou ser sigla curta plausível (TIM, SMS).
  if (tokens.length === 1 && !hasVowel(tokens[0]) && tokens[0].length > 5) {
    return null
  }

  let confidence = 0.75
  if (allUpper && tokens.length >= 2) confidence = 0.65
  if (tokens.length === 1 && candidate.length <= 3) confidence = 0.6
  return { value: candidate, confidence, kind: 'nome' }
}

/**
 * Shortcode/telefone no cabeçalho. Trata o dígito espúrio do ícone:
 * "E 1522" (seta de voltar + 522) vira "522"; "1522" limpo continua "1522".
 */
function evaluateNumberCandidate(line) {
  // Telefone formatado: +55 11 98765-4321, (11) 3456-7890, 11987654321
  const phone = line.match(/\+?\d[\d\s()-]{8,}\d/)
  if (phone) {
    const digits = phone[0].replace(/\D/g, '')
    if (digits.length >= 10 && digits.length <= 13) {
      return { value: phone[0].trim(), confidence: 0.8, kind: 'telefone' }
    }
  }

  const tokens = line.split(' ').filter(Boolean)
  for (let i = 0; i < tokens.length; i++) {
    const match = tokens[i].match(/^\(?(\d{3,6})\)?[.,:]?$/)
    if (!match) continue
    const digits = match[1]
    const prev = tokens[i - 1] || ''
    // Ícone colado no número: token anterior de 1 caractere (letra ou
    // símbolo solto) e o OCR ainda leu um "1" espúrio na frente do
    // shortcode. Só remove quando sobra um shortcode plausível (3-5).
    const iconNoiseBefore = prev.length === 1 && /[a-zA-ZÀ-ÿ€£$¥<>|/\\]/.test(prev)
    if (iconNoiseBefore && digits.length >= 4 && digits.startsWith('1')) {
      return {
        value: digits.slice(1),
        confidence: 0.7,
        kind: 'shortcode',
        note: 'dígito espúrio do ícone removido'
      }
    }
    return { value: digits, confidence: 0.8, kind: 'shortcode' }
  }
  return null
}

/**
 * Avalia uma linha do cabeçalho como candidata a remetente.
 * Retorna { value, confidence, kind } ou null se for lixo/implausível.
 */
function evaluateSenderLine(line) {
  if (!line || line.length > 60) return null
  if (isSeparatorLine(line) && (findDate(line) || findTime(line))) return null
  if (NOISE_LINES.some(re => re.test(line))) return null

  const number = evaluateNumberCandidate(line)
  const name = evaluateNameCandidate(line)
  if (number && name) {
    // Linha com nome plausível e número solto (ex.: "Claro 1234"):
    // o nome manda. Número só vence nome quando o nome é fraco.
    return name.confidence >= 0.7 ? name : number
  }
  return number || name
}

function normalizeForDuplicateCheck(text) {
  return removeAccents(text.toLowerCase()).replace(/[^a-z0-9]/g, '')
}

/** Remove tokens de símbolo isolados do corpo ("Apenas | RS1,99" -> "Apenas RS1,99"). */
function cleanBodyLine(line) {
  return line
    .replace(/\s[|\\^~<>]\s/g, ' ')
    .replace(/\s[|\\^~<>]$/, '')
    .replace(/^[|\\^~<>]\s/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function parseSmsText(rawText, options = {}) {
  const warnings = []
  const text = typeof rawText === 'string' ? rawText : ''
  const referenceDate = parseReferenceDate(options.referenceDate)
  const lines = text
    .split(/\r?\n/)
    .map(line => line.replace(/\s+/g, ' ').trim())

  let sender = null
  let senderConfidence = 0
  let date = null
  let dateConfidence = 0
  let dateEstimated = false
  let weekdaySeen = null
  let relativeDaySeen = null
  const messages = []
  let current = null
  let senderConsumed = false

  // Cabeçalho da tela: linhas antes do primeiro separador de data/hora.
  // Avaliamos todas como candidatas a remetente e vence a mais confiável;
  // o resto do cabeçalho (barra de status, ícones, fragmento do balão
  // anterior) é descartado. Sem remetente plausível, só descartamos as
  // linhas classificadas como lixo/fragmento duplicado.
  const firstSeparatorIdx = lines.findIndex(line =>
    line && isSeparatorLine(line) && (findDate(line) || findTime(line))
  )
  const headerLines = new Set()
  if (firstSeparatorIdx > 0) {
    const laterText = normalizeForDuplicateCheck(lines.slice(firstSeparatorIdx + 1).join(' '))
    let best = null
    const discardable = new Set()
    for (let i = 0; i < firstSeparatorIdx; i++) {
      const line = lines[i]
      if (!line) continue
      const explicit = line.match(/^de:\s*(.+)$/i)
      const candidate = evaluateSenderLine(explicit ? explicit[1] : line)
      if (candidate) {
        const scored = explicit
          ? { ...candidate, confidence: Math.max(candidate.confidence, 0.9) }
          : candidate
        if (!best || scored.confidence > best.confidence) best = scored
      }
      const normalized = normalizeForDuplicateCheck(line)
      const isDuplicateFragment = normalized.length >= 8 && laterText.includes(normalized)
      if (!candidate && (isGarbageLine(line) || isDuplicateFragment)) {
        discardable.add(i)
      }
    }
    if (best) {
      sender = best.value
      senderConfidence = best.confidence
      senderConsumed = true
      if (best.note) {
        warnings.push(`Remetente "${best.value}" reconhecido no cabeçalho com ${best.note}.`)
      }
      for (let i = 0; i < firstSeparatorIdx; i++) headerLines.add(i)
    } else {
      for (const i of discardable) headerLines.add(i)
    }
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
    if (headerLines.has(i)) continue
    if (isGarbageLine(rawLine)) continue

    // Remetente explícito: "De: Banco Exemplo" (validado como os demais)
    const explicit = rawLine.match(/^de:\s*(.+)$/i)
    if (explicit && !sender) {
      const candidate = evaluateSenderLine(explicit[1])
      if (candidate) {
        sender = candidate.value
        senderConfidence = Math.max(candidate.confidence, 0.9)
      }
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
      if (!weekdaySeen) weekdaySeen = findWeekday(rawLine)
      if (!relativeDaySeen && /\b(hoje|ontem)\b/i.test(rawLine)) {
        relativeDaySeen = rawLine.match(/\b(hoje|ontem)\b/i)[1].toLowerCase()
      }
      current = { hora: lineTime, corpo: '' }
      continue
    }

    // Fora do cabeçalho (sem separador no texto): a primeira linha limpa
    // pode ser o remetente, se for plausível.
    if (!sender && !senderConsumed && messages.length === 0 && !current) {
      const candidate = evaluateSenderLine(rawLine)
      const next = lines.slice(i + 1).find(l => l.length > 0) || ''
      const nextIsSeparator = isSeparatorLine(next) && (findDate(next) || findTime(next))
      if (candidate && (nextIsSeparator || i === 0)) {
        sender = candidate.value
        senderConfidence = nextIsSeparator
          ? candidate.confidence
          : Math.min(candidate.confidence, 0.55)
        senderConsumed = true
        continue
      }
      senderConsumed = true
    }

    // Hora no fim da linha de corpo: "...obrigado 14:32"
    let bodyLine = cleanBodyLine(rawLine)
    let trailingTime = null
    const trailing = bodyLine.match(new RegExp(`^(.*\\S)\\s+${TIME_CORE}$`))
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

  // Data estimada: print mostra só o dia da semana (ou hoje/ontem) e há
  // uma data de referência do arquivo para ancorar a estimativa.
  if (!date && referenceDate && (weekdaySeen || relativeDaySeen)) {
    if (weekdaySeen) {
      const estimated = estimateDateFromWeekday(weekdaySeen, referenceDate)
      date = toIsoDate(estimated)
      dateConfidence = 0.45
      dateEstimated = true
      warnings.push(
        `Data estimada pelo dia da semana ("${weekdaySeen.name}") a partir da data do arquivo ` +
        `(${toIsoDate(referenceDate)}): ocorrência mais recente desse dia da semana.`
      )
    } else {
      const estimated = new Date(
        referenceDate.getFullYear(),
        referenceDate.getMonth(),
        referenceDate.getDate() - (relativeDaySeen === 'ontem' ? 1 : 0)
      )
      date = toIsoDate(estimated)
      dateConfidence = 0.5
      dateEstimated = true
      warnings.push(
        `Data estimada a partir de "${relativeDaySeen}" e da data do arquivo (${toIsoDate(referenceDate)}).`
      )
    }
  }

  if (!sender) warnings.push('Remetente não identificado no texto do OCR.')
  if (!date) {
    if (weekdaySeen && !referenceDate) {
      warnings.push('Data não identificada: o print mostra só o dia da semana e não há data do arquivo para estimar.')
    } else if (relativeDaySeen && !referenceDate) {
      warnings.push('Data relativa ("hoje"/"ontem") encontrada; data não preenchida para não inventar o dia.')
    } else {
      warnings.push('Data não identificada no texto do OCR.')
    }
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
    dateEstimated,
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
