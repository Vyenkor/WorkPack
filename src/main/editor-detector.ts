import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import type { DetectedEditor, EditorKind, EditorPreference } from '../shared/model'

const execFileAsync = promisify(execFile)

export interface EditorDetectorDeps {
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  existsFile?: (filePath: string) => boolean
  listDir?: (dirPath: string) => string[]
  queryRegistry?: (key: string, valueName?: string) => Promise<string | null>
  openWithSystem?: (filePath: string) => Promise<void>
  spawnEditor?: (executablePath: string, args: string[]) => Promise<void>
}

interface EditorCandidate {
  id: Exclude<EditorKind, 'system' | 'custom'>
  name: string
  registryAppPaths: string[]
  registryInstallRoots?: Array<{ key: string; valueName: string; relativeBinary: string }>
  windowsPaths: (env: NodeJS.ProcessEnv, listDir: (dir: string) => string[]) => string[]
  unixPaths: string[]
}

const REG_TIMEOUT_MS = 3000

function defaultExistsFile(filePath: string) {
  try { return fs.statSync(filePath).isFile() } catch { return false }
}

function defaultListDir(dirPath: string) {
  try { return fs.readdirSync(dirPath) } catch { return [] }
}

/** Parses a `reg query` output line like `    (Default)    REG_SZ    "C:\...\WINWORD.EXE"`. */
export function parseRegQueryValue(output: string): string | null {
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim()
    const match = line.match(/REG_(?:SZ|EXPAND_SZ)\s+(.+)$/i)
    if (!match) continue
    const value = match[1].trim()
    if (!value) continue
    return normalizeExecutableValue(value)
  }
  return null
}

export function normalizeExecutableValue(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.startsWith('"')) {
    const endQuote = trimmed.indexOf('"', 1)
    if (endQuote > 1) return trimmed.slice(1, endQuote).trim()
  }
  const exeMatch = trimmed.match(/^(.+?\.exe)(?:\s|$)/i)
  if (exeMatch) return exeMatch[1].trim()
  return trimmed.replace(/^"+|"+$/g, '').trim()
}

function expandWindowsEnvVars(value: string, env: NodeJS.ProcessEnv): string {
  return value.replace(/%([^%]+)%/g, (_match, name: string) => {
    const key = Object.keys(env).find(item => item.toLowerCase() === name.toLowerCase())
    return key ? env[key] ?? '' : ''
  })
}

async function defaultQueryRegistry(key: string, valueName?: string): Promise<string | null> {
  const args = valueName ? ['query', key, '/v', valueName] : ['query', key, '/ve']
  try {
    const { stdout } = await execFileAsync('reg', args, { windowsHide: true, timeout: REG_TIMEOUT_MS })
    return parseRegQueryValue(stdout)
  } catch {
    return null
  }
}

async function defaultSpawnEditor(executablePath: string, args: string[]): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(executablePath, args, {
      detached: true,
      stdio: 'ignore',
      shell: false,
      windowsHide: false
    })
    let settled = false
    child.once('error', (error: NodeJS.ErrnoException) => {
      if (settled) return
      settled = true
      reject(new Error(error.code === 'ENOENT' ? `找不到编辑器程序 ${executablePath}。请在设置中重新选择。` : `无法启动编辑器（${error.message}）。`))
    })
    child.once('spawn', () => {
      if (settled) return
      settled = true
      child.unref()
      resolve()
    })
  })
}

