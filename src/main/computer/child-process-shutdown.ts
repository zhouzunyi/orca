import type { ChildProcess } from 'node:child_process'
import { runProcess } from '@orca/process-host'
import { forceTerminateProcessTree } from '@orca/process-host/process-tree-termination'
import { windowsSystem32Binary } from '@orca/process-host/windows-system-binary'

export const DEFAULT_CHILD_CLOSE_GRACE_MS = 1_500

export function childHasExited(child: Pick<ChildProcess, 'exitCode' | 'signalCode'>): boolean {
  return (child.exitCode ?? null) !== null || (child.signalCode ?? null) !== null
}

export function waitForChildExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (childHasExited(child)) {
    return Promise.resolve(true)
  }
  return new Promise((resolve) => {
    let settled = false
    const done = (exited: boolean): void => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      child.off('exit', onExit)
      child.off('close', onClose)
      resolve(exited)
    }
    const onExit = (): void => done(true)
    const onClose = (): void => done(true)
    const timer = setTimeout(() => done(false), timeoutMs)
    timer.unref?.()
    child.once('exit', onExit)
    child.once('close', onClose)
  })
}

export async function forceKillChildTree(child: ChildProcess): Promise<void> {
  try {
    await forceTerminateProcessTree(child)
  } catch {
    // Fall back to the root handle below.
  }
  if (!childHasExited(child)) {
    try {
      child.kill('SIGKILL')
    } catch {
      // Ignore a process that already exited.
    }
  }
}

export async function forceTerminatePidTree(pid: number): Promise<void> {
  if (!Number.isInteger(pid) || pid <= 0) {
    return
  }
  if (process.platform === 'win32') {
    await runProcess({
      program: windowsSystem32Binary('taskkill.exe'),
      args: ['/pid', String(pid), '/t', '/f'],
      timeoutMs: 5_000
    }).catch(() => undefined)
    return
  }
  try {
    process.kill(-pid, 'SIGKILL')
  } catch {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // Already gone.
    }
  }
}

export async function terminateTrackedChildPids(pids: Iterable<number>): Promise<void> {
  const unique = [...new Set(pids)]
  await Promise.allSettled(unique.map((pid) => forceTerminatePidTree(pid)))
}

export async function closeChildGracefully(
  child: ChildProcess,
  options: { graceMs: number; closeInput?: () => void }
): Promise<void> {
  try {
    options.closeInput?.()
  } catch {
    // Ignore a stream that already closed.
  }
  if (await waitForChildExit(child, options.graceMs)) {
    return
  }
  await forceKillChildTree(child)
}
