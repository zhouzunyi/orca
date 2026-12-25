import { RuntimeClientError } from '../runtime-client-error'

export type JsonRpcResponse = {
  id?: number | string | null
  result?: unknown
  error?: { code?: number; message?: string; data?: unknown }
  method?: string
}

export type DeskDiveNotification = {
  method: string
  params?: unknown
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
  notifications?: DeskDiveNotification[]
}

export type DeskDiveSessionState = {
  sessionId: string | null
  state: string | null
  generationId: number | null
  executionEpoch: number | null
  observationId: number | null
  reviewId: string | null
  nextSeq: number | null
  sceneRevision: number | null
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isDeskDiveContentItem(
  value: unknown
): value is { type?: string; text?: string; data?: string; mimeType?: string } {
  return isRecord(value)
}

export function isDeskDiveTool(value: unknown): value is DeskDiveTool {
  return isRecord(value) && typeof value.name === 'string'
}

export function isJsonRpcResponse(value: unknown): value is JsonRpcResponse {
  if (!isRecord(value)) {
    return false
  }
  if (value.error !== undefined && !isRecord(value.error)) {
    return false
  }
  return true
}

export function buildDeskDiveToolResult(
  result: unknown,
  notifications: DeskDiveNotification[]
): DeskDiveToolResult {
  if (!isRecord(result)) {
    return { notifications }
  }
  return {
    content: Array.isArray(result.content)
      ? result.content.filter(isDeskDiveContentItem)
      : undefined,
    structuredContent: isRecord(result.structuredContent) ? result.structuredContent : undefined,
    isError: result.isError === true,
    envelope: isRecord(result.envelope) ? result.envelope : undefined,
    notifications
  }
}

export function parseDeskDiveNotification(value: unknown): DeskDiveNotification | null {
  if (!isRecord(value) || typeof value.method !== 'string') {
    return null
  }
  if (value.id !== undefined && value.id !== null) {
    return null
  }
  return { method: value.method, params: value.params }
}

function parseJsonObject(text: string | undefined): Record<string, unknown> | null {
  if (!text?.trim()) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(text)
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function getDeskDiveStructured(result: DeskDiveToolResult): Record<string, unknown> | null {
  if (result.structuredContent && isRecord(result.structuredContent)) {
    return result.structuredContent
  }
  for (const item of result.content ?? []) {
    if (item.type === 'text' && typeof item.text === 'string') {
      const parsed = parseJsonObject(item.text)
      if (parsed) {
        return parsed
      }
    }
  }
  return null
}

export function mapDeskDiveRpcError(error: {
  code?: number
  message?: string
}): RuntimeClientError {
  const message = error.message ?? 'DeskDive MCP request failed'
  if (error.code === -32601) {
    return new RuntimeClientError('unsupported_capability', message)
  }
  if (error.code === -32602) {
    return new RuntimeClientError('invalid_argument', message)
  }
  return new RuntimeClientError('accessibility_error', message)
}

export function extractDeskDiveSessionState(result: DeskDiveToolResult): DeskDiveSessionState {
  const structured = getDeskDiveStructured(result)
  const source = isRecord(structured?.session) ? structured.session : structured
  const readString = (key: string): string | null => {
    const value = source?.[key]
    return typeof value === 'string' && value ? value : null
  }
  const readNumber = (key: string): number | null => {
    const value = source?.[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : null
  }
  return {
    sessionId: readString('session_id'),
    state: readString('state') ?? readString('status'),
    generationId: readNumber('generation_id'),
    executionEpoch: readNumber('execution_epoch'),
    observationId: readNumber('observation_id'),
    reviewId: readString('review_id'),
    nextSeq: readNumber('next_seq'),
    sceneRevision: readNumber('scene_revision')
  }
}

function normalizeStateToken(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
}

export function mapDeskDiveSessionStateError(
  state: DeskDiveSessionState
): RuntimeClientError | null {
  const token = state.state ? normalizeStateToken(state.state) : ''
  if (!token || ['ready', 'idle', 'active', 'running', 'listening'].includes(token)) {
    return null
  }
  if (token.includes('review')) {
    return new RuntimeClientError(
      'confirmation_required',
      'DeskDive has a pending local review; confirm or resolve it on the desktop.'
    )
  }
  if (token.includes('permission') || token.includes('pause') || token.includes('protected')) {
    return new RuntimeClientError(
      'permission_denied',
      `DeskDive local control is ${state.state}; resume it on the desktop before retrying.`
    )
  }
  if (token === 'stopping' || token === 'terminated' || token === 'stopped') {
    return new RuntimeClientError(
      'provider_unavailable',
      `DeskDive session is ${state.state}; retry after a fresh observation.`
    )
  }
  return null
}
