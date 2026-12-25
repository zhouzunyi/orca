import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { dirname } from 'node:path'
import { spawnProcess } from '@orca/process-host'
import { DESKDIVE_EXECUTABLE_NAME } from '../../../shared/computer/computer-provider-types'
import { RuntimeClientError } from '../runtime-client-error'

type JsonRpcResponse = {
  id?: number | string | null
  result?: unknown
  error?: { code?: number; message?: string }
  method?: string
}

export type DeskDiveTool = {
  name: string
  description?: string
  inputSchema?: Record<string, unknown>
}

export type DeskDiveToolResult = {
  content?: {
    type?: string
    text?: string
    data?: string
    mimeType?: string
  }[]
  structuredContent?: Record<string, unknown>
  isError?: boolean
  envelope?: Record<string, unknown>
}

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
    const result = (await this.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'orca-computer-use', version: '1.0.0' }
    })) as { serverInfo?: { name?: string; version?: string } }
    this.notify('notifications/initialized', {})
    return {
      name: result?.serverInfo?.name ?? 'deskdive',
      version: result?.serverInfo?.version ?? ''
    }
  }

  async listTools(): Promise<DeskDiveTool[]> {
    const result = (await this.request('tools/list', {})) as { tools?: DeskDiveTool[] }
    return result.tools ?? []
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
    const result = (await this.request('tools/call', {
      name,
      arguments: args
    })) as DeskDiveToolResult
    if (result?.isError) {
      throw mapDeskDiveToolError(result)
    }
    return result ?? {}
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
      let message: JsonRpcResponse
      try {
        message = JSON.parse(line) as JsonRpcResponse
      } catch {
        continue
      }
      if (typeof message.id !== 'number') {
        continue
      }
      const pending = this.pending.get(message.id)
      if (!pending) {
        continue
      }
      clearTimeout(pending.timer)
      this.pending.delete(message.id)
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

function errorTextFromResult(result: DeskDiveToolResult): string {
  const texts = (result.content ?? [])
    .map((item) => (typeof item.text === 'string' ? item.text : ''))
    .filter(Boolean)
  return texts.join('\n')
}

export function mapDeskDiveToolError(result: DeskDiveToolResult): RuntimeClientError {
  const text = errorTextFromResult(result).toLowerCase()
  if (text.includes('confirm') || text.includes('approval') || text.includes('review')) {
    if (text.includes('denied') || text.includes('rejected') || text.includes('cancelled')) {
      return new RuntimeClientError(
        'confirmation_denied',
        errorTextFromResult(result) || 'DeskDive confirmation was denied'
      )
    }
    return new RuntimeClientError(
      'confirmation_required',
      errorTextFromResult(result) || 'DeskDive requires local confirmation before this action'
    )
  }
  if (text.includes('timeout')) {
    return new RuntimeClientError(
      'action_timeout',
      errorTextFromResult(result) || 'DeskDive action timed out'
    )
  }
  if (text.includes('unsupported')) {
    return new RuntimeClientError(
      'unsupported_capability',
      errorTextFromResult(result) || 'DeskDive does not support this action'
    )
  }
  if (text.includes('guide')) {
    return new RuntimeClientError(
      'permission_denied',
      errorTextFromResult(result) || 'DeskDive is in guide mode'
    )
  }
  return new RuntimeClientError(
    'accessibility_error',
    errorTextFromResult(result) || 'DeskDive tool call failed'
  )
}

function mapDeskDiveRpcError(error: { code?: number; message?: string }): RuntimeClientError {
  const message = error.message ?? 'DeskDive MCP request failed'
  if (error.code === -32601) {
    return new RuntimeClientError('unsupported_capability', message)
  }
  if (error.code === -32602) {
    return new RuntimeClientError('invalid_argument', message)
  }
  return new RuntimeClientError('accessibility_error', message)
}

export function deskDiveExecutableName(): string {
  return DESKDIVE_EXECUTABLE_NAME
}
