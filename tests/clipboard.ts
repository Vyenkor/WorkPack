import type { ElectronApplication } from '@playwright/test'

/** Keep copies inside this Electron process on developer and self-hosted machines.
 * The dedicated hosted Windows runner still exercises the native clipboard. */
export async function isolateClipboard(app: ElectronApplication): Promise<void> {
  if (process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted') return
  await app.evaluate(({ clipboard }) => {
    let contents = ''
    Object.defineProperties(clipboard, {
      writeText: { configurable: true, value: (text: string) => { contents = text } },
      readText: { configurable: true, value: () => contents }
    })
  })
}
