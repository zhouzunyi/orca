import { beforeEach, describe, expect, it, vi } from 'vitest'

type FakeSidecar = {
  config: { computerUseProvider: string; deskdiveExecutablePath: string }
  call: ReturnType<typeof vi.fn>
  drainAndShutdown: ReturnType<typeof vi.fn>
  shutdown: ReturnType<typeof vi.fn>
}

const { instances, nextDrain } = vi.hoisted(() => {
  const instances: FakeSidecar[] = []
  const nextDrain: { promise: Promise<void> } = { promise: Promise.resolve() }
  return { instances, nextDrain }
})

vi.mock('./computer-sidecar-process', () => ({
  computerSidecarMissingMessage: (entry: string) => entry,
  ComputerSidecarProcess: class {
    config: FakeSidecar['config']
    call = vi.fn(async () => ({ provider: 'fake' }))
    drainAndShutdown = vi.fn(() => nextDrain.promise)
    shutdown = vi.fn(async () => {})
    constructor(_entry: string, config: FakeSidecar['config']) {
      this.config = config
      instances.push(this)
    }
  }
}))

vi.mock('../../worker-threads/forked-child-entry-path', () => ({
  getForkedChildEntryPath: () => '/entry/computer-sidecar.js'
}))

beforeEach(() => {
  vi.resetModules()
  instances.length = 0
  nextDrain.promise = Promise.resolve()
})

describe('computer sidecar provider transitions', () => {
  it('shuts down and cleans the previous sidecar on reset before starting a new one', async () => {
    const client = await import('./sidecar-client')
    await client.callComputerSidecarCapabilities()
    expect(instances).toHaveLength(1)

    client.resetComputerSidecar()
    const next = client.callComputerSidecarCapabilities()
    await next

    expect(instances[0]?.shutdown).toHaveBeenCalledTimes(1)
    expect(instances).toHaveLength(2)
  })

  it('continues queued requests when the previous shutdown rejects', async () => {
    const client = await import('./sidecar-client')
    await client.callComputerSidecarCapabilities()
    instances[0]?.shutdown.mockRejectedValueOnce(new Error('shutdown failed'))

    client.resetComputerSidecar()
    await expect(client.callComputerSidecarCapabilities()).resolves.toEqual({ provider: 'fake' })
    expect(instances).toHaveLength(2)
  })

  it('queues new requests until the previous provider sidecar drains', async () => {
    const client = await import('./sidecar-client')
    await client.callComputerSidecarCapabilities()
    expect(instances).toHaveLength(1)

    const drain: { release?: () => void } = {}
    nextDrain.promise = new Promise<void>((resolve) => {
      drain.release = resolve
    })
    client.setComputerProviderConfig({
      computerUseProvider: 'deskdive',
      deskdiveExecutablePath: 'C:\\DeskDive\\deskdive.exe'
    })
    expect(instances[0]?.drainAndShutdown).toHaveBeenCalledTimes(1)

    const queued = client.callComputerSidecarCapabilities()
    await Promise.resolve()
    expect(instances).toHaveLength(1)
    if (!drain.release) {
      throw new Error('drain promise was not created')
    }
    drain.release()
    await queued

    expect(instances).toHaveLength(2)
    expect(instances[1]?.config).toEqual({
      computerUseProvider: 'deskdive',
      deskdiveExecutablePath: 'C:\\DeskDive\\deskdive.exe'
    })
    expect(instances[1]?.call).toHaveBeenCalledWith('capabilities', {})
  })
})
