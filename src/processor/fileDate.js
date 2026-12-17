/**
 * Data de referência de um print de SMS, usada para estimar a data da
 * mensagem quando o print mostra só o dia da semana.
 *
 * Ordem de preferência:
 * 1. EXIF DateTimeOriginal (ou DateTime) dentro do JPEG — é a data em
 *    que o print foi tirado, a mais confiável.
 * 2. mtime do arquivo (data de modificação; cópias normalmente preservam).
 * 3. birthtime do arquivo, se o mtime não estiver disponível.
 */
import fs from 'fs'

const EXIF_HEADER = 'Exif\0\0'

/**
 * Lê DateTimeOriginal/DateTime de um buffer JPEG com EXIF.
 * Retorna Date ou null. Parser mínimo de TIFF (sem dependências):
 * procura o segmento APP1 "Exif\0\0", lê o IFD0 e o ExifIFD.
 */
export function parseExifDateTime(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null
  if (buffer[0] !== 0xff || buffer[1] !== 0xd8) return null // não é JPEG

  let offset = 2
  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff) return null
    const marker = buffer[offset + 1]
    if (marker === 0xda || marker === 0xd9) return null // início da imagem/fim
    const segmentLength = buffer.readUInt16BE(offset + 2)
    if (segmentLength < 2) return null
    const segmentStart = offset + 4
    const segmentEnd = offset + 2 + segmentLength
    if (marker === 0xe1 && segmentEnd <= buffer.length) {
      const header = buffer.toString('latin1', segmentStart, segmentStart + 6)
      if (header === EXIF_HEADER) {
        return readTiffDateTime(buffer, segmentStart + 6, segmentEnd)
      }
    }
    offset = segmentEnd
  }
  return null
}

function readTiffDateTime(buffer, tiffStart, segmentEnd) {
  if (tiffStart + 8 > segmentEnd) return null
  const byteOrder = buffer.toString('latin1', tiffStart, tiffStart + 2)
  const littleEndian = byteOrder === 'II'
  if (!littleEndian && byteOrder !== 'MM') return null

  const read16 = pos => (littleEndian ? buffer.readUInt16LE(pos) : buffer.readUInt16BE(pos))
  const read32 = pos => (littleEndian ? buffer.readUInt32LE(pos) : buffer.readUInt32BE(pos))

  if (read16(tiffStart + 2) !== 42) return null
  const ifd0Offset = read32(tiffStart + 4)

  const readAscii = (entryPos) => {
    const count = read32(entryPos + 4)
    if (count === 0 || count > 64) return null
    const valueOffset = count <= 4 ? entryPos + 8 : tiffStart + read32(entryPos + 8)
    if (valueOffset + count > segmentEnd) return null
    return buffer.toString('latin1', valueOffset, valueOffset + count).replace(/\0.*$/, '').trim()
  }

  const scanIfd = (ifdOffset, wantedTags) => {
    const found = {}
    const ifdPos = tiffStart + ifdOffset
    if (ifdPos + 2 > segmentEnd) return found
    const entries = read16(ifdPos)
    for (let i = 0; i < entries; i++) {
      const entryPos = ifdPos + 2 + i * 12
      if (entryPos + 12 > segmentEnd) break
      const tag = read16(entryPos)
      if (wantedTags.includes(tag)) {
        found[tag] = entryPos
      }
    }
    return found
  }

  // IFD0: 0x0132 = DateTime, 0x8769 = ponteiro para o ExifIFD
  const ifd0 = scanIfd(ifd0Offset, [0x0132, 0x8769])
  let dateTimeOriginal = null
  if (ifd0[0x8769] !== undefined) {
    const exifIfdOffset = read32(ifd0[0x8769] + 8)
    // ExifIFD: 0x9003 = DateTimeOriginal, 0x9004 = DateTimeDigitized
    const exifIfd = scanIfd(exifIfdOffset, [0x9003, 0x9004])
    const entry = exifIfd[0x9003] ?? exifIfd[0x9004]
    if (entry !== undefined) dateTimeOriginal = readAscii(entry)
  }
  const raw = dateTimeOriginal || (ifd0[0x0132] !== undefined ? readAscii(ifd0[0x0132]) : null)
  if (!raw) return null

  // Formato EXIF: "AAAA:MM:DD HH:MM:SS"
  const match = raw.match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/)
  if (!match) return null
  const date = new Date(
    parseInt(match[1], 10),
    parseInt(match[2], 10) - 1,
    parseInt(match[3], 10),
    parseInt(match[4], 10),
    parseInt(match[5], 10),
    parseInt(match[6], 10)
  )
  return Number.isNaN(date.getTime()) ? null : date
}

/**
 * Data de referência do arquivo do print.
 * Retorna { date: Date, source: 'exif' | 'mtime' | 'birthtime' } ou null.
 */
export function getFileReferenceDate(filePath) {
  let stat
  try {
    stat = fs.statSync(filePath)
  } catch {
    return null
  }

  // EXIF só existe em JPEG; lê só o começo do arquivo (segmentos iniciais)
  if (/\.jpe?g$/i.test(filePath)) {
    try {
      const fd = fs.openSync(filePath, 'r')
      try {
        const head = Buffer.alloc(256 * 1024)
        const bytesRead = fs.readSync(fd, head, 0, head.length, 0)
        const exifDate = parseExifDateTime(head.subarray(0, bytesRead))
        if (exifDate) return { date: exifDate, source: 'exif' }
      } finally {
        fs.closeSync(fd)
      }
    } catch {
      // Sem EXIF legível: cai para as datas do arquivo
    }
  }

  if (stat.mtime && stat.mtime.getTime() > 0) {
    return { date: stat.mtime, source: 'mtime' }
  }
  if (stat.birthtime && stat.birthtime.getTime() > 0) {
    return { date: stat.birthtime, source: 'birthtime' }
  }
  return null
}

export default getFileReferenceDate
