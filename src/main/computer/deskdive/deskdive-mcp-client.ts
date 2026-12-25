import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { dirname } from 'node:path'
import { spawnProcess } from '@orca/process-host'
import { RuntimeClientError } from '../runtime-client-error'
import { closeChildGracefully, DEFAULT_CHILD_CLOSE_GRACE_MS } from '../child-process-shutdown'
import {
  reportComputerDiagnostic,
  reportComputerSidecarChildProcess
} from '../sidecar-transport/computer-sidecar-diagnostics'
import {
  buildDeskDiveToolResult,
  isDeskDiveTool,
  mapDeskDiveRpcError,
  parseDeskDiveNotification,
  type DeskDiveNotification,
  type DeskDiveTool,
  type DeskDiveToolResult
} from './deskdive-mcp-types'
import {
  deskDiveConfirmationError,
  mapDeskDiveNotificationError,
  mapDeskDiveToolError
} from './deskdive-tool-errors'

type Pending = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
  timeoutMs: number
  toolName?: string
  discarded?: boolean
  onNotification?: (notification: DeskDiveNotification) => RuntimeClientError | null
}

const DEFAULT_REQUEST_TIMEOUT_MS = 60_000
const REQUIRED_TOOLS = [
  'desktop_observe',
  'desktop_act',
  'session_status',
  'session_resume',
  'session_stop'
] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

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
    const childPid = child.pid
    reportComputerSidecarChildProcess('spawned', childPid)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => this.onStdout(chunk))
    child.stderr.on('data', (chunk: string) => {
      this.stderrTail = `${this.stderrTail}${chunk}`.slice(-4_000)
    })
    child.on('error', (error: Error) => this.failAll(error))
    child.on('exit', (code, signal) => {
      reportComputerSidecarChildProcess('exited', childPid)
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
    try {
      return await this.initialize()
    } catch (error) {
      await this.close().catch(() => {})
      throw error
    }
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
      await this.close()
      throw new RuntimeClientError(
        'provider_incompatible',
        `DeskDive MCP server is missing required tools: ${missing.join(', ')}`
      )
    }
    return tools
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    options: { timeoutMs?: number } = {}
  ): Promise<DeskDiveToolResult> {
    const notifications: DeskDiveNotification[] = []
    const result = await this.request(
      'tools/call',
      { name, arguments: args },
      options.timeoutMs,
      (notification) => {
        notifications.push(notification)
        return mapDeskDiveNotificationError(notification)
      },
      name
    )
    const toolResult = buildDeskDiveToolResult(result, notifications)
    if (toolResult.isError) {
      throw mapDeskDiveToolError(toolResult)
    }
    const confirmation = deskDiveConfirmationError(toolResult)
    if (confirmation) {
      throw confirmation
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
    const childPid = child.pid
    await closeChildGracefully(child, {
      graceMs: Math.min(this.requestTimeoutMs, DEFAULT_CHILD_CLOSE_GRACE_MS),
      closeInput: () => child.stdin.end()
    })
    reportComputerSidecarChildProcess('exited', childPid)
  }

  private notify(method: string, params: unknown): void {
    const child = this.child
    if (!child || child.killed || !child.stdin.writable) {
      throw new RuntimeClientError('provider_unavailable', 'DeskDive MCP process is not running')
    }
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`)
  }

  private request(
    method: string,
    params: unknown,
    timeoutMs = this.requestTimeoutMs,
    onNotification?: (notification: DeskDiveNotification) => RuntimeClientError | null,
    toolName?: string
  ): Promise<unknown> {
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
      }, timeoutMs)
      this.pending.set(id, {
        resolve,
        reject,
        timer,
        timeoutMs,
        toolName,
        onNotification
      })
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
      const notification = parseDeskDiveNotification(raw)
      if (notification) {
        for (const [pendingId, pending] of this.pending) {
          if (pending.discarded) {
            continue
          }
          const earlyError = pending.onNotification?.(notification)
          if (earlyError) {
            clearTimeout(pending.timer)
            pending.discarded = true
            pending.reject(earlyError)
            const cleanup = setTimeout(() => {
              if (this.pending.get(pendingId) === pending) {
                this.pending.delete(pendingId)
              }
            }, pending.timeoutMs)
            cleanup.unref?.()
            pending.timer = cleanup
          }
        }
        continue
      }
      if (!isRecord(raw) || typeof raw.id !== 'number') {
        continue
      }
      const pending = this.pending.get(raw.id)
      if (!pending) {
        continue
      }
      clearTimeout(pending.timer)
      this.pending.delete(raw.id)
      if (pending.discarded) {
        if (process.send) {
          reportComputerDiagnostic(
            `Discarded a late DeskDive ${pending.toolName ?? 'tool'} response after confirmation was requested.`
          )
        }
        continue
      }
      if (isRecord(raw.error)) {
        pending.reject(
          mapDeskDiveRpcError({
            code: typeof raw.error.code === 'number' ? raw.error.code : undefined,
            message: typeof raw.error.message === 'string' ? raw.error.message : undefined
          })
        )
      } else {
        pending.resolve(raw.result)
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
