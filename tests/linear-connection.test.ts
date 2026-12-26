import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LinearReader } from '../src/main/linear-api'
import { LinearConnection } from '../src/main/linear-connection'

const key = 'sample-personal-key-for-tests'
const data = { viewer: { id: 'a1', displayName: '李工' }, organization: { id: 'w1', name: '项目部' } }
const identity = { accountId: 'a1', account: '李工', workspaceId: 'w1', workspace: '项目部' }
const directories: string[] = []
afterEach(() => {
  for (const dir of directories.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function fixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-linear-'))
  directories.push(directory)
  const request = vi.fn<ConstructorParameters<typeof LinearReader>[0]>(async () => Response.json({ data }))
  const confirm = vi.fn(async () => true)
  // A fake OS vault. Exercise the real Windows protection in the desktop suite.
  const vault: string[] = []
  const protection = {
    isAsyncEncryptionAvailable: vi.fn(async () => true),
    encryptStringAsync: vi.fn(async (value: string) => Buffer.from(String(vault.push(value)))),
    decryptStringAsync: vi.fn(async (value: Buffer) => ({ result: vault[Number(value.toString()) - 1], shouldReEncrypt: false }))
  }
  const open = () => new LinearConnection(directory, new LinearReader(request), confirm, protection)
  return { directory, request, confirm, protection, open, client: open(), file: path.join(directory, 'linear-connection.bin') }
}

describe('optional Linear connection', () => {
  it('does not store a malformed account name sent by Linear', async () => {
    const f = fixture()
    f.request.mockResolvedValueOnce(Response.json({ data: { ...data, viewer: { id: 'a1', displayName: '用户\ud800' } } }))
    await expect(f.client.connect({ key, remember: true })).rejects.toThrow('不完整')
    expect(f.protection.encryptStringAsync).not.toHaveBeenCalled()
    expect(fs.existsSync(f.file)).toBe(false)
  })

  it('makes a single fixed read, requires confirmation and keeps the default connection in memory', async () => {
    const f = fixture()
    expect(await f.client.status()).toEqual({ state: 'idle', canRemember: true })
    expect(f.request).not.toHaveBeenCalled()
    f.confirm.mockResolvedValueOnce(false)
    expect(await f.client.connect({ key, remember: true })).toMatchObject({ state: 'idle' })
    expect(f.confirm).toHaveBeenCalledWith(identity)
    expect(f.request).toHaveBeenCalledTimes(1)
    const [url, init] = f.request.mock.calls[0]
    expect(url).toBe('https://api.linear.app/graphql')
    expect(init).toMatchObject({ redirect: 'error', credentials: 'omit', cache: 'no-store', method: 'POST', headers: { Authorization: key } })
    const body = JSON.parse(String(init.body))
    expect(body.query).toMatch(/^query WorkPackIdentity/)
    expect(init.body).not.toContain(key)
    expect(init.body).not.toMatch(/mutation|subscription/)
    expect(await f.client.connect({ key, remember: false })).toEqual({ state: 'connected', identity, remembered: false })
    expect(fs.readdirSync(f.directory)).toHaveLength(0)
    await expect(f.client.connect({ key, remember: false })).rejects.toThrow('断开')
    f.client.close()
    expect(await f.open().status()).toMatchObject({ state: 'idle' })
  })

  it('restores a protected binding offline, handles rotation and removes it without a request', async () => {
    const f = fixture()
    const connection = await f.client.connect({ key, remember: true })
    expect(connection).toEqual({ state: 'connected', identity, remembered: true })
    expect(fs.readFileSync(f.file, 'utf8')).not.toContain(key)
    f.client.close()
    f.protection.decryptStringAsync.mockResolvedValueOnce({ result: JSON.stringify({ identity, key }), shouldReEncrypt: true })
    const again = f.open()
    expect(await again.status()).toEqual(connection)
    expect(f.protection.encryptStringAsync).toHaveBeenCalledTimes(2)
    expect(await again.disconnect()).toMatchObject({ state: 'idle' })
    expect(fs.readdirSync(f.directory)).toEqual([])
    expect(f.request).toHaveBeenCalledTimes(1)
  })

  it('keeps a readable saved binding when re-encryption fails and still removes it on disconnect', async () => {
    const f = fixture()
    const expected = await f.client.connect({ key, remember: true })
    const saved = fs.readFileSync(f.file)
    f.client.close()
    f.protection.decryptStringAsync.mockResolvedValueOnce({ result: JSON.stringify({ key, identity }), shouldReEncrypt: true })
    f.protection.encryptStringAsync.mockRejectedValueOnce(new Error(key))

    const restored = f.open()
    expect(await restored.status()).toEqual(expected)
    expect(fs.readFileSync(f.file)).toEqual(saved)
    expect(fs.existsSync(f.file + '.tmp')).toBe(false)

    restored.close()
    const reopened = f.open()
    expect(await reopened.status()).toEqual(expected)
    expect(await reopened.disconnect()).toEqual({ state: 'idle', canRemember: true })
    expect(fs.existsSync(f.file)).toBe(false)
    expect(fs.existsSync(f.file + '.tmp')).toBe(false)
    expect(f.request).toHaveBeenCalledTimes(1)
  })

  it.each(['removed', 'changed', 'oversized'] as const)('does not reactivate a %s binding after a failed migration', async change => {
    const f = fixture()
    await f.client.connect({ key, remember: true })
    f.client.close()
    f.protection.decryptStringAsync.mockResolvedValueOnce({ result: JSON.stringify({ key, identity }), shouldReEncrypt: true })
    const replacement = change === 'changed' ? Buffer.from('2') : Buffer.alloc(65537)
    f.protection.encryptStringAsync.mockImplementationOnce(async () => {
      if (change === 'removed') fs.unlinkSync(f.file)
      else fs.writeFileSync(f.file, replacement)
      throw new Error(key)
    })
    const reopened = f.open()
    expect(await reopened.status()).toEqual({ state: 'unreadable' })
    if (change === 'removed') expect(fs.existsSync(f.file)).toBe(false)
    else expect(fs.readFileSync(f.file)).toEqual(replacement)
    expect(f.request).toHaveBeenCalledTimes(1)
    reopened.close()
  })

  it('refuses to persist without encryption, supports session-only use and clears unreadable bindings', async () => {
    const f = fixture()
    f.protection.isAsyncEncryptionAvailable.mockResolvedValue(false)
    await expect(f.client.connect({ key, remember: true })).rejects.toThrow('加密')
    expect(fs.readdirSync(f.directory)).toEqual([])
    expect(await f.client.connect({ key, remember: false })).toMatchObject({ state: 'connected', remembered: false })
    await f.client.disconnect()
    fs.writeFileSync(f.file, 'invalid')
    expect(await f.client.status()).toEqual({ state: 'unreadable' })
    f.protection.isAsyncEncryptionAvailable.mockResolvedValue(true)
    expect(await f.client.status()).toEqual({ state: 'unreadable' })
    expect(await f.client.disconnect()).toEqual({ state: 'idle', canRemember: true })
    expect(fs.existsSync(f.file)).toBe(false)
  })

  it('keeps the original account on mismatch and discards partial or untrusted responses', async () => {
    const f = fixture()
    const previous = await f.client.connect({ key, remember: true })
    f.request.mockResolvedValueOnce(Response.json({ data: { ...data, organization: { id: 'w2', name: '项目部' } } }))
    await expect(f.client.check()).rejects.toThrow('发生变化')
    expect(await f.client.status()).toEqual(previous)
    f.request.mockResolvedValueOnce(Response.json({ data: { ...data, viewer: { id: 'a1', displayName: key } } }))
    await expect(f.client.check()).rejects.toThrow('不完整')
    f.request.mockResolvedValueOnce(Response.json({ data, errors: [{ message: key }] }))
    await expect(f.client.check()).rejects.toThrow('不完整')
    f.request.mockRejectedValueOnce(new Error(key))
    await expect(f.client.check()).rejects.toThrow('网络')
    expect(await f.client.status()).toEqual(previous)
    expect(f.protection.encryptStringAsync).toHaveBeenCalledTimes(1)
  })

  it.each([[401, '权限'], [403, '权限'], [429, '上限'], [500, '稍后重试']] as const)('sanitizes HTTP %d', async (status, hint) => {
    const f = fixture()
    f.request.mockResolvedValueOnce(new Response(key, { status }))
    await expect(f.client.connect({ key, remember: true })).rejects.toThrow(hint)
    expect(f.confirm).not.toHaveBeenCalled()
    expect(fs.readdirSync(f.directory)).toEqual([])
  })

  it('rejects invalid IPC input and never passes arbitrary URLs or documents to the reader', async () => {
    const f = fixture()
    for (const value of [{ key: '', remember: false }, { key: key + '\nx: y', remember: false },
      { key, remember: false, query: 'custom' }, { key, url: 'https://example.org/', remember: true }]) {
      await expect(f.client.connect(value)).rejects.toThrow('有效')
    }
    expect(f.request).not.toHaveBeenCalled()
  })

  it('blocks concurrent changes and cancels in-flight reads on exit', async () => {
    const f = fixture()
    f.request.mockImplementationOnce(async (_url, { signal }) => new Promise((_resolve, reject) => {
      signal!.addEventListener('abort', () => reject(new Error(key)), { once: true })
    }))
    const work = f.client.connect({ key, remember: true })
    await vi.waitFor(() => expect(f.request).toHaveBeenCalledTimes(1))
    await expect(f.client.connect({ key, remember: false })).rejects.toThrow('正在处理')
    f.client.close()
    await expect(work).rejects.toThrow('取消')
    expect(f.confirm).not.toHaveBeenCalled()
    expect(fs.existsSync(f.file)).toBe(false)
  })
})
