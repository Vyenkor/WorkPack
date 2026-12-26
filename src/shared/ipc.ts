import type { OutputUploadConfirmation, WorkPackAPI } from './model'

// Listener registrations are local to the preload. Only async API methods use invoke.
type Requests = {
  [K in keyof WorkPackAPI as ReturnType<WorkPackAPI[K]> extends Promise<unknown> ? K : never]: WorkPackAPI[K]
}

// File objects stay in the renderer. The preload sends paths for dropped files.
type Channels = Omit<Requests, 'importAttachments' | 'importOutput'> & {
  importAttachments(id: string): ReturnType<WorkPackAPI['importAttachments']>
  importDroppedAttachments(input: { id: string; paths: string[] }): ReturnType<WorkPackAPI['importAttachments']>
  importOutput(input: {
    itemId: string
    outputId: string | null
    source?: string
    confirmation?: OutputUploadConfirmation
  }): ReturnType<WorkPackAPI['importOutput']>
}

export type IpcChannel = keyof Channels
export type IpcArgs<C extends IpcChannel> = Parameters<Channels[C]>
export type IpcValue<C extends IpcChannel> = Awaited<ReturnType<Channels[C]>>
export type IpcReply<C extends IpcChannel> = { ok: true; value: IpcValue<C> } | { ok: false; error: string }
