import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'

const { spawnProcess, forceTerminateProcessTree, runProcess } = vi.hoisted(() => ({
  spawnProcess: vi.fn(),
  forceTerminateProcessTree: vi.fn(async () => true),
  runProcess: vi.fn(async () => ({
    code: 0,
    signal: null,
    stdout: '',
    stderr: '',
    timedOut: false
  }))
}))

vi.mock('@orca/process-host', () => ({ spawnProcess, runProcess }))
vi.mock('@orca/process-host/process-tree-termination', () => ({ forceTerminateProcessTree }))

import { DeskDiveMcpClient } from './deskdive-mcp-client'

type FakeMcpChild = EventEmitter & {
  killed: boolean
  exitCode: number | null
  signalCode: NodeJS.Signals | null
  stdin: PassThrough & { writableEnded: boolean }
  stdout: PassThrough
  stderr: PassThrough
  kill: ReturnType<typeof vi.fn>
}

function fakeMcpChild(
  onRequest: (request: { id: number; method: string; params: Record<string, unknown> }) => void,
  options: { exitOnStdinEnd?: boolean } = {}
): FakeMcpChild {
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  const initial: {
    killed: boolean
    exitCode: number | null
    signalCode: NodeJS.Signals | null
    stdin: PassThrough
    stdout: PassThrough
    stderr: PassThrough
    kill: ReturnType<typeof vi.fn>
  } = {
    killed: false,
    exitCode: null,
    signalCode: null,
    stdin,
    stdout,
    stderr,
    kill: vi.fn()
  }
  const child = Object.assign(new EventEmitter(), initial)
  let buffer = ''
  const originalWrite = stdin.write.bind(stdin)
  Object.defineProperty(stdin, 'write', {
    value: (chunk: string | Buffer) => {
      buffer += chunk.toString()
      let index = buffer.indexOf('\n')
      while (index >= 0) {
        const line = buffer.slice(0, index).trim()
        buffer = buffer.slice(index + 1)
        index = buffer.indexOf('\n')
        if (line) {
          onRequest(JSON.parse(line))
        }
      }
      return originalWrite(chunk)
    }
  })
  if (options.exitOnStdinEnd) {
    stdin.once('finish', () => {
      queueMicrotask(() => {
        child.exitCode = 0
        child.emit('exit', 0, null)
      })
    })
  }
  return child
}

function send(child: FakeMcpChild, message: unknown): void {
  child.stdout.write(`${JSON.stringify(message)}\n`)
}

const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')
afterEach(() => {
  if (originalPlatform) {
    Object.defineProperty(process, 'platform', originalPlatform)
  }
  vi.clearAllMocks()
})

