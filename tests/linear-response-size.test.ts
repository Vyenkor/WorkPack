import { gzipSync, gunzipSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import { LinearReader } from '../src/main/linear-api'
import { exampleProject, identity, pageOf } from './linear-fixtures'

const binding = {
  key: 'synthetic-test-credential',
  identity: { workspaceId: identity.organization.id, workspace: identity.organization.name,
    accountId: identity.viewer.id, account: identity.viewer.displayName }
}
const input = { search: '', after: null }
const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
const payload = (description = '') => ({ data: { ...identity, projects: pageOf([{ ...exampleProject, description }]) } })
const readerFor = (response: Response) => new LinearReader(async () => response)

describe('Linear response body limits', () => {
  it('decodes UTF-8 across chunk boundaries without a content length', async () => {
    const bytes = encode(payload('中文资料'))
    const stream = new ReadableStream<Uint8Array>({ start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    } })
    const page = await readerFor(new Response(stream)).projects(binding, input, new AbortController().signal)
    expect(page.items[0].description).toBe('中文资料')
  })

  it('accepts a full page of long Chinese descriptions', async () => {
    const projects = Array.from({ length: 20 }, (_, i) => ({ ...exampleProject, id: `p${i}`, description: '中'.repeat(100_000) }))
    const page = await readerFor(Response.json({ data: { ...identity, projects: pageOf(projects) } }))
      .projects(binding, input, new AbortController().signal)
    expect(page.items).toHaveLength(20)
    expect(page.items[19].description).toHaveLength(100_000)
  })

  it('rejects an advertised oversized response before reading it', async () => {
    const cancel = vi.fn()
    const stream = new ReadableStream<Uint8Array>({ cancel })
    const response = new Response(stream, { headers: { 'content-length': String(17 * 1024 * 1024) } })
    await expect(readerFor(response).projects(binding, input, new AbortController().signal)).rejects.toThrow('不完整')
    expect(cancel).toHaveBeenCalledOnce()
  })

  it('limits decoded bytes even when the compressed length is small', async () => {
    const compressed = gzipSync(Buffer.alloc(17 * 1024 * 1024, 32))
    const decoded = gunzipSync(compressed)
    const cancel = vi.fn()
    const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(decoded) }, cancel })
    const response = new Response(stream, { headers: { 'content-encoding': 'gzip', 'content-length': String(compressed.length) } })
    await expect(readerFor(response).projects(binding, input, new AbortController().signal)).rejects.toThrow('不完整')
    expect(cancel).toHaveBeenCalledOnce()
  })

  it('stops a chunked response without an advertised length', async () => {
    const cancel = vi.fn()
    let count = 0
    const chunk = new Uint8Array(1024 * 1024)
    const stream = new ReadableStream<Uint8Array>({ pull(controller) {
      count++
      controller.enqueue(chunk)
    }, cancel })
    await expect(readerFor(new Response(stream)).projects(binding, input, new AbortController().signal)).rejects.toThrow('不完整')
    expect(cancel).toHaveBeenCalledOnce()
    expect(count).toBeLessThanOrEqual(18)
  })

  it('cancels an in-flight body and reports cancellation', async () => {
    const controller = new AbortController()
    const cancel = vi.fn()
    let started!: () => void
    const reading = new Promise<void>(resolve => { started = resolve })
    const stream = new ReadableStream<Uint8Array>({ pull() { started() }, cancel })
    const result = readerFor(new Response(stream)).projects(binding, input, controller.signal)
    await reading
    controller.abort()
    await expect(result).rejects.toThrow('已取消')
    expect(cancel).toHaveBeenCalledOnce()
  })

  it('reports a timeout during response reading', async () => {
    const timeout = new AbortController()
    const spy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal)
    try {
      let started!: () => void
      const reading = new Promise<void>(resolve => { started = resolve })
      const stream = new ReadableStream<Uint8Array>({ pull() { started() } })
      const result = readerFor(new Response(stream)).projects(binding, input, new AbortController().signal)
      await reading
      timeout.abort()
      await expect(result).rejects.toThrow('超时')
    } finally { spy.mockRestore() }
  })

  it('redacts stream failures, malformed JSON and GraphQL errors', async () => {
    let first = true
    const stream = new ReadableStream<Uint8Array>({ pull(controller) {
      if (first) { first = false; controller.enqueue(encode({ data: 'partial' })) }
      else controller.error(new Error(binding.key))
    } })
    const cases = [new Response(stream), new Response(`{${binding.key}`),
      Response.json({ data: {}, errors: [{ message: binding.key, extensions: { code: 'FORBIDDEN' } }] }, { status: 400 })]
    for (const response of cases) {
      const result = readerFor(response).projects(binding, input, new AbortController().signal)
      await expect(result).rejects.not.toThrow(binding.key)
      await expect(result).rejects.toThrow(/读取|不完整|权限/)
    }
  })
})
