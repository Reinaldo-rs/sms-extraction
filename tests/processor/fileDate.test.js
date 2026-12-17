import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { parseExifDateTime, getFileReferenceDate } from '../../src/processor/fileDate.js'

/** Monta um JPEG mínimo com EXIF DateTimeOriginal (little-endian). */
function buildExifJpeg(dateTimeOriginal) {
  const tiff = Buffer.alloc(64)
  tiff.write('II', 0, 'latin1')
  tiff.writeUInt16LE(42, 2)
  tiff.writeUInt32LE(8, 4) // IFD0 logo depois do cabeçalho TIFF
  // IFD0: 1 entrada, tag 0x8769 (ponteiro para o ExifIFD em 26)
  tiff.writeUInt16LE(1, 8)
  tiff.writeUInt16LE(0x8769, 10)
  tiff.writeUInt16LE(4, 12) // tipo LONG
  tiff.writeUInt32LE(1, 14)
  tiff.writeUInt32LE(26, 18)
  tiff.writeUInt32LE(0, 22) // próximo IFD: nenhum
  // ExifIFD em 26: 1 entrada, tag 0x9003 (DateTimeOriginal), ASCII 20 bytes em 44
  tiff.writeUInt16LE(1, 26)
  tiff.writeUInt16LE(0x9003, 28)
  tiff.writeUInt16LE(2, 30) // tipo ASCII
  tiff.writeUInt32LE(20, 32)
  tiff.writeUInt32LE(44, 36)
  tiff.writeUInt32LE(0, 40)
  tiff.write(`${dateTimeOriginal}\0`, 44, 'latin1')

  const app1Payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff])
  const app1 = Buffer.alloc(4)
  app1[0] = 0xff
  app1[1] = 0xe1
  app1.writeUInt16BE(app1Payload.length + 2, 2)
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, app1Payload, Buffer.from([0xff, 0xd9])])
}

describe('fileDate', () => {
  it('lê DateTimeOriginal do EXIF de um JPEG', () => {
    const date = parseExifDateTime(buildExifJpeg('2026:01:19 10:35:00'))
    assert.ok(date instanceof Date)
    assert.equal(date.getFullYear(), 2026)
    assert.equal(date.getMonth(), 0)
    assert.equal(date.getDate(), 19)
    assert.equal(date.getHours(), 10)
    assert.equal(date.getMinutes(), 35)
  })

  it('buffer sem EXIF ou não-JPEG volta null', () => {
    assert.equal(parseExifDateTime(Buffer.from('não é jpeg')), null)
    assert.equal(parseExifDateTime(Buffer.from([0xff, 0xd8, 0xff, 0xd9])), null)
  })

  it('sem EXIF, usa o mtime do arquivo como referência', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sms-extraction-'))
    const file = path.join(dir, 'print.png')
    fs.writeFileSync(file, 'conteúdo qualquer')
    const mtime = new Date(2026, 11, 17, 12, 0, 0)
    fs.utimesSync(file, mtime, mtime)
    const reference = getFileReferenceDate(file)
    assert.equal(reference.source, 'mtime')
    assert.equal(reference.date.getFullYear(), 2026)
    assert.equal(reference.date.getMonth(), 11)
    assert.equal(reference.date.getDate(), 17)
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('arquivo inexistente volta null', () => {
    assert.equal(getFileReferenceDate('/nao/existe/print.jpg'), null)
  })
})
