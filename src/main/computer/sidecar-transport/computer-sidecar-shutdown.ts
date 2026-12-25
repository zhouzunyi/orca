import type { ChildProcess } from 'node:child_process'
import { childHasExited, forceKillChildTree, waitForChildExit } from '../child-process-shutdown'
import { COMPUTER_SIDECAR_SHUTDOWN_METHOD } from './computer-sidecar-process-types'

export const DEFAULT_SIDECAR_SHUTDOWN_GRACE_MS = 15_000

export function drainQueueThenShutdown(
  queueTail: Promise<void> | null,
  shutdown: () => Promise<void>,
  timeoutMs: number
): Promise<void> {
  const runShutdown = (): Promise<void> => shutdown().catch(() => {})
  if (!queueTail) {
    return runShutdown()
  }
  return new Promise<void>((resolve) => {
    let settled = false
    const finish = (): void => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      void runShutdown().then(resolve)
    }
    const timer = setTimeout(finish, timeoutMs)
    timer.unref()
    void queueTail.then(finish, finish)
  })
}

export function scheduleSidecarIdleShutdown(args: {
  timeoutMs: number
  isIdle: () => boolean
  onElapsed: () => void
}): ReturnType<typeof setTimeout> | null {
  if (!args.isIdle()) {
    return null
  }
  const timer = setTimeout(() => {
    if (args.isIdle()) {
      args.onElapsed()
    }
  }, args.timeoutMs)
  timer.unref()
  return timer
}

export async function shutdownSidecar(
  child: ChildProcess | null,
  nextId: number,
  graceMs: number,
  cleanup: () => Promise<void>
): Promise<void> {
  try {
    if (child) {
      await shutdownComputerSidecarChild(child, { nextId, graceMs })
    }
  } finally {
    await cleanup()
  }
}

export async function shutdownComputerSidecarChild(
  child: ChildProcess,
  options: { nextId: number; graceMs?: number }
): Promise<void> {
  if (childHasExited(child)) {
    return
  }
  const graceMs = options.graceMs ?? DEFAULT_SIDECAR_SHUTDOWN_GRACE_MS
  const exited = waitForChildExit(child, graceMs)
  if (typeof child.send !== 'function') {
    try {
      child.kill('SIGTERM')
    } catch {
      // The process is already gone.
    }
    await forceKillChildTree(child)
    return
  }
  try {
    child.send(
      { id: options.nextId, method: COMPUTER_SIDECAR_SHUTDOWN_METHOD, params: {} },
      () => {}
    )
  } catch {
    // A closed channel falls through to the timeout/tree cleanup below.
  }
  if (await exited) {
    return
  }
  await forceKillChildTree(child)
}
