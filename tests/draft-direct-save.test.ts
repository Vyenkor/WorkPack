import { expect, it } from 'vitest'
import { canSaveDraftDirectly } from '../src/renderer/src/draft-inbox'
import type { EditSession } from '../src/shared/model'

const draft: EditSession = {
  id: 's', projectId: 'p', eventId: 'e', itemId: 'i', sourceKind: 'template', sourceId: 't', outputId: null,
  fileName: '稿件.docx', draftPath: '', draftFullPath: '', editorId: '', initialSha256: '', currentSha256: '',
  modified: true, locked: false, fileExists: true, extraFiles: [], createdAt: '', updatedAt: ''
}

it('offers direct save only for a single modified and available draft', () => {
  expect(canSaveDraftDirectly(draft, [draft])).toBe(true)
  for (const change of [{ modified: false }, { locked: true }, { fileExists: false }, { fileName: '稿件.exe' }, { extraFiles: ['另存.docx'] }]) {
    expect(canSaveDraftDirectly({ ...draft, ...change }, [draft])).toBe(false)
  }
  expect(canSaveDraftDirectly(draft, [draft, { ...draft, id: 's2' }])).toBe(false)
  expect(canSaveDraftDirectly(draft, [draft, { ...draft, id: 's2', projectId: 'other' }])).toBe(true)
  const output = { ...draft, outputId: 'o' }
  expect(canSaveDraftDirectly(output, [output, { ...output, id: 's2', itemId: 'other' }])).toBe(false)
})
