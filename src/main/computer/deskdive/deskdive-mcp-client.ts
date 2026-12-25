import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { dirname } from 'node:path'
import { spawnProcess } from '@orca/process-host'
import { RuntimeClientError } from '../runtime-client-error'
import {
  isDeskDiveContentItem,
  isDeskDiveTool,
  isJsonRpcResponse,
  isRecord,
  mapDeskDiveRpcError,
  mapDeskDiveToolError,
  type DeskDiveTool,
  type DeskDiveToolResult
} from './deskdive-mcp-types'

type Pending = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

const DEFAULT_REQUEST_TIMEOUT_MS = 60_000
const REQUIRED_TOOLS = [
  'desktop_observe',
  'desktop_act',
  'session_status',
  'session_resume',
  'session_stop'
] as const

export class DeskDiveMcpClient {
  private child: ChildProcessWithoutNullStreams | null = null
  private pending = new Map<number, Pending>()
  private buffer = ''
  private nextId = 1
  private stderrTail = ''
  private closed = false

  constructor(
    private readonly executablePath: string,
    private readonly requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS
  ) {}

  async connect(): Promise<{ name: string; version: string }> {
    if (this.child && !this.child.killed) {
      return await this.initialize()
    }
    if (this.closed) {
      this.closed = false
    }
    this.stderrTail = ''
    this.buffer = ''
    const child = spawnProcess({
      program: this.executablePath,
      args: ['mcp', '--headless'],
      cwd: dirname(this.executablePath),
      stdio: ['pipe', 'pipe', 'pipe']
    })
    this.child = child
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => this.onStdout(chunk))
    child.stderr.on('data', (chunk: string) => {
      this.stderrTail = `${this.stderrTail}${chunk}`.slice(-4_000)
    })
    child.on('error', (error: Error) => this.failAll(error))
    child.on('exit', (code, signal) => {
      if (this.child === child) {
        this.child = null
      }
      this.failAll(
        new RuntimeClientError(
          'provider_unavailable',
          `DeskDive MCP process exited (${signal ?? code ?? 'unknown'})${this.stderrTail ? `: ${this.stderrTail.trim().slice(-300)}` : ''}`
        )
      )
    })
    return await this.initialize()
  }

  private async initialize(): Promise<{ name: string; version: string }> {
    const result = await this.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'orca-computer-use', version: '1.0.0' }
    })
    this.notify('notifications/initialized', {})
    const serverInfo = isRecord(result) && isRecord(result.serverInfo) ? result.serverInfo : null
    return {
      name: typeof serverInfo?.name === 'string' ? serverInfo.name : 'deskdive',
      version: typeof serverInfo?.version === 'string' ? serverInfo.version : ''
    }
  }

  async listTools(): Promise<DeskDiveTool[]> {
    const result = await this.request('tools/list', {})
    if (!isRecord(result) || !Array.isArray(result.tools)) {
      return []
    }
    return result.tools.filter(isDeskDiveTool)
  }

  async requireTools(): Promise<DeskDiveTool[]> {
    const tools = await this.listTools()
    const names = new Set(tools.map((tool) => tool.name))
    const missing = REQUIRED_TOOLS.filter((name) => !names.has(name))
    if (missing.length > 0) {
      throw new RuntimeClientError(
        'provider_incompatible',
        `DeskDive MCP server is missing required tools: ${missing.join(', ')}`
      )
    }
    return tools
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<DeskDiveToolResult> {
    const result = await this.request('tools/call', { name, arguments: args })
    if (!isRecord(result)) {
      return {}
    }
    const toolResult: DeskDiveToolResult = {
      content: Array.isArray(result.content)
        ? result.content.filter(isDeskDiveContentItem)
        : undefined,
      structuredContent: isRecord(result.structuredContent) ? result.structuredContent : undefined,
      isError: result.isError === true,
      envelope: isRecord(result.envelope) ? result.envelope : undefined
    }
    if (toolResult.isError) {
      throw mapDeskDiveToolError(toolResult)
    }
    return toolResult
  }

  async close(): Promise<void> {
    this.closed = true
    const child = this.child
    if (!child) {
      return
    }
    this.child = null
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer)
      pending.reject(new RuntimeClientError('provider_unavailable', 'DeskDive MCP client closed'))
      this.pending.delete(id)
    }
    try {
      child.stdin.end()
    } catch {
      // Ignore a stream that already closed.
    }
    await new Promise<void>((resolve) => {
      let settled = false
      const done = (): void => {
        if (!settled) {
          settled = true
          resolve()
        }
      }
      child.once('exit', done)
      try {
        child.kill()
      } catch {
        done()
      }
      setTimeout(() => {
        try {
          child.kill('SIGKILL')
        } catch {
          // Ignore process already gone.
        }
        done()
      }, 500).unref()
    })
  }

  private notify(method: string, params: unknown): void {
    const child = this.child
    if (!child || child.killed || !child.stdin.writable) {
      throw new RuntimeClientError('provider_unavailable', 'DeskDive MCP process is not running')
    }
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`)
  }

  private request(method: string, params: unknown): Promise<unknown> {
    const child = this.child
    if (!child || child.killed || !child.stdin.writable) {
      return Promise.reject(
        new RuntimeClientError('provider_unavailable', 'DeskDive MCP process is not running')
      )
    }
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new RuntimeClientError('action_timeout', `DeskDive MCP ${method} timed out`))
      }, this.requestTimeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      try {
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(
          new RuntimeClientError(
            'provider_unavailable',
            `DeskDive MCP write failed: ${error instanceof Error ? error.message : String(error)}`
          )
        )
      }
    })
  }

  private onStdout(chunk: string): void {
    this.buffer += chunk
    let newlineIndex = this.buffer.indexOf('\n')
    while (newlineIndex >= 0) {
      const line = this.buffer.slice(0, newlineIndex).trim()
      this.buffer = this.buffer.slice(newlineIndex + 1)
      newlineIndex = this.buffer.indexOf('\n')
      if (!line) {
        continue
      }
      let raw: unknown
      try {
        raw = JSON.parse(line)
      } catch {
        continue
      }
      if (!isJsonRpcResponse(raw)) {
        continue
      }
      const messageId = raw.id
      if (typeof messageId !== 'number') {
        continue
      }
      const message = raw
      const pending = this.pending.get(messageId)
      if (!pending) {
        continue
      }
      clearTimeout(pending.timer)
      this.pending.delete(messageId)
      if (message.error) {
        pending.reject(mapDeskDiveRpcError(message.error))
      } else {
        pending.resolve(message.result)
      }
    }
  }

  private failAll(error: Error): void {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer)
      pending.reject(error)
      this.pending.delete(id)
    }
  }
}
