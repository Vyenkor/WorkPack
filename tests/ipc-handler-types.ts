import type { IpcMain, IpcMainInvokeEvent } from 'electron'

// Electron exposes no public getter for handlers. Only test processes inspect
// this map, to delay or fail one request before delegating to the real handler.
export type InvokeHandler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown
export type TestIpcMain = IpcMain & { readonly _invokeHandlers: ReadonlyMap<string, InvokeHandler> }
