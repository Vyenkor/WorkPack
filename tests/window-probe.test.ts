import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { setImmediate } from 'node:timers/promises'
import { afterEach, assert, expect, it, vi } from 'vitest'
import { startWindowProbe } from './window-probe'

const spawn = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', () => ({ spawn }))

function setup() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    exitCode: null, signalCode: null, kill: vi.fn(() => true)
  })
  spawn.mockReturnValueOnce(child)
  const probe = startWindowProbe()
  return { child, probe }
}

afterEach(() => { vi.useRealTimers() })

it('rejects at the deadline even if a descendant keeps stdout open and sends a late result', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const { child, probe } = setup()
  try {
    const result = probe.hitTest(12, { drag: { x: 1, y: 2 } }).catch(error => error)
    vi.advanceTimersByTime(30_000)
    if (!child.stdout.destroyed) child.stdout.write('{"drag":2}\n')
    expect(await result).toMatchObject({ message: expect.stringContaining('Timed out waiting for WM_NCHITTEST after 30s') })
    expect(child.stdout.destroyed).toBe(true)
    expect(child.kill).toHaveBeenCalledOnce()
  } finally { probe.close() }
})

it.each([
  ['exit', '7'], ['stdin', 'EPIPE'], ['spawn', 'ENOENT'], ['stdout', 'EIO']
])('reports %s failure without waiting for stdout EOF', async (failure, reason) => {
  const { child, probe } = setup()
  try {
    const result = probe.region(12).catch(error => error)
    child.stderr.write('native diagnostic')
    if (failure === 'exit') child.emit('exit', 7, null)
    else if (failure === 'stdin') child.stdin.emit('error', new Error(reason))
    else if (failure === 'stdout') child.stdout.emit('error', new Error(reason))
    else child.emit('error', new Error(reason))
    const error = await Promise.race([result, setImmediate('still waiting')])
    assert(error instanceof Error)
    expect(error.message).toContain('GetWindowRgnBox')
    expect(error.message).toContain('native diagnostic')
    expect(error.message).toContain(reason)
    expect(child.stdout.destroyed).toBe(true)
  } finally { probe.close() }
})

it('accepts split responses and reuses the same process across requests', async () => {
  const { child, probe } = setup()
  try {
    const first = probe.hitTest(12, { drag: { x: 1, y: 2 } })
    child.stdout.write('{"drag"')
    child.stdout.write(':2}\r\n')
    expect(await first).toEqual({ drag: 2 })
    const second = probe.region(12)
    child.stdout.write('0\r\n')
    expect(await second).toBe(0)
    expect(child.kill).not.toHaveBeenCalled()
  } finally { probe.close() }
})

it('keeps bounded stage diagnostics without exposing compiler paths on unexpected EOF', async () => {
  const { child, probe } = setup()
  try {
    const result = probe.region(12).catch(error => error)
    child.stderr.write('Compiling Win32 bindings\r\nC:\\Users\\runner\\private\\source.cs\r\n' + 'x'.repeat(2000))
    child.stdout.end()
    const error = await result
    assert(error instanceof Error)
    expect(error.message).toContain('Windows probe closed without a result')
    expect(error.message).toContain('Compiling Win32 bindings')
    expect(error.message).not.toContain('private')
    expect(error.message.length).toBeLessThan(1100)
    expect(child.kill).toHaveBeenCalledOnce()
  } finally { probe.close() }
})
