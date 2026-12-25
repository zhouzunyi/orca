import type { ChildProcess } from 'node:child_process'
import { access } from 'node:fs/promises'
import { isBunAotExecutable } from '../../../shared/runtime/bun-compiled-executable'
import {
  DEFAULT_COMPUTER_PROVIDER_CONFIG,
  type ComputerProviderConfig
} from '../../../shared/computer/computer-provider-types'
import { RuntimeClientError } from '../runtime-client-error'
import { forceKillChildTree } from '../child-process-shutdown'
import {
  isUnauthorizedPeerError,
  trackComputerSidecarStartup,
  type ComputerSidecarHealth
} from './computer-sidecar-health'
import { startComputerSidecarChild } from './computer-sidecar-launch'
import { resolveComputerSidecarRuntime } from './computer-sidecar-runtime-exec'
import {
  computerSidecarMissingMessage,
  type ComputerSidecarMethod,
  type ComputerSidecarRequest
} from './computer-sidecar-process-types'
import {
  handleComputerSidecarMessage,
  rejectAllSidecarPending,
  SidecarDescendantTracker,
  type SidecarPendingRequest
} from './computer-sidecar-process-messages'
import {
  DEFAULT_SIDECAR_SHUTDOWN_GRACE_MS,
  drainQueueThenShutdown,
  shutdownComputerSidecarChild
} from './computer-sidecar-shutdown'

export {
  computerSidecarMissingMessage,
  type ComputerSidecarMethod
} from './computer-sidecar-process-types'

const REQUEST_TIMEOUT_MS = 60_000
const IDLE_SHUTDOWN_MS = 2 * 60_000

// Suppress stale child errors without retaining the owner or crashing the process.
function ignoreStaleChildError(): void {}

export class ComputerSidecarProcess {
  private child: ChildProcess | null = null
  private childListenerCleanup: (() => void) | null = null
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private nextId = 1
  private pending = new Map<number, SidecarPendingRequest>()
  private readonly descendants = new SidecarDescendantTracker()
  private queueTail: Promise<void> | null = null
  private queueGeneration = 0
  private accepting = true
  /** True while a desktop Bun child has not answered yet, so Electron can still take over from it. */
  private unprovenBunChild = false
  private avoidDesktopBunRuntime = false
  private health: ComputerSidecarHealth | null = null

  constructor(
    private readonly entryPath: string,
    private readonly providerConfig: ComputerProviderConfig = DEFAULT_COMPUTER_PROVIDER_CONFIG
  ) {}

  call(method: ComputerSidecarMethod, params: unknown): Promise<unknown> {
    if (!this.accepting) {
      return Promise.reject(
        new RuntimeClientError('accessibility_error', 'computer sidecar is shutting down')
      )
    }
    this.clearIdleTimer()
    const generation = this.queueGeneration
    const run = () => {
      if (generation !== this.queueGeneration) {
        throw new RuntimeClientError(
          'accessibility_error',
          'computer sidecar queue was invalidated; retry the computer-use request'
        )
      }
      return this.sendWithElectronFallback(method, params)
    }
    const result = this.queueTail ? this.queueTail.then(run, run) : run()
    const tail = result.then(
      () => undefined,
      () => undefined
    )
    this.queueTail = tail
    void tail.finally(() => {
      if (this.queueTail === tail) {
        this.queueTail = null
        this.scheduleIdleShutdown()
      }
    })
    return result
  }

  private async sendWithElectronFallback(
    method: ComputerSidecarMethod,
    params: unknown
  ): Promise<unknown> {
    try {
      return await this.send(method, params)
    } catch (error) {
      if (!this.unprovenBunChild || !isUnauthorizedPeerError(error)) {
        throw error
      }
      // The helper refuses a peer before running anything, so resending cannot repeat an action.
      const refused = this.child
      this.cleanupActiveChildListeners()
      this.child = null
      this.retireUnprovenBunRuntime('peer_refused')
      if (refused) {
        void forceKillChildTree(refused)
      }
      return await this.send(method, params)
    }
  }

  private retireUnprovenBunRuntime(reason: string, exitCode?: number | null): void {
    if (this.unprovenBunChild) {
      this.health?.recordFallback(reason, exitCode)
      this.unprovenBunChild = false
      this.avoidDesktopBunRuntime = true
    }
  }

