import { describe, expect, it, vi } from 'vitest'
import { EditorDetector, editorLaunchArgs, normalizeExecutableValue, parseRegQueryValue } from '../src/main/editor-detector'

describe('EditorDetector', () => {
  it('does not enumerate Office installations to open the system or a custom editor', async () => {
    const custom = 'D:\\Tools\\自定义.exe'
    const preference = { preferredEditorId: 'custom', customEditorPath: custom }
    const queryRegistry = vi.fn(async () => null)
    const listDir = vi.fn(() => [])
    const detector = new EditorDetector({
      platform: 'win32', env: { ProgramFiles: 'C:\\Program Files' },
      queryRegistry, listDir, existsFile: file => file === custom
    })
    expect((await detector.resolve(undefined)).id).toBe('system')
    expect((await detector.resolve('system', preference)).id).toBe('system')
    expect((await detector.resolve(undefined, preference)).executablePath).toBe(custom)
    expect(await detector.resolveExecutablePath('custom', preference)).toBe(custom)
    await expect(detector.resolve('unknown')).rejects.toThrow('编辑器不可用')
    expect(queryRegistry).not.toHaveBeenCalled()
    expect(listDir).not.toHaveBeenCalled()
    expect((await detector.detect(preference)).map(item => item.id)).toEqual([
      'system', 'word', 'wps', 'onlyoffice', 'libreoffice', 'custom'
    ])
    expect(queryRegistry).toHaveBeenCalled()
  })

  it('looks up only the selected candidate and still checks availability at launch', async () => {
    const word = 'C:\\Office\\WINWORD.EXE', draft = 'D:\\稿件.docx'
    let installed = true
    const queryRegistry = vi.fn(async (key: string) => key.endsWith('WINWORD.EXE') ? word : null)
    const spawnEditor = vi.fn(async () => {})
    const detector = new EditorDetector({
      platform: 'win32', env: {}, spawnEditor, queryRegistry,
      existsFile: file => file === draft || (installed && file === word)
    })
    const selected = await detector.resolve('word')
    expect(selected.executablePath).toBe(word)
    expect(queryRegistry).toHaveBeenCalledTimes(1)
    installed = false
    await expect(detector.launch(selected, draft)).rejects.toThrow('找不到编辑器程序')
    expect(spawnEditor).not.toHaveBeenCalled()
    await expect(detector.resolve('word')).rejects.toThrow('Microsoft Word 不可用')
    expect(queryRegistry.mock.calls.every(([key]) => key.endsWith('WINWORD.EXE'))).toBe(true)
  })

  it('parses quoted and unquoted Windows reg query output', () => {
    expect(parseRegQueryValue(`
HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\WINWORD.EXE
    (Default)    REG_SZ    "C:\\Program Files\\Microsoft Office\\root\\Office16\\WINWORD.EXE" "%1"
`)).toBe('C:\\Program Files\\Microsoft Office\\root\\Office16\\WINWORD.EXE')

    expect(parseRegQueryValue(`
HKEY_CURRENT_USER\\Software\\Kingsoft\\Office\\6.0\\Common
    InstallRoot    REG_EXPAND_SZ    C:\\Users\\demo\\AppData\\Local\\Kingsoft\\WPS Office\\12.1.0
`)).toBe('C:\\Users\\demo\\AppData\\Local\\Kingsoft\\WPS Office\\12.1.0')

    expect(normalizeExecutableValue('  "C:\\Apps\\ONLYOFFICE\\DesktopEditors.exe" --new-window ')).toBe('C:\\Apps\\ONLYOFFICE\\DesktopEditors.exe')
  })

  it('detects Word, WPS, ONLYOFFICE, and LibreOffice from Windows registry and fallback paths', async () => {
    const existingFiles = new Set([
      'C:\\Program Files\\Microsoft Office\\root\\Office16\\WINWORD.EXE',
      'C:\\Users\\alice\\AppData\\Local\\Kingsoft\\WPS Office\\12.1.0\\office6\\wps.exe',
      'C:\\Program Files\\ONLYOFFICE\\DesktopEditors\\DesktopEditors.exe'
    ])
    const detector = new EditorDetector({
      platform: 'win32',
      env: {
        ProgramFiles: 'C:\\Program Files',
        'ProgramFiles(x86)': 'C:\\Program Files (x86)',
        LOCALAPPDATA: 'C:\\Users\\alice\\AppData\\Local'
      },
      existsFile: value => existingFiles.has(value),
      listDir: dir => dir.endsWith('WPS Office') ? ['11.8.2', '12.1.0'] : [],
      queryRegistry: async (key, valueName) => {
        if (key.endsWith('App Paths\\WINWORD.EXE')) return 'C:\\Program Files\\Microsoft Office\\root\\Office16\\WINWORD.EXE'
        if (key.includes('Kingsoft') && valueName === 'InstallRoot') return 'C:\\Users\\alice\\AppData\\Local\\Kingsoft\\WPS Office\\12.1.0'
        return null
      }
    })

    const editors = await detector.detect({ preferredEditorId: 'word', customEditorPath: 'C:\\Missing\\custom.exe' })
    expect(editors.map(item => [item.id, item.available, item.source])).toEqual([
      ['system', true, 'system'],
      ['word', true, 'registry'],
      ['wps', true, 'registry'],
      ['onlyoffice', true, 'path'],
      ['libreoffice', false, 'path'],
      ['custom', false, 'custom']
    ])
    expect(editors.find(item => item.id === 'wps')?.executablePath).toBe('C:\\Users\\alice\\AppData\\Local\\Kingsoft\\WPS Office\\12.1.0\\office6\\wps.exe')
  })

  it.each([
    ['D:\\办公.exe 安装目录\\Writer.exe', 'D:\\办公.exe'],
    ['D:\\%Edition%\\Writer.exe', 'D:\\Beta\\Writer.exe']
  ])('opens only the exact custom editor selected in the file picker: %s', async (selected, other) => {
    const draft = 'D:\\交付稿.docx'
    const existing = new Set([selected, other, draft])
    const existsFile = vi.fn((file: string) => existing.has(file))
    const spawnEditor = vi.fn(async () => {})
    const detector = new EditorDetector({
      platform: 'win32', env: { Edition: 'Beta' }, existsFile, spawnEditor, queryRegistry: async () => null
    })
    const preference = { preferredEditorId: 'custom', customEditorPath: selected }
    const editor = await detector.resolve('custom', preference)
    await expect(detector.resolveExecutablePath('custom', preference)).resolves.toBe(selected)
    await detector.launch(editor, draft)
    expect(spawnEditor).toHaveBeenCalledWith(selected, [draft])
    existing.delete(selected)
    await expect(detector.launch(editor, draft)).rejects.toThrow('找不到编辑器程序')
    await expect(detector.resolve('custom', preference)).rejects.toThrow('不可用')
    expect((await detector.resolve(undefined, preference)).kind).toBe('system')
    expect(spawnEditor).toHaveBeenCalledTimes(1)
    expect(existsFile).not.toHaveBeenCalledWith(other)
  })

  it('still interprets registry command lines and expandable install roots during detection', async () => {
    const word = 'C:\\Program Files\\Office\\WINWORD.EXE'
    const wps = 'C:\\Program Files\\WPS\\office6\\wps.exe'
    const detector = new EditorDetector({
      platform: 'win32', env: { Apps: 'C:\\Program Files' },
      existsFile: file => file === word || file === wps,
      queryRegistry: async (key, value) => key.endsWith('WINWORD.EXE')
        ? parseRegQueryValue('    (Default)    REG_EXPAND_SZ    "%APPS%\\Office\\WINWORD.EXE" "%1"')
        : value === 'InstallRoot' ? '%Apps%\\WPS' : null
    })
    expect((await detector.resolve('word')).executablePath).toBe(word)
    expect((await detector.resolve('wps')).executablePath).toBe(wps)
  })

  it('builds editor-specific launch args and launches safely without shell', async () => {
    expect(editorLaunchArgs({ kind: 'wps', executablePath: 'C:\\WPS\\ksolaunch.exe' }, 'D:\\proj\\a.docx')).toEqual(['/wps', 'D:\\proj\\a.docx'])
    expect(editorLaunchArgs({ kind: 'wps', executablePath: 'C:\\WPS\\wps.exe' }, 'D:\\proj\\a.docx')).toEqual(['D:\\proj\\a.docx'])
    expect(editorLaunchArgs({ kind: 'libreoffice', executablePath: 'C:\\LO\\soffice.exe' }, 'D:\\proj\\a.docx')).toEqual(['--writer', 'D:\\proj\\a.docx'])

    const openWithSystem = vi.fn(async () => {})
    const spawnEditor = vi.fn(async () => {})
    const detector = new EditorDetector({
      platform: 'win32',
      env: { ProgramFiles: 'C:\\Program Files' },
      existsFile: value => value === 'C:\\Program Files\\ONLYOFFICE\\DesktopEditors\\DesktopEditors.exe' || value === 'D:\\proj\\draft.docx',
      queryRegistry: async () => null,
      openWithSystem,
      spawnEditor
    })

    const resolvedSystem = await detector.resolve('system')
    await detector.launch(resolvedSystem, 'D:\\proj\\draft.docx')
    expect(openWithSystem).toHaveBeenCalledWith('D:\\proj\\draft.docx')

    const onlyoffice = await detector.resolve('onlyoffice', { preferredEditorId: 'system', customEditorPath: '' })
    await detector.launch(onlyoffice, 'D:\\proj\\draft.docx')
    expect(spawnEditor).toHaveBeenCalledWith('C:\\Program Files\\ONLYOFFICE\\DesktopEditors\\DesktopEditors.exe', ['D:\\proj\\draft.docx'])
  })

  it('falls back to system default when preferred editor is unavailable, but rejects explicitly chosen unavailable editor', async () => {
    const detector = new EditorDetector({
      platform: 'win32',
      env: {},
      existsFile: value => value === 'C:\\Scripts\\mock.cmd',
      queryRegistry: async () => null
    })
    const editors = await detector.detect({ preferredEditorId: 'custom', customEditorPath: 'C:\\Scripts\\mock.cmd' })
    expect(editors.find(item => item.id === 'custom')?.available).toBe(false)
    const fallback = await detector.resolve(undefined, { preferredEditorId: 'wps', customEditorPath: '' })
    expect(fallback.id).toBe('system')
    await expect(detector.resolve('wps', { preferredEditorId: 'system', customEditorPath: '' })).rejects.toThrow(/WPS Office 文字 不可用/)
  })

  it('resolves valid editor executable paths for opening containing folder and rejects system or unavailable editors', async () => {
    const onlyofficeExe = 'C:\\Program Files\\ONLYOFFICE\\DesktopEditors\\DesktopEditors.exe'
    const customExe = 'D:\\Tools\\MyEditor.exe'
    const detector = new EditorDetector({
      platform: 'win32',
      env: { ProgramFiles: 'C:\\Program Files' },
      existsFile: value => value === onlyofficeExe || value === customExe,
      queryRegistry: async () => null
    })

    await expect(detector.resolveExecutablePath('onlyoffice')).resolves.toBe(onlyofficeExe)
    await expect(detector.resolveExecutablePath('custom', { preferredEditorId: 'custom', customEditorPath: customExe })).resolves.toBe(customExe)
    await expect(detector.resolveExecutablePath('system')).rejects.toThrow(/系统默认程序没有固定安装目录/)
    await expect(detector.resolveExecutablePath('wps')).rejects.toThrow(/找不到 WPS Office 文字 的程序位置/)
  })
})
