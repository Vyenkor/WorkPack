// Every editor shares one native prompt, even when a shortcut and a click arrive together.
let pending = false

export async function confirmUnsaved(details: string[], onError: (message: string) => void) {
  if (pending) return false
  if (!details.length) return true
  pending = true
  try {
    return await window.workpack.confirmUnsavedChanges({ details })
  } catch {
    onError('无法打开确认窗口，修改已保留。')
    return false
  } finally {
    pending = false
  }
}
