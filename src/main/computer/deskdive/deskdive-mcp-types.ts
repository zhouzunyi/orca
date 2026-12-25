import { RuntimeClientError } from '../runtime-client-error'

export type JsonRpcResponse = {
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
