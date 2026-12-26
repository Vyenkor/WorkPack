import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { setImmediate } from 'node:timers/promises'

// Compile the Win32 bindings once per test. Read each geometry from the current
// window, including its origin, after the corresponding layout has settled.
const script = `
$ErrorActionPreference = 'Stop'
[Console]::Error.WriteLine('Compiling Win32 bindings')
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class WindowProbe {
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hwnd, ref Point point);
  [DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam, uint flags, uint ms, out IntPtr result);
  [DllImport("user32.dll")] public static extern int GetWindowRgnBox(IntPtr hwnd, out RECT r);
}
"@
[WindowProbe]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null
while ($true) {
  [Console]::Error.WriteLine('Waiting for window request')
  $line = [Console]::ReadLine()
  if ($null -eq $line) { break }
  [Console]::Error.WriteLine('Processing window request')
  $request = $line | ConvertFrom-Json
  $hwnd = [IntPtr]$request.hwnd
  if ($null -eq $request.points) {
    $box = New-Object WindowProbe+RECT
    [Console]::WriteLine([WindowProbe]::GetWindowRgnBox($hwnd, [ref]$box))
    continue
  }
  $origin = New-Object WindowProbe+Point
  if (-not [WindowProbe]::ClientToScreen($hwnd, [ref]$origin)) { throw 'ClientToScreen failed' }
  $results = [ordered]@{}
  foreach ($point in $request.points.PSObject.Properties) {
    $x = $origin.X + $point.Value.x
    $y = $origin.Y + $point.Value.y
    $position = ($x -band 65535) -bor (($y -band 65535) -shl 16)
    $hit = [IntPtr]::Zero
    if ([WindowProbe]::SendMessageTimeout($hwnd, 0x84, [IntPtr]::Zero, [IntPtr]$position, 2, 2000, [ref]$hit) -eq [IntPtr]::Zero) {
      throw ('WM_NCHITTEST failed for ' + $point.Name)
    }
    $results[$point.Name] = $hit.ToInt32()
  }
  [Console]::WriteLine(($results | ConvertTo-Json -Compress))
}
`

type Points = Record<string, { x: number; y: number }>

export function startWindowProbe() {
  const child = spawn('powershell', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true
  })
  const reader = createInterface({ input: child.stdout })
  const lines = reader[Symbol.asyncIterator]()
  let diagnostic = ''
  let stopped: string | undefined

  // A descendant may still own a copy of the output pipe. Neither killing the
  // probe nor observing its exit guarantees EOF, so release pending reads here.
  function stop(reason: string) {
    if (stopped) return
    stopped = reason
    reader.close()
    child.stdin.destroy()
    child.stdout.destroy()
    child.stderr.destroy()
    if (child.exitCode === null && child.signalCode === null) child.kill()
  }

  child.stderr.on('data', data => { diagnostic += data.toString().slice(0, 1024 - diagnostic.length) })
  child.on('error', error => stop(error.message))
  child.stdin.on('error', error => stop(error.message))
  child.stderr.on('error', error => stop(error.message))
  reader.on('error', error => stop(error.message))
  child.once('exit', (code, signal) => stop(`Windows probe exited with ${signal ?? `code ${code}`}`))

  async function read(hwnd: number, points?: Points) {
    const label = points ? 'WM_NCHITTEST' : 'GetWindowRgnBox'
    function failure() {
      // Compiler errors can contain the runner's temporary directory.
      const details = diagnostic.trim().replace(/(?:[a-z]:[\\/]|\\\\|\/)[^\r\n]*/gi, '[path omitted]')
      return new Error(`${label}: ${stopped}` + (details ? '\n' + details : ''))
    }
    if (stopped) throw failure()
    const timeout = setTimeout(() => stop(`Timed out waiting for ${label} after 30s`), 30_000)
    try {
      child.stdin.write(JSON.stringify({ hwnd, points }) + '\n')
      const line = await lines.next().catch((error: Error) => {
        stop(error.message)
        throw failure()
      })
      if (line.done && !stopped) {
        // stdout may end just before Node delivers the exit code and stderr.
        await setImmediate()
        stop('Windows probe closed without a result')
      }
      if (line.done || stopped) throw failure()
      return JSON.parse(line.value) as unknown
    } finally {
      clearTimeout(timeout)
    }
  }

  return {
    hitTest: (hwnd: number, points: Points) => read(hwnd, points),
    region: (hwnd: number) => read(hwnd),
    close: () => stop('Windows probe closed')
  }
}