describe('DeskDiveMcpClient process cleanup and notifications', () => {
  it('closes the MCP process tree when the child does not exit after stdin closes', async () => {
    const child = fakeMcpChild((request) => {
      if (request.method === 'initialize') {
        send(child, {
          jsonrpc: '2.0',
          id: request.id,
          result: { serverInfo: { name: 'deskdive', version: '0.4.2' } }
        })
      }
      if (request.method === 'tools/list') {
        send(child, { jsonrpc: '2.0', id: request.id, result: { tools: [] } })
      }
    })
    spawnProcess.mockImplementation(() => child)
    const client = new DeskDiveMcpClient('C:\\DeskDive\\deskdive.exe', 30)
    await client.connect()

    await expect(client.requireTools()).rejects.toMatchObject({ code: 'provider_incompatible' })

    expect(forceTerminateProcessTree).toHaveBeenCalledWith(child)
  })

  it('waits for a graceful MCP exit without force killing it', async () => {
    const child = fakeMcpChild(
      (request) => {
        if (request.method === 'initialize') {
          send(child, {
            jsonrpc: '2.0',
            id: request.id,
            result: { serverInfo: { name: 'deskdive', version: '0.4.2' } }
          })
        }
      },
      { exitOnStdinEnd: true }
    )
    spawnProcess.mockImplementation(() => child)
    const client = new DeskDiveMcpClient('C:\\DeskDive\\deskdive.exe', 1000)
    await client.connect()

    await client.close()

    expect(stdinClosed(child)).toBe(true)
    expect(forceTerminateProcessTree).not.toHaveBeenCalled()
  })

  it('turns a pending confirmation notification into confirmation_required', async () => {
    const child = fakeMcpChild((request) => {
      if (request.method === 'initialize') {
        send(child, {
          jsonrpc: '2.0',
          id: request.id,
          result: { serverInfo: { name: 'deskdive', version: '0.4.2' } }
        })
      }
      if (request.method === 'tools/call') {
        send(child, {
          jsonrpc: '2.0',
          method: 'notifications/message',
          params: { event: 'confirmation_pending', review_id: 'review-1' }
        })
      }
    })
    spawnProcess.mockImplementation(() => child)
    const client = new DeskDiveMcpClient('C:\\DeskDive\\deskdive.exe', 1000)
    await client.connect()

    await expect(client.callTool('desktop_act', {})).rejects.toMatchObject({
      code: 'confirmation_required'
    })
  })

  it('settles denied confirmation notifications early and allows resolved notifications to continue', async () => {
    let mode: 'denied' | 'resolved' = 'denied'
    const child = fakeMcpChild((request) => {
      if (request.method === 'initialize') {
        send(child, {
          jsonrpc: '2.0',
          id: request.id,
          result: { serverInfo: { name: 'deskdive', version: '0.4.2' } }
        })
      }
      if (request.method === 'tools/call') {
        if (mode === 'denied') {
          send(child, {
            jsonrpc: '2.0',
            method: 'notifications/message',
            params: { status: 'confirmation_denied', review_id: 'review-1' }
          })
          return
        }
        send(child, {
          jsonrpc: '2.0',
          method: 'notifications/message',
          params: { status: 'confirmed', review_id: 'review-1' }
        })
        send(child, {
          jsonrpc: '2.0',
          id: request.id,
          result: {
            content: [],
            structuredContent: { status: 'completed', review_id: 'review-1' }
          }
        })
      }
    })
    spawnProcess.mockImplementation(() => child)
    const client = new DeskDiveMcpClient('C:\\DeskDive\\deskdive.exe', 1000)
    await client.connect()

    await expect(client.callTool('desktop_act', {})).rejects.toMatchObject({
      code: 'confirmation_denied'
    })
    mode = 'resolved'
    await expect(client.callTool('desktop_act', {})).resolves.toMatchObject({
      structuredContent: { status: 'completed' }
    })
  })

  it('maps non-error success results with waiting confirmation fields instead of returning success', async () => {
    let status = 'awaiting_confirmation'
    const child = fakeMcpChild((request) => {
      if (request.method === 'initialize') {
        send(child, {
          jsonrpc: '2.0',
          id: request.id,
          result: { serverInfo: { name: 'deskdive', version: '0.4.2' } }
        })
      }
      if (request.method === 'tools/call') {
        send(child, {
          jsonrpc: '2.0',
          id: request.id,
          result: {
            content: [],
            structuredContent: { status, review_id: 'review-1', width: 100, height: 100 }
          }
        })
      }
    })
    spawnProcess.mockImplementation(() => child)
    const client = new DeskDiveMcpClient('C:\\DeskDive\\deskdive.exe', 1000)
    await client.connect()

    for (const waitingStatus of ['awaiting_confirmation', 'review_active', 'pending']) {
      status = waitingStatus
      await expect(client.callTool('desktop_act', {}), waitingStatus).rejects.toMatchObject({
        code: 'confirmation_required',
        message: expect.stringContaining('review-1')
      })
    }
    status = 'review_rejected'
    await expect(client.callTool('desktop_act', {})).rejects.toMatchObject({
      code: 'confirmation_denied'
    })
    status = 'completed'
    await expect(client.callTool('desktop_act', {})).resolves.toMatchObject({
      structuredContent: { status: 'completed' }
    })
  })

  it('discards a late tool response after an early confirmation rejection and keeps later calls working', async () => {
    let calls = 0
    const child = fakeMcpChild((request) => {
      if (request.method === 'initialize') {
        send(child, {
          jsonrpc: '2.0',
          id: request.id,
          result: { serverInfo: { name: 'deskdive', version: '0.4.2' } }
        })
      }
      if (request.method === 'tools/call') {
        calls += 1
        if (calls === 1) {
          send(child, {
            jsonrpc: '2.0',
            method: 'notifications/message',
            params: { status: 'confirmation_pending', review_id: 'review-late' }
          })
          send(child, {
            jsonrpc: '2.0',
            id: request.id,
            result: { content: [], structuredContent: { width: 100, height: 100 } }
          })
          return
        }
        send(child, {
          jsonrpc: '2.0',
          id: request.id,
          result: { content: [], structuredContent: { observation_id: 7, width: 100, height: 100 } }
        })
      }
    })
    spawnProcess.mockImplementation(() => child)
    const client = new DeskDiveMcpClient('C:\\DeskDive\\deskdive.exe', 1000)
    await client.connect()

    await expect(client.callTool('desktop_act', {})).rejects.toMatchObject({
      code: 'confirmation_required'
    })
    await expect(client.callTool('desktop_observe', {})).resolves.toMatchObject({
      structuredContent: { observation_id: 7 }
    })
  })

  it('force kills a non-responsive MCP child after a timed-out session_stop and ignored EOF', async () => {
    const child = fakeMcpChild((request) => {
      if (request.method === 'initialize') {
        send(child, {
          jsonrpc: '2.0',
          id: request.id,
          result: { serverInfo: { name: 'deskdive', version: '0.4.2' } }
        })
      }
    })
    spawnProcess.mockImplementation(() => child)
    const client = new DeskDiveMcpClient('C:\\DeskDive\\deskdive.exe', 30)
    await client.connect()

    await expect(client.callTool('session_stop', {}, { timeoutMs: 10 })).rejects.toMatchObject({
      code: 'action_timeout'
    })
    await client.close()

    expect(forceTerminateProcessTree).toHaveBeenCalledWith(child)
  })
})

function stdinClosed(child: FakeMcpChild): boolean {
  return child.stdin.writableEnded || child.stdin.readableEnded
}
