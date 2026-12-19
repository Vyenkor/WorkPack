import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

// Compile the Win32 bindings once per test. Read each geometry from the current
// window, including its origin, after the corresponding layout has settled.
const script = `
$ErrorActionPreference = 'Stop'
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
while ($null -ne ($line = [Console]::ReadLine())) {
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
  child.stderr.on('data', data => { diagnostic += data.toString() })
  child.on('error', err => { diagnostic += err.message })
  child.stdin.on('error', err => { diagnostic += err.message })

  async function read(hwnd: number, points?: Points) {
    const label = points ? 'WM_NCHITTEST' : 'GetWindowRgnBox'
    const timeout = setTimeout(() => {
      diagnostic += `Timed out waiting for ${label} after 30s`
      child.kill()
    }, 30_000)
    try {
      child.stdin.write(JSON.stringify({ hwnd, points }) + '\n')
      const line = await lines.next()
      if (line.done) throw new Error(`${label}: ${diagnostic || 'Windows probe closed without a result'}`)
      return JSON.parse(line.value) as unknown
    } finally {
      clearTimeout(timeout)
    }
  }

  return {
    hitTest: (hwnd: number, points: Points) => read(hwnd, points),
    region: (hwnd: number) => read(hwnd),
    close() {
      reader.close()
      child.stdin.end()
      child.kill()
    }
  }
}
