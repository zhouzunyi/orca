/** Forward warnings over IPC because the sidecar's piped stdout/stderr are unread. */
export type ComputerSidecarDiagnostic = {
  kind: 'computer-sidecar-diagnostic'
  message: string
}

export type ComputerSidecarChildProcessMessage = {
  kind: 'computer-sidecar-child-process'
  action: 'spawned' | 'exited'
  pid: number
}

const DIAGNOSTIC_KIND = 'computer-sidecar-diagnostic'
const CHILD_PROCESS_KIND = 'computer-sidecar-child-process'

export function isComputerSidecarDiagnostic(
  message: unknown
): message is ComputerSidecarDiagnostic {
  if (!message || typeof message !== 'object') {
    return false
  }
  const record = message as Record<string, unknown>
  return record.kind === DIAGNOSTIC_KIND && typeof record.message === 'string'
}

export function isComputerSidecarChildProcessMessage(
  message: unknown
): message is ComputerSidecarChildProcessMessage {
  if (!message || typeof message !== 'object') {
    return false
  }
  const record = message as Record<string, unknown>
  return (
    record.kind === CHILD_PROCESS_KIND &&
    (record.action === 'spawned' || record.action === 'exited') &&
    typeof record.pid === 'number' &&
    Number.isInteger(record.pid) &&
    record.pid > 0
  )
}

export function reportComputerSidecarChildProcess(
  action: ComputerSidecarChildProcessMessage['action'],
  pid: number | undefined
): void {
  if (!pid || !process.send) {
    return
  }
  try {
    process.send({
      kind: CHILD_PROCESS_KIND,
      action,
      pid
    } satisfies ComputerSidecarChildProcessMessage)
  } catch {
    // The parent is already gone; its cleanup no longer needs updates.
  }
}

export function reportComputerDiagnostic(message: string): void {
  if (process.send) {
    process.send({ kind: DIAGNOSTIC_KIND, message } satisfies ComputerSidecarDiagnostic)
    return
  }
  logComputerDiagnostic(message)
}

export function logComputerDiagnostic(message: string): void {
  console.warn(`[computer-use] ${message}`)
}