function windowsProgramRoots(env: NodeJS.ProcessEnv): string[] {
  return [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter((value): value is string => Boolean(value?.trim()))
}

function wpsVersionedBinaries(env: NodeJS.ProcessEnv, listDir: (dir: string) => string[]): string[] {
  const candidates: string[] = []
  const localAppData = env.LOCALAPPDATA
  if (localAppData) {
    const wpsRoot = path.win32.join(localAppData, 'Kingsoft', 'WPS Office')
    candidates.push(path.win32.join(wpsRoot, 'ksolaunch.exe'))
    for (const entry of listDir(wpsRoot).sort().reverse()) {
      if (/^\d/.test(entry)) candidates.push(path.win32.join(wpsRoot, entry, 'office6', 'wps.exe'))
    }
  }
  for (const root of [env.ProgramFiles, env['ProgramFiles(x86)']].filter((v): v is string => Boolean(v?.trim()))) {
    const wpsRoot = path.win32.join(root, 'Kingsoft', 'WPS Office')
    candidates.push(path.win32.join(wpsRoot, 'ksolaunch.exe'))
    for (const entry of listDir(wpsRoot).sort().reverse()) {
      if (/^\d/.test(entry)) candidates.push(path.win32.join(wpsRoot, entry, 'office6', 'wps.exe'))
    }
  }
  return candidates
}

const EDITOR_CANDIDATES: EditorCandidate[] = [
  {
    id: 'word',
    name: 'Microsoft Word',
    registryAppPaths: [
      'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\WINWORD.EXE',
      'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\WINWORD.EXE',
      'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\App Paths\\WINWORD.EXE'
    ],
    windowsPaths: env => [env.ProgramFiles, env['ProgramFiles(x86)']]
      .filter((v): v is string => Boolean(v?.trim()))
      .flatMap(root => [
        path.win32.join(root, 'Microsoft Office', 'root', 'Office16', 'WINWORD.EXE'),
        path.win32.join(root, 'Microsoft Office', 'Office16', 'WINWORD.EXE'),
        path.win32.join(root, 'Microsoft Office', 'Office15', 'WINWORD.EXE')
      ]),
    unixPaths: ['/Applications/Microsoft Word.app/Contents/MacOS/Microsoft Word']
  },
  {
    id: 'wps',
    name: 'WPS Office 文字',
    registryAppPaths: [
      'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\wps.exe',
      'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\wps.exe',
      'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\App Paths\\wps.exe'
    ],
    registryInstallRoots: [
      { key: 'HKCU\\Software\\Kingsoft\\Office\\6.0\\Common', valueName: 'InstallRoot', relativeBinary: path.win32.join('office6', 'wps.exe') },
      { key: 'HKLM\\SOFTWARE\\Kingsoft\\Office\\6.0\\Common', valueName: 'InstallRoot', relativeBinary: path.win32.join('office6', 'wps.exe') },
      { key: 'HKLM\\SOFTWARE\\WOW6432Node\\Kingsoft\\Office\\6.0\\Common', valueName: 'InstallRoot', relativeBinary: path.win32.join('office6', 'wps.exe') }
    ],
    windowsPaths: (env, listDir) => wpsVersionedBinaries(env, listDir),
    unixPaths: ['/usr/bin/wps', '/Applications/wpsoffice.app/Contents/MacOS/wpsoffice']
  },
  {
    id: 'onlyoffice',
    name: 'ONLYOFFICE Desktop',
    registryAppPaths: [
      'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\DesktopEditors.exe',
      'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\DesktopEditors.exe',
      'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\App Paths\\DesktopEditors.exe'
    ],
    registryInstallRoots: [
      { key: 'HKLM\\SOFTWARE\\ONLYOFFICE\\DesktopEditors', valueName: 'InstallPath', relativeBinary: 'DesktopEditors.exe' }
    ],
    windowsPaths: env => windowsProgramRoots(env).map(root => path.win32.join(root, 'ONLYOFFICE', 'DesktopEditors', 'DesktopEditors.exe')),
    unixPaths: ['/usr/bin/onlyoffice-desktopeditors', '/Applications/ONLYOFFICE.app/Contents/MacOS/ONLYOFFICE']
  },
  {
    id: 'libreoffice',
    name: 'LibreOffice Writer',
    registryAppPaths: [
      'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\soffice.exe',
      'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\soffice.exe'
    ],
    windowsPaths: env => [env.ProgramFiles, env['ProgramFiles(x86)']]
      .filter((v): v is string => Boolean(v?.trim()))
      .map(root => path.win32.join(root, 'LibreOffice', 'program', 'soffice.exe')),
    unixPaths: ['/usr/bin/libreoffice', '/usr/bin/soffice', '/Applications/LibreOffice.app/Contents/MacOS/soffice']
  }
]

export function editorLaunchArgs(editor: Pick<DetectedEditor, 'kind' | 'executablePath'>, filePath: string): string[] {
  const binary = editor.executablePath ? path.win32.basename(editor.executablePath).toLowerCase() : ''
  if (editor.kind === 'wps' && binary === 'ksolaunch.exe') return ['/wps', filePath]
  if (editor.kind === 'libreoffice' && (binary === 'soffice.exe' || binary === 'soffice' || binary === 'libreoffice')) return ['--writer', filePath]
  return [filePath]
}

function systemEditor(): DetectedEditor {
  return { id: 'system', kind: 'system', name: '系统默认程序', executablePath: null, available: true, source: 'system' }
}

export class EditorDetector {
  private readonly platform: NodeJS.Platform
  private readonly env: NodeJS.ProcessEnv
  private readonly existsFile: (filePath: string) => boolean
  private readonly listDir: (dirPath: string) => string[]
  private readonly queryRegistry: (key: string, valueName?: string) => Promise<string | null>
  private readonly openWithSystem: (filePath: string) => Promise<void>
  private readonly spawnEditor: (executablePath: string, args: string[]) => Promise<void>

  constructor(deps: EditorDetectorDeps = {}) {
    this.platform = deps.platform ?? process.platform
    this.env = deps.env ?? process.env
    this.existsFile = deps.existsFile ?? defaultExistsFile
    this.listDir = deps.listDir ?? defaultListDir
    this.queryRegistry = deps.queryRegistry ?? defaultQueryRegistry
    this.openWithSystem = deps.openWithSystem ?? (async () => { throw new Error('请在系统中为此文件类型设置默认程序。') })
    this.spawnEditor = deps.spawnEditor ?? defaultSpawnEditor
  }

  private isAbsoluteForPlatform(value: string) {
    return this.platform === 'win32' ? path.win32.isAbsolute(value) : path.posix.isAbsolute(value)
  }

  // File picker results and resolved paths are literal, including %...% and
  // directory names containing ".exe ". Only the registry supplies commands.
  private validExecutable(candidate: string): string | null {
    if (!candidate || candidate.includes('\0') || !this.isAbsoluteForPlatform(candidate)) return null
    if (this.platform === 'win32' && !/\.exe$/i.test(candidate)) return null
    return this.existsFile(candidate) ? candidate : null
  }

  private async detectCandidate(candidate: EditorCandidate): Promise<DetectedEditor> {
    if (this.platform === 'win32') {
      for (const key of candidate.registryAppPaths) {
        const value = await this.queryRegistry(key)
        if (!value) continue
        const found = this.validExecutable(expandWindowsEnvVars(value, this.env))
        if (found) return { id: candidate.id, kind: candidate.id, name: candidate.name, executablePath: found, available: true, source: 'registry' }
      }
      for (const rootEntry of candidate.registryInstallRoots ?? []) {
        const root = await this.queryRegistry(rootEntry.key, rootEntry.valueName)
        if (!root) continue
        const found = this.validExecutable(path.win32.join(expandWindowsEnvVars(root, this.env), rootEntry.relativeBinary))
        if (found) return { id: candidate.id, kind: candidate.id, name: candidate.name, executablePath: found, available: true, source: 'registry' }
      }
      const seen = new Set<string>()
      for (const filePath of candidate.windowsPaths(this.env, this.listDir)) {
        const key = filePath.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        const found = this.validExecutable(filePath)
        if (found) return { id: candidate.id, kind: candidate.id, name: candidate.name, executablePath: found, available: true, source: 'path' }
      }
    } else {
      for (const filePath of candidate.unixPaths) {
        const found = this.validExecutable(filePath)
        if (found) return { id: candidate.id, kind: candidate.id, name: candidate.name, executablePath: found, available: true, source: 'path' }
      }
    }
    return { id: candidate.id, kind: candidate.id, name: candidate.name, executablePath: null, available: false, source: 'path' }
  }

  private customEditor(preference?: EditorPreference): DetectedEditor | undefined {
    const customPath = preference?.customEditorPath?.trim()
    if (!customPath) return
    const valid = this.validExecutable(customPath)
    return {
      id: 'custom', kind: 'custom', source: 'custom',
      name: valid ? `自定义编辑器（${path.win32.basename(valid)}）` : '自定义编辑器',
      executablePath: valid ?? customPath, available: Boolean(valid)
    }
  }

  async detect(preference?: EditorPreference): Promise<DetectedEditor[]> {
    const detected = await Promise.all(EDITOR_CANDIDATES.map(candidate => this.detectCandidate(candidate)))
    const editors = [systemEditor(), ...detected]
    const custom = this.customEditor(preference)
    if (custom) editors.push(custom)
    return editors
  }

  private async findEditor(id: string, preference?: EditorPreference) {
    if (id === 'system') return systemEditor()
    if (id === 'custom') return this.customEditor(preference)
    const candidate = EDITOR_CANDIDATES.find(editor => editor.id === id)
    if (candidate) return this.detectCandidate(candidate)
  }

  async resolve(editorId: string | undefined, preference?: EditorPreference): Promise<DetectedEditor> {
    const explicit = editorId?.trim()
    const requested = explicit || preference?.preferredEditorId?.trim() || 'system'
    const exact = await this.findEditor(requested, preference)
    if (exact && exact.available) return exact
    if (explicit) {
      throw new Error(exact ? `${exact.name} 不可用。请检查编辑器路径，或选择系统默认程序。` : '编辑器不可用。请重新选择。')
    }
    return systemEditor()
  }

  async resolveExecutablePath(editorId: string, preference?: EditorPreference): Promise<string> {
    const requested = editorId.trim()
    if (!requested || requested === 'system') throw new Error('系统默认程序没有固定安装目录。')
    const exact = await this.findEditor(requested, preference)
    if (!exact || !exact.available || !exact.executablePath || !this.validExecutable(exact.executablePath)) {
      throw new Error(exact ? `找不到 ${exact.name} 的程序位置。` : '找不到该编辑器的程序位置。')
    }
    return exact.executablePath
  }

  async launch(editor: DetectedEditor, filePath: string): Promise<void> {
    if (!filePath || filePath.includes('\0') || !this.isAbsoluteForPlatform(filePath)) throw new Error('文件路径无效。')
    if (!this.existsFile(filePath)) throw new Error('找不到要编辑的文件。请刷新后重试。')
    if (editor.kind === 'system') {
      await this.openWithSystem(filePath)
      return
    }
    if (!editor.executablePath || !editor.available) throw new Error(`${editor.name} 不可用。请在设置中检查编辑器路径。`)
    if (!this.validExecutable(editor.executablePath)) throw new Error(`找不到编辑器程序 ${editor.executablePath}。请在设置中重新选择。`)
    await this.spawnEditor(editor.executablePath, editorLaunchArgs(editor, filePath))
  }
}
