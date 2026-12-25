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

function errorTextFromResult(result: DeskDiveToolResult): string {
  const texts = (result.content ?? [])
    .map((item) => (typeof item.text === 'string' ? item.text : ''))
    .filter(Boolean)
  return texts.join('\n')
}

function normalizeToken(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
}

const DENIED_TOKEN =
  /(?:confirm|review|approval|permission).*(?:denied|rejected|cancelled|canceled|expired|withdrawn|refused)|(?:denied|rejected|cancelled|canceled|expired|withdrawn|refused).*(?:confirm|review|approval)|^(?:confirmation_)?(?:denied|rejected|cancelled|canceled|expired|withdrawn|refused)$/
const REQUIRED_TOKEN =
  /^(?:awaiting|pending|requires?|review|confirmation|permission).*(?:confirm|review|approval|pending)|^(?:confirm|review|approval).*(?:required|pending|needed|unavailable)|^permission_pending$/
const TIMEOUT_TOKEN = /^(?:action_)?timeout$|^timed_out$/
const UNSUPPORTED_TOKEN =
  /^(?:unsupported|not_supported|unsupported_capability|unsupported_action)$/
const GUIDE_TOKEN =
  /^(?:guide|guide_mode|protected_paused|paused|permission_denied|agent_permission_active|permission_active)$/
const INVALID_TOKEN = /^invalid_(?:argument|request|action|input)$/

const DENIED_TEXT =
  /(?:confirmation|review|approval)\s+(?:was\s+)?(?:denied|rejected|cancelled|canceled|expired|withdrawn|refused)|confirmation\s+(?:expired|cancelled|canceled)|review\s+(?:rejected|denied|expired|cancelled|canceled)|action\s+(?:was\s+)?cancelled before confirmation|rejected desktop tool call|review rejected/i
const REQUIRED_TEXT =
  /awaiting confirmation|requires?\s+(?:local\s+)?(?:confirmation|review|approval)|confirmation\s+(?:required|pending|needed)|step_?confirm|confirmation.*unavailable|unavailable on the active overlay/i
const TIMEOUT_TEXT = /timed out|timeout/i
const UNSUPPORTED_TEXT = /unsupported/i
const GUIDE_TEXT =
  /guide\b|desktop input disabled|paused after|session is currently (?:paused|protected_paused)/i

function collectStructuredTokens(
  value: unknown,
  tokens: string[],
  review: { hasReviewId: boolean; requiredFlag: boolean },
  depth = 0
): void {
  if (depth > 3 || !isRecord(value)) {
    return
  }
  for (const [key, entry] of Object.entries(value)) {
    const normalizedKey = normalizeToken(key)
    if (normalizedKey === 'review_id' && (typeof entry === 'string' || typeof entry === 'number')) {
      review.hasReviewId = true
    }
    if (
      entry === true &&
      (normalizedKey.includes('confirm') || normalizedKey.includes('review')) &&
      (normalizedKey.includes('required') ||
        normalizedKey.includes('pending') ||
        normalizedKey.includes('awaiting'))
    ) {
      review.requiredFlag = true
    }
    if (
      typeof entry === 'string' &&
      (/(?:status|state|code|reason|decision|verdict|kind|message)$/.test(normalizedKey) ||
        normalizedKey.includes('confirm') ||
        normalizedKey.includes('review'))
    ) {
      tokens.push(normalizeToken(entry))
    }
    if (isRecord(entry)) {
      collectStructuredTokens(entry, tokens, review, depth + 1)
    }
  }
}

function notificationSignals(result: DeskDiveToolResult): { denied: boolean; required: boolean } {
  let denied = false
  let required = false
  for (const notification of result.notifications ?? []) {
    const text = `${notification.method} ${JSON.stringify(notification.params ?? {})}`.toLowerCase()
    if (!/confirm|review|approval|awaiting/.test(text)) {
      continue
    }
    if (/denied|rejected|cancelled|canceled|expired|withdrawn|refused/.test(text)) {
      denied = true
    } else if (/pending|awaiting|required|active|requested/.test(text)) {
      required = true
    }
  }
  return { denied, required }
}

function errorMessage(
  result: DeskDiveToolResult,
  structured: Record<string, unknown> | null
): string {
  const text = errorTextFromResult(result)
  if (text) {
    return text
  }
  const message = structured?.message ?? structured?.error_message
  return typeof message === 'string' && message ? message : ''
}

export function mapDeskDiveToolError(result: DeskDiveToolResult): RuntimeClientError {
  const structured = getDeskDiveStructured(result)
  const tokens: string[] = []
  const review = { hasReviewId: false, requiredFlag: false }
  if (structured) {
    collectStructuredTokens(structured, tokens, review)
  }
  const text = errorMessage(result, structured)
  const lowerText = text.toLowerCase()
  const notifications = notificationSignals(result)

  const structuredDenied = tokens.some((token) => DENIED_TOKEN.test(token)) || notifications.denied
  const textDenied = DENIED_TEXT.test(lowerText)
  if (structuredDenied || textDenied) {
    return new RuntimeClientError(
      'confirmation_denied',
      text || 'DeskDive confirmation was denied or expired'
    )
  }
  const structuredRequired =
    review.requiredFlag ||
    review.hasReviewId ||
    tokens.some((token) => REQUIRED_TOKEN.test(token)) ||
    notifications.required
  if (structuredRequired || REQUIRED_TEXT.test(lowerText)) {
    return new RuntimeClientError(
      'confirmation_required',
      text || 'DeskDive requires local confirmation before this action'
    )
  }
  if (tokens.some((token) => TIMEOUT_TOKEN.test(token)) || TIMEOUT_TEXT.test(lowerText)) {
    return new RuntimeClientError('action_timeout', text || 'DeskDive action timed out')
  }
  if (tokens.some((token) => UNSUPPORTED_TOKEN.test(token)) || UNSUPPORTED_TEXT.test(lowerText)) {
    return new RuntimeClientError(
      'unsupported_capability',
      text || 'DeskDive does not support this action'
    )
  }
  if (tokens.some((token) => GUIDE_TOKEN.test(token)) || GUIDE_TEXT.test(lowerText)) {
    return new RuntimeClientError(
      'permission_denied',
      text || 'DeskDive desktop input is paused or blocked by guide mode'
    )
  }
  if (tokens.some((token) => INVALID_TOKEN.test(token))) {
    return new RuntimeClientError(
      'invalid_argument',
      text || 'DeskDive rejected the action arguments'
    )
  }
  return new RuntimeClientError('accessibility_error', text || 'DeskDive tool call failed')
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

export function mapDeskDiveSessionStateError(
  state: DeskDiveSessionState
): RuntimeClientError | null {
  const token = state.state ? normalizeToken(state.state) : ''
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
