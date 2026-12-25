import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DeskDiveToolResult } from './deskdive-mcp-types'
import { DeskDiveProviderClient, type DeskDiveProviderMcpClient } from './deskdive-provider-client'

const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')

function readySession(state = 'ready'): DeskDiveToolResult {
  return {
    structuredContent: {
      session_id: 'session-1',
      state,
      generation_id: 1,
      execution_epoch: 1,
      observation_id: null,
      review_id: null,
      next_seq: 1,
      scene_revision: 0
    }
  }
}

function fakeClient(overrides: Partial<DeskDiveProviderMcpClient> = {}): DeskDiveProviderMcpClient {
  const callTool = vi.fn(async (name: string): Promise<DeskDiveToolResult> => {
    if (name === 'session_status' || name === 'session_resume') {
      return readySession()
    }
    return {}
  })
  return {
    connect: vi.fn(async () => ({ name: 'deskdive', version: '0.4.2' })),
    requireTools: vi.fn(async () => []),
    callTool,
    close: vi.fn(async () => {}),
    ...overrides
  }
}

function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: platform })
}

afterEach(() => {
  if (originalPlatform) {
    Object.defineProperty(process, 'platform', originalPlatform)
  }
  vi.clearAllMocks()
})

describe('DeskDiveProviderClient lifecycle', () => {
  it('checks tools and session status/resume after connecting', async () => {
    setPlatform('win32')
    const client = fakeClient()
    const provider = new DeskDiveProviderClient('C:\\DeskDive\\deskdive.exe', client)

    const capabilities = await provider.capabilities()

    expect(capabilities.provider).toBe('deskdive')
    expect(capabilities.providerVersion).toBe('0.4.2')
    expect(client.connect).toHaveBeenCalledTimes(1)
    expect(client.requireTools).toHaveBeenCalledTimes(1)
    expect(client.callTool).toHaveBeenCalledWith(
      'session_status',
      {},
      expect.objectContaining({ timeoutMs: expect.any(Number) })
    )
    expect(client.callTool).toHaveBeenCalledWith(
      'session_resume',
      {},
      expect.objectContaining({ timeoutMs: expect.any(Number) })
    )
  })

  it('closes the MCP client when required tools or session state block the connection', async () => {
    setPlatform('win32')
    const toolsFailure = fakeClient({
      requireTools: vi.fn(async () => {
        throw new Error('missing required tools')
      })
    })
    await expect(
      new DeskDiveProviderClient('C:\\DeskDive\\deskdive.exe', toolsFailure).capabilities()
    ).rejects.toThrow('missing required tools')
    expect(toolsFailure.close).toHaveBeenCalledTimes(1)

    const paused = fakeClient()
    vi.mocked(paused.callTool).mockImplementation(async (name: string) => {
      if (name === 'session_resume') {
        return readySession('protected_paused')
      }
      return readySession()
    })
    await expect(
      new DeskDiveProviderClient('C:\\DeskDive\\deskdive.exe', paused).capabilities()
    ).rejects.toMatchObject({ code: 'permission_denied' })
    expect(paused.close).toHaveBeenCalledTimes(1)
  })

  it('stops the session and closes the client once on awaited shutdown', async () => {
    setPlatform('win32')
    const client = fakeClient()
    const provider = new DeskDiveProviderClient('C:\\DeskDive\\deskdive.exe', client)
    await provider.capabilities()

    await Promise.all([provider.shutdown(), provider.shutdown()])

    expect(client.callTool).toHaveBeenCalledWith(
      'session_stop',
      {},
      expect.objectContaining({ timeoutMs: expect.any(Number) })
    )
    expect(client.close).toHaveBeenCalledTimes(1)
  })

  it('still closes the MCP client when session_stop times out', async () => {
    setPlatform('win32')
    const client = fakeClient()
    const callTool = vi.mocked(client.callTool)
    const original = callTool.getMockImplementation()
    callTool.mockImplementation(async (name: string) => {
      if (name === 'session_stop') {
        throw Object.assign(new Error('stop timed out'), { code: 'action_timeout' })
      }
      return original ? original(name, {}, {}) : {}
    })
    const provider = new DeskDiveProviderClient('C:\\DeskDive\\deskdive.exe', client)
    await provider.capabilities()

    await provider.shutdown()

    expect(client.close).toHaveBeenCalledTimes(1)
  })
})
