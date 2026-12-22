export interface UpdatePreferences {
  checkOnStartup: boolean
  autoDownload: boolean
  installOnQuit: boolean
  allowPrerelease: boolean
}

export const defaultUpdatePreferences: UpdatePreferences = {
  checkOnStartup: true, autoDownload: true, installOnQuit: false, allowPrerelease: false
}

export interface UpdateState {
  version: string
  phase: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'installing' | 'error' | 'disabled'
  preferences: UpdatePreferences
  nextVersion?: string
  progress?: number
  notes?: string
  message?: string
}
