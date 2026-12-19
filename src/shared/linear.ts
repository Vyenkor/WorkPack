export interface LinearIdentity {
  workspaceId: string
  workspace: string
  accountId: string
  account: string
}

export type LinearStatus =
  | { state: 'idle'; canRemember: boolean }
  | { state: 'unreadable' }
  | { state: 'connected'; identity: LinearIdentity; remembered: boolean }
