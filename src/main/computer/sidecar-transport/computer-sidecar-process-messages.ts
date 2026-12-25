import { terminateTrackedChildPids } from '../child-process-shutdown'
import { RuntimeClientError } from '../runtime-client-error'
import {
  isComputerSidecarChildProcessMessage,
  isComputerSidecarDiagnostic,
  logComputerDiagnostic
} from './computer-sidecar-diagnostics'
import { isUnauthorizedPeerError } from './computer-sidecar-health'
import { isComputerSidecarResponse } from './computer-sidecar-process-types'

export type SidecarPendingRequest = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

/**
 * Tracks provider child PIDs reported by the sidecar so parent-side exit/reset cleanup can
 * terminate descendants. Spawn/exit messages keep the set current; cleanup runs immediately on
 * sidecar exit or shutdown. A PID reuse race is limited to the window between an unreported
 * sidecar crash and this cleanup, so Windows taskkill /T /F on a live sidecar remains the
 * primary tree-termination path and this is the orphan fallback.
 */
export class SidecarDescendantTracker {
  private readonly pids = new Set<number>()

  handleMessage(message: unknown): boolean {
    if (!isComputerSidecarChildProcessMessage(message)) {
      return false
    }
    if (message.action === 'spawned') {
      this.pids.add(message.pid)
    } else {
      this.pids.delete(message.pid)
    }
    return true
  }

  async cleanup(): Promise<void> {
    const pids = [...this.pids]
    this.pids.clear()
    if (pids.length > 0) {
      await terminateTrackedChildPids(pids)
    }
  }
}

export function rejectAllSidecarPending(
  pending: Map<number, SidecarPendingRequest>,
  error: Error
): void {
  for (const [id, request] of pending) {
    clearTimeout(request.timer)
    request.reject(error)
    pending.delete(id)
  }
}

export function handleComputerSidecarMessage(
  message: unknown,
  deps: {
    pending: Map<number, SidecarPendingRequest>
    descendants: SidecarDescendantTracker
    onSuccess: () => void
    onAnswered: () => void
  }
): void {
  if (deps.descendants.handleMessage(message)) {
    return
  }
  if (isComputerSidecarDiagnostic(message)) {
    logComputerDiagnostic(message.message)
    return
  }
  if (!isComputerSidecarResponse(message)) {
    return
  }
  const pending = deps.pending.get(message.id)
  if (!pending) {
    return
  }
  clearTimeout(pending.timer)
  deps.pending.delete(message.id)
  if (message.ok) {
    pending.resolve(message.result)
    deps.onSuccess()
    return
  }
  const error = new RuntimeClientError(message.error.code, message.error.message)
  // A sidecar that cannot reach its provider has not started usefully.
  if (error.code !== 'unsupported_capability' && !isUnauthorizedPeerError(error)) {
    deps.onAnswered()
  }
  pending.reject(error)
}
