import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { inside } from '../src/main/service'

it('stops checking at the normalized project root even when a stored folder ends with a separator', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-folder-'))
  const dirname = path.dirname
  // Fail the old unbounded walk before it can get stuck at the filesystem root.
  const guard = vi.spyOn(path, 'dirname').mockImplementation(file => {
    if (file === root || dirname(file) === file) throw new Error('walked past project root')
    return dirname(file)
  })
  try {
    const relative = path.join('附件', '交付.pdf')
    const expected = path.join(root, relative)
    expect(inside(root + path.sep, relative)).toBe(expected)
    expect(inside(root + path.sep + '.', relative)).toBe(expected)
  } finally {
    guard.mockRestore()
    fs.rmSync(root, { recursive: true, force: true })
  }
})

it('distinguishes a dot-prefixed name from the parent directory and rejects redirected subfolders', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-folder-'))
  try {
    const link = path.join(root, '已移动')
    const moved = path.join(root, '原目录')
    fs.mkdirSync(moved)
    fs.symlinkSync(moved, link, 'junction')
    for (const name of ['.', '..', path.join('..', '其他项目'), path.resolve(root, '绝对路径')]) {
      expect(() => inside(root, name)).toThrow('文件路径超出')
    }
    expect(() => inside(root, path.join('已移动', '清单.pdf'))).toThrow('符号链接')
    fs.rmdirSync(moved)
    expect(() => inside(root, path.join('已移动', '清单.pdf'))).toThrow('符号链接')
    expect(inside(root, '..客户资料')).toBe(path.join(root, '..客户资料'))
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
