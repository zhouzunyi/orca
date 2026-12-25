import { EventEmitter } from 'node:events'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { forkProcess, spawnProcess, forceTerminateProcessTree, runProcess, runtime } = vi.hoisted(
  () => ({
    forkProcess: vi.fn(),
    spawnProcess: vi.fn(),
    forceTerminateProcessTree: vi.fn(async () => true),
    runProcess: vi.fn(async () => ({
      code: 0,
      signal: null,
      stdout: '',
      stderr: '',
      timedOut: false
    })),
    runtime: { path: '', isPackaged: true }
  })
)

vi.mock('@orca/process-host', () => ({ spawnProcess, runProcess }))
vi.mock('@orca/process-host/fork-process', () => ({ forkProcess }))
vi.mock('@orca/process-host/process-tree-termination', () => ({ forceTerminateProcessTree }))
vi.mock('node:fs/promises', () => ({ access: vi.fn(async () => undefined) }))
vi.mock('../../../shared/runtime/desktop-bun-aot-runtime', () => ({
  desktopAppResourcesPathEnv: () => ({}),
  resolveDesktopBunAotRuntimePath: () => runtime.path,
  resolveStagedHelperBunAotRuntimePath: () => runtime.path
}))
vi.mock('../../../shared/app-lifecycle/app-environment', () => ({
  hasAppEnvironment: () => true,
  getAppEnvironment: () => ({ isPackaged: () => runtime.isPackaged })
}))
vi.mock('../macos-native/macos-native-provider-paths', () => ({
  macOSComputerUseAppCandidates: () => [HELPER_APP]
}))
vi.mock('../../../shared/runtime/bun-compiled-executable', () => ({
  isBunAotExecutable: () => false,
  isBunStandaloneRuntime: () => false
}))

import { ComputerSidecarProcess } from './computer-sidecar-process'
import { drainQueueThenShutdown } from './computer-sidecar-shutdown'

const ENTRY_PATH = '/app/out/main/computer-sidecar.js'
const RESOURCES = '/Applications/Orca.app/Contents/Resources'
const HELPER_APP = `${RESOURCES}/Orca Computer Use.app`
const BUNDLED_RUNTIME = join(RESOURCES, 'runtime', 'bun-aot', 'orca-runtime')
const PEER_REFUSED = {
  code: 'permission_denied',
  message: 'computer-use agent peer is not authorized'
}
const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')

type TestChild = EventEmitter & {
  killed: boolean
  exitCode: number | null
  signalCode: NodeJS.Signals | null
  kill: ReturnType<typeof vi.fn>
  send: (
    request: { id: number; method?: string },
    callback: (error: Error | null) => void
  ) => boolean
}

function answeringChild(
  error?: { code: string; message: string },
  options: { ignoreShutdown?: boolean; onRequest?: (method: string) => void } = {}
): TestChild {
  const initial: {
    killed: boolean
    exitCode: number | null
    signalCode: NodeJS.Signals | null
    kill: ReturnType<typeof vi.fn>
    send: (
      request: { id: number; method?: string },
      callback: (error: Error | null) => void
    ) => boolean
  } = {
    killed: false,
    exitCode: null,
    signalCode: null,
    kill: vi.fn(),
    send: (request, callback) => {
      callback(null)
      if (request.method === 'shutdown' && !options.ignoreShutdown) {
        queueMicrotask(() => {
          child.exitCode = 0
          child.emit('exit', 0, null)
        })
        return true
      }
      options.onRequest?.(request.method ?? '')
      queueMicrotask(() =>
        child.emit(
          'message',
          error ? { id: request.id, ok: false, error } : { id: request.id, ok: true, result: null }
        )
      )
      return true
    }
  }
  const child = Object.assign(new EventEmitter(), initial)
  return child
}

function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: platform })
}

