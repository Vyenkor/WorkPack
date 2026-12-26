import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { fileDigestSync } from '../src/main/file-digest'
import { WorkPackService } from '../src/main/service'

it('handles empty files and closes the original on a read error', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-verify-'))
  const file = path.join(root, '原件.pdf')
  try {
    fs.writeFileSync(file, '')
    expect(fileDigestSync(file)).toBe(createHash('sha256').digest('hex'))
    const close = vi.spyOn(fs, 'closeSync')
    const read = vi.spyOn(fs, 'readSync').mockImplementationOnce(() => { throw new Error('读取失败') })
    try {
      expect(() => fileDigestSync(file)).toThrow('读取失败')
      expect(close).toHaveBeenCalledWith(read.mock.calls[0][0])
    } finally { read.mockRestore(); close.mockRestore() }
  } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }) }
})

it('verifies every byte of a relocated output without loading the whole document into memory', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-relink-'))
  const projectRoot = path.join(root, 'projects')
  fs.mkdirSync(projectRoot)
  const service = new WorkPackService(path.join(root, 'data'), undefined, { projectRoot })
  try {
    const projectId = service.saveProject({ name: '项目', customer: '客户', owner: '负责人', contact: '', note: '' })
    const eventId = service.createLibraryEvent({ projectId, name: '验收' })
    service.saveItem({ eventId, name: '签字回执', note: '' })
    const itemId = service.snapshot().projects[0].events[0].items[0].id
    const source = path.join(root, '回执.pdf')
    const bytes = Buffer.alloc((2 << 20) + 17, 0x41)
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    fs.writeFileSync(source, bytes)
    const outputId = randomUUID()
    const copy = service.recordOutput(source, { projectId, itemId, outputId, version: 1, sha256, imported: true })
    const filename = path.join(service.projectPath(projectId), copy.path)
    const versionId = service.listOutputs()[0].versions[0].id
    fs.unlinkSync(filename)
    const wholeFile = vi.spyOn(fs, 'readFileSync')
    try {
      bytes[bytes.length - 1] = 0x42
      fs.writeFileSync(source, bytes)
      expect(() => service.relocateOutputVersion(versionId, source)).toThrow('需要该版本的原件')
      expect(service.listOutputs()[0].exists).toBe(false)
      expect(fs.readdirSync(path.dirname(filename))).toEqual([])
      bytes[bytes.length - 1] = 0x41
      fs.writeFileSync(source, bytes)
      service.relocateOutputVersion(versionId, source)
      const restored = service.outputPath(outputId)
      expect(service.outputVersionPath(versionId)).toBe(restored)
      expect(() => service.relocateOutputVersion(versionId, source)).toThrow('文件仍在')
      expect(wholeFile.mock.calls.some(([name]) => String(name).endsWith('.pdf'))).toBe(false)
    } finally { wholeFile.mockRestore() }
    expect(fs.readFileSync(service.outputPath(outputId)).equals(bytes)).toBe(true)
  } finally {
    service.close()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})