  private async send(method: ComputerSidecarMethod, params: unknown): Promise<unknown> {
    const child = await this.ensureStarted()
    if (!child.send) {
      const error = new RuntimeClientError(
        'accessibility_error',
        'computer sidecar IPC is unavailable'
      )
      this.failActiveChild(child, error)
      throw error
    }
    const id = this.nextId++
    const request: ComputerSidecarRequest = { id, method, params }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        this.retireUnprovenBunRuntime('startup_timeout')
        this.shutdown()
        reject(new RuntimeClientError('action_timeout', `computer sidecar ${method} timed out`))
      }, REQUEST_TIMEOUT_MS)

      this.pending.set(id, { resolve, reject, timer })
      child.send(request, (error) => {
        if (!error) {
          return
        }
        const wrapped = new RuntimeClientError('accessibility_error', error.message)
        if (this.child === child) {
          this.failActiveChild(child, wrapped)
          return
        }
        clearTimeout(timer)
        this.pending.delete(id)
        reject(wrapped)
      })
    })
  }

  drainAndShutdown(
    drainTimeoutMs = 5_000,
    shutdownGraceMs = DEFAULT_SIDECAR_SHUTDOWN_GRACE_MS
  ): Promise<void> {
    this.accepting = false
    return drainQueueThenShutdown(
      this.queueTail,
      () => this.shutdown(shutdownGraceMs),
      drainTimeoutMs
    )
  }

  async shutdown(timeoutMs = DEFAULT_SIDECAR_SHUTDOWN_GRACE_MS): Promise<void> {
    this.accepting = false
    this.clearIdleTimer()
    const child = this.child
    if (!child) {
      await this.descendants.cleanup()
      return
    }
    this.child = null
    this.queueGeneration++
    this.cleanupActiveChildListeners()
    rejectAllSidecarPending(
      this.pending,
      new RuntimeClientError('accessibility_error', 'computer sidecar shut down')
    )
    try {
      await shutdownComputerSidecarChild(child, { nextId: this.nextId++, graceMs: timeoutMs })
    } finally {
      await this.descendants.cleanup()
    }
  }

  private async ensureStarted(): Promise<ChildProcess> {
    if (!this.accepting) {
      throw new RuntimeClientError('accessibility_error', 'computer sidecar is shutting down')
    }
    if (this.child && !this.child.killed) {
      return this.child
    }
    this.cleanupActiveChildListeners()
    this.child = null
    const runtime = this.avoidDesktopBunRuntime ? null : await resolveComputerSidecarRuntime()
    if (!runtime) {
      // Report the missing entry path before fork reduces it to an opaque exit code.
      try {
        await access(this.entryPath)
      } catch {
        throw new RuntimeClientError(
          'unsupported_capability',
          computerSidecarMissingMessage(this.entryPath)
        )
      }
    }

    const child = startComputerSidecarChild(this.entryPath, runtime, this.providerConfig)

    const onMessage = (message: unknown) => {
      if (this.child === child) {
        this.handleMessage(message)
      }
    }
    const onExit = (code: number | null, signal: NodeJS.Signals | null) =>
      this.handleExit(child, code, signal)
    const onError = (error: Error) => this.handleError(child, error)

    child.on('message', onMessage)
    child.on('exit', onExit)
    child.on('error', onError)
    this.childListenerCleanup = () => {
      child.off('message', onMessage)
      child.off('exit', onExit)
      child.off('error', onError)
      child.off('error', ignoreStaleChildError)
      child.on('error', ignoreStaleChildError)
    }
    this.child = child
    this.health = trackComputerSidecarStartup(runtime !== null, child.pid)
    this.unprovenBunChild = runtime !== null && !isBunAotExecutable()
    return child
  }

  private handleMessage(message: unknown): void {
    handleComputerSidecarMessage(message, {
      pending: this.pending,
      descendants: this.descendants,
      onSuccess: () => {
        this.unprovenBunChild = false
        this.health?.markAnswered()
      },
      onAnswered: () => {
        this.health?.markAnswered()
      }
    })
  }

  private handleExit(
    child: ChildProcess,
    code: number | null,
    signal: NodeJS.Signals | null
  ): void {
    // Ignore stale exits so they cannot reject the replacement's requests.
    if (this.child !== child) {
      return
    }
    this.cleanupActiveChildListeners()
    this.child = null
    this.retireUnprovenBunRuntime('exit_before_ready', code)
    this.queueGeneration++
    void this.descendants.cleanup()
    const detail = signal ? `signal ${signal}` : `code ${code ?? 'unknown'}`
    const error = new RuntimeClientError(
      'accessibility_error',
      `computer sidecar exited with ${detail}`
    )
    rejectAllSidecarPending(this.pending, error)
  }

  private handleError(child: ChildProcess, error: Error): void {
    // Ignore late errors from a replaced sidecar.
    if (this.child !== child) {
      return
    }
    this.cleanupActiveChildListeners()
    // Restart on the next request after an active transport failure.
    this.failActiveChild(child, new RuntimeClientError('accessibility_error', error.message))
  }

  private failActiveChild(child: ChildProcess, error: RuntimeClientError): void {
    this.cleanupActiveChildListeners()
    this.child = null
    this.retireUnprovenBunRuntime(child.pid === undefined ? 'spawn_error' : 'ipc_error')
    this.queueGeneration++
    void forceKillChildTree(child)
    void this.descendants.cleanup()
    rejectAllSidecarPending(this.pending, error)
  }

  private cleanupActiveChildListeners(): void {
    this.clearIdleTimer()
    const cleanup = this.childListenerCleanup
    this.childListenerCleanup = null
    cleanup?.()
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
  }

  private scheduleIdleShutdown(): void {
    this.clearIdleTimer()
    if (!this.child || this.pending.size > 0 || this.queueTail !== null) {
      return
    }
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      if (this.child && this.pending.size === 0 && this.queueTail === null) {
        void this.shutdown()
      }
    }, IDLE_SHUTDOWN_MS)
    this.idleTimer.unref()
  }
}