describe('ComputerSidecarProcess runtime selection', () => {
  let sidecar: ComputerSidecarProcess | null = null

  beforeEach(() => {
    runtime.path = BUNDLED_RUNTIME
    runtime.isPackaged = true
    Object.defineProperty(process, 'resourcesPath', { value: RESOURCES, configurable: true })
    forkProcess.mockImplementation(() => answeringChild())
    spawnProcess.mockImplementation(() => answeringChild())
  })

  afterEach(async () => {
    await sidecar?.shutdown()
    sidecar = null
    if (originalPlatform) {
      Object.defineProperty(process, 'platform', originalPlatform)
    }
    Reflect.deleteProperty(process, 'resourcesPath')
    vi.clearAllMocks()
  })

  it('passes the configured provider snapshot to the child process', async () => {
    setPlatform('win32')
    sidecar = new ComputerSidecarProcess(ENTRY_PATH, {
      computerUseProvider: 'deskdive',
      deskdiveExecutablePath: 'C:\\DeskDive\\deskdive.exe'
    })

    await sidecar.call('capabilities', {})

    expect(spawnProcess).toHaveBeenCalledWith(
      expect.objectContaining({
        env: expect.objectContaining({
          ORCA_COMPUTER_PROVIDER_CONFIG: JSON.stringify({
            computerUseProvider: 'deskdive',
            deskdiveExecutablePath: 'C:\\DeskDive\\deskdive.exe'
          })
        })
      })
    )
  })

  it('runs the bundled runtime on darwin and tells it where the helper app is', async () => {
    setPlatform('darwin')
    sidecar = new ComputerSidecarProcess(ENTRY_PATH)

    await sidecar.call('capabilities', {})

    expect(forkProcess).not.toHaveBeenCalled()
    expect(spawnProcess).toHaveBeenCalledWith(
      expect.objectContaining({
        program: BUNDLED_RUNTIME,
        args: ['--orca-internal-child', 'computer-sidecar'],
        env: expect.objectContaining({ ORCA_COMPUTER_MACOS_HELPER_APP_PATH: HELPER_APP })
      })
    )
  })

  it('never offers the unsigned downloaded runtime to a release helper', async () => {
    setPlatform('darwin')
    runtime.path = '/Users/me/Library/Application Support/orca/runtime/bun-aot/1.0.0/orca-runtime'
    sidecar = new ComputerSidecarProcess(ENTRY_PATH)

    await sidecar.call('capabilities', {})

    expect(spawnProcess).not.toHaveBeenCalled()
    expect(forkProcess).toHaveBeenCalledWith(expect.objectContaining({ modulePath: ENTRY_PATH }))
  })

  it('moves to the Electron sidecar for good when the helper refuses the Bun peer', async () => {
    setPlatform('darwin')
    spawnProcess.mockImplementation(() => answeringChild(PEER_REFUSED))
    sidecar = new ComputerSidecarProcess(ENTRY_PATH)

    await Promise.all([sidecar.call('click', {}), sidecar.call('click', {})])

    expect(spawnProcess).toHaveBeenCalledTimes(1)
    expect(forkProcess).toHaveBeenCalledTimes(1)
  })

  it('does not resend an action that failed for any other reason', async () => {
    setPlatform('darwin')
    spawnProcess.mockImplementation(() =>
      answeringChild({ code: 'permission_denied', message: 'Accessibility is not granted' })
    )
    sidecar = new ComputerSidecarProcess(ENTRY_PATH)

    await expect(sidecar.call('click', {})).rejects.toThrow('Accessibility is not granted')
    expect(forkProcess).not.toHaveBeenCalled()
  })

  it('runs the Bun AOT runtime off darwin', async () => {
    setPlatform('linux')
    sidecar = new ComputerSidecarProcess(ENTRY_PATH)

    await sidecar.call('capabilities', {})

    expect(forkProcess).not.toHaveBeenCalled()
    expect(spawnProcess).toHaveBeenCalledWith(expect.objectContaining({ program: BUNDLED_RUNTIME }))
  })

  it('drains an in-flight request before asking the sidecar to shut down', async () => {
    setPlatform('win32')
    const order: string[] = []
    const pending: { release?: () => void; sent?: () => void } = {}
    const sent = new Promise<void>((resolve) => {
      pending.sent = resolve
    })
    const child = answeringChild(undefined, { onRequest: (method) => order.push(method) })
    child.send = (request, callback) => {
      callback(null)
      if (request.method === 'shutdown') {
        order.push('shutdown')
        queueMicrotask(() => {
          child.exitCode = 0
          child.emit('exit', 0, null)
        })
        return true
      }
      pending.release = () => child.emit('message', { id: request.id, ok: true, result: null })
      pending.sent?.()
      return true
    }
    spawnProcess.mockImplementation(() => child)
    sidecar = new ComputerSidecarProcess(ENTRY_PATH)

    const inFlight = sidecar.call('capabilities', {})
    const drained = sidecar.drainAndShutdown()
    await sent
    expect(order).toEqual([])
    if (!pending.release) {
      throw new Error('sidecar request was not sent')
    }
    pending.release()
    await inFlight
    await drained
    expect(order).toEqual(['shutdown'])
  })

  it('force terminates the sidecar process tree when graceful shutdown times out', async () => {
    setPlatform('win32')
    const child = answeringChild(undefined, { ignoreShutdown: true })
    spawnProcess.mockImplementation(() => child)
    sidecar = new ComputerSidecarProcess(ENTRY_PATH)
    await sidecar.call('capabilities', {})

    await sidecar.shutdown(10)

    expect(forceTerminateProcessTree).toHaveBeenCalledWith(child)
  })

  it('kills tracked provider descendants when the sidecar exits unexpectedly', async () => {
    setPlatform('win32')
    const child = answeringChild()
    spawnProcess.mockImplementation(() => child)
    sidecar = new ComputerSidecarProcess(ENTRY_PATH)
    await sidecar.call('capabilities', {})
    child.emit('message', {
      kind: 'computer-sidecar-child-process',
      action: 'spawned',
      pid: 4242
    })

    child.exitCode = 1
    child.emit('exit', 1, null)

    await vi.waitFor(() => {
      expect(runProcess).toHaveBeenCalledWith(
        expect.objectContaining({ args: ['/pid', '4242', '/t', '/f'] })
      )
    })
  })

  it('kills tracked descendants on timeout or graceful sidecar exit when unregister was missed', async () => {
    setPlatform('win32')
    const gracefulChild = answeringChild()
    spawnProcess.mockImplementation(() => gracefulChild)
    sidecar = new ComputerSidecarProcess(ENTRY_PATH)
    await sidecar.call('capabilities', {})
    gracefulChild.emit('message', {
      kind: 'computer-sidecar-child-process',
      action: 'spawned',
      pid: 5151
    })

    await sidecar.shutdown(50)

    expect(runProcess).toHaveBeenCalledWith(
      expect.objectContaining({ args: ['/pid', '5151', '/t', '/f'] })
    )
    expect(forceTerminateProcessTree).not.toHaveBeenCalled()

    runProcess.mockClear()
    const stuckChild = answeringChild(undefined, { ignoreShutdown: true })
    spawnProcess.mockImplementation(() => stuckChild)
    sidecar = new ComputerSidecarProcess(ENTRY_PATH)
    await sidecar.call('capabilities', {})
    stuckChild.emit('message', {
      kind: 'computer-sidecar-child-process',
      action: 'spawned',
      pid: 6161
    })

    await sidecar.shutdown(10)

    expect(forceTerminateProcessTree).toHaveBeenCalledWith(stuckChild)
    expect(runProcess).toHaveBeenCalledWith(
      expect.objectContaining({ args: ['/pid', '6161', '/t', '/f'] })
    )
  })

  it('shares one shutdown promise across concurrent shutdown calls', async () => {
    setPlatform('win32')
    const child = answeringChild(undefined, { ignoreShutdown: true })
    spawnProcess.mockImplementation(() => child)
    sidecar = new ComputerSidecarProcess(ENTRY_PATH)
    await sidecar.call('capabilities', {})

    const first = sidecar.shutdown(10)
    const second = sidecar.shutdown(10)
    expect(second).toBe(first)
    await first

    expect(forceTerminateProcessTree).toHaveBeenCalledTimes(1)
  })

  it('settles drainQueueThenShutdown even when shutdown rejects', async () => {
    await expect(
      drainQueueThenShutdown(
        Promise.resolve(),
        async () => {
          throw new Error('shutdown failed')
        },
        100
      )
    ).resolves.toBeUndefined()
  })

  it('rejects calls after shutdown and never respawns the old sidecar provider', async () => {
    setPlatform('win32')
    const child = answeringChild()
    spawnProcess.mockImplementation(() => child)
    sidecar = new ComputerSidecarProcess(ENTRY_PATH)
    await sidecar.call('capabilities', {})
    expect(spawnProcess).toHaveBeenCalledTimes(1)

    await sidecar.shutdown(50)
    await expect(sidecar.call('capabilities', {})).rejects.toThrow(/shutting down/)
    expect(spawnProcess).toHaveBeenCalledTimes(1)
  })
})
