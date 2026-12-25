export type ComputerSidecarMethod =
  | 'capabilities'
  | 'listApps'
  | 'launchApp'
  | 'listWindows'
  | 'getAppState'
  | 'click'
  | 'performSecondaryAction'
  | 'scroll'
  | 'drag'
  | 'typeText'
  | 'pressKey'
  | 'hotkey'
  | 'pasteText'
  | 'setValue'

export type ComputerSidecarRequest = {
  id: number
  method: ComputerSidecarMethod
  params: unknown
}

export type ComputerSidecarResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: { code: string; message: string } }

export function computerSidecarMissingMessage(entryPath: string): string {
  return `Computer use isn't available on this host: its Orca install has no computer-use sidecar (${entryPath}). On an Orca server installed before computer use shipped with it, update or reprovision the server.`
}

export function scheduleDrainShutdown(
  queueTail: Promise<void> | null,
  shutdown: () => void,
  timeoutMs: number
): void {
  if (!queueTail) {
    shutdown()
    return
  }
  const timer = setTimeout(shutdown, timeoutMs)
  timer.unref()
  void queueTail.then(() => {
    clearTimeout(timer)
    shutdown()
  })
}
