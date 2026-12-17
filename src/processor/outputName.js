/**
 * Nome padronizado do JSON de saída: YYYY-MM-DD_Remetente_Nmsgs.json
 *
 * Quando a data não tem ano (dd/mm) ou não foi identificada, o nome diz
 * isso em vez de inventar: `sem-ano-19-01_Claro_2msgs.json`,
 * `sem-data_522_1msg.json`. Remetente ausente vira `sem-remetente`.
 */

export function sanitizeForFileName(value) {
  const clean = String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9+]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return clean || 'sem-remetente'
}

export function standardizedFileName(result) {
  let datePart
  if (/^\d{4}-\d{2}-\d{2}$/.test(result.data || '')) {
    datePart = result.data
  } else if (/^\d{2}\/\d{2}$/.test(result.data || '')) {
    const [day, month] = result.data.split('/')
    datePart = `sem-ano-${day}-${month}`
  } else {
    datePart = 'sem-data'
  }
  const senderPart = result.remetente ? sanitizeForFileName(result.remetente) : 'sem-remetente'
  const count = (result.mensagens || []).length
  const countPart = count === 1 ? '1msg' : `${count}msgs`
  return `${datePart}_${senderPart}_${countPart}.json`
}

/** Evita sobrescrever: se o nome já foi usado no lote, sufixa -2, -3... */
export function uniqueFileName(name, usedNames) {
  if (!usedNames.has(name)) {
    usedNames.add(name)
    return name
  }
  const base = name.replace(/\.json$/, '')
  let suffix = 2
  while (usedNames.has(`${base}-${suffix}.json`)) suffix += 1
  const unique = `${base}-${suffix}.json`
  usedNames.add(unique)
  return unique
}
