import { RuntimeClientError } from '../runtime-client-error'
import {
  getDeskDiveStructured,
  isRecord,
  type DeskDiveNotification,
  type DeskDiveToolResult
} from './deskdive-mcp-types'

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
  /^(?:pending|awaiting|required)$|(?:confirm|review|approval).*(?:required|pending|awaiting|active|needed|unavailable|requested)|(?:awaiting|pending|required|needs?).*(?:confirm|review|approval)|^(?:permission.*pending|pending.*permission|step_?confirm)$/
const RESOLVED_TOKEN =
  /^(?:confirmed|approved|completed|applied|applied_unverified|resolved|continued|resumed|ready|idle|terminated|stopped|stopping|done|finished|success|succeeded)$/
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

export type DeskDiveConfirmationSignal = 'required' | 'denied' | 'resolved' | null

type StructuredReviewState = {
  hasReviewId: boolean
  reviewId: string | null
  requiredFlag: boolean
}

function emptyReviewState(): StructuredReviewState {
  return { hasReviewId: false, reviewId: null, requiredFlag: false }
}

function isReviewIdKey(normalizedKey: string): boolean {
  return (
    normalizedKey === 'review_id' ||
    normalizedKey === 'reviewid' ||
    (normalizedKey.includes('review') && normalizedKey.endsWith('_id'))
  )
}

function collectStructuredTokens(
  value: unknown,
  tokens: string[],
  review: StructuredReviewState,
  depth = 0
): void {
  if (depth > 3 || !isRecord(value)) {
    return
  }
  for (const [key, entry] of Object.entries(value)) {
    const normalizedKey = normalizeToken(key)
    const reviewIdKey = isReviewIdKey(normalizedKey)
    if (
      reviewIdKey &&
      ((typeof entry === 'string' && entry.length > 0) || typeof entry === 'number')
    ) {
      review.hasReviewId = true
      review.reviewId = String(entry)
    }
    if (
      entry === true &&
      (normalizedKey.includes('confirm') || normalizedKey.includes('review')) &&
      (normalizedKey.includes('required') ||
        normalizedKey.includes('pending') ||
        normalizedKey.includes('awaiting') ||
        normalizedKey.includes('active'))
    ) {
      review.requiredFlag = true
    }
    if (
      typeof entry === 'string' &&
      !reviewIdKey &&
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

function notificationText(notification: DeskDiveNotification): string {
  return `${notification.method} ${JSON.stringify(notification.params ?? {})}`.toLowerCase()
}

export function classifyDeskDiveNotification(
  notification: DeskDiveNotification
): DeskDiveConfirmationSignal {
  const text = notificationText(notification)
  if (!/confirm|review|approval|awaiting/.test(text)) {
    return null
  }
  const tokens: string[] = []
  if (isRecord(notification.params)) {
    collectStructuredTokens(notification.params, tokens, emptyReviewState())
  }
  if (
    tokens.some((token) => DENIED_TOKEN.test(token)) ||
    /denied|rejected|cancelled|canceled|expired|withdrawn|refused/.test(text)
  ) {
    return 'denied'
  }
  if (
    tokens.some((token) => RESOLVED_TOKEN.test(token)) ||
    /confirmed|approved|resolved|continued|resumed|completed/.test(text)
  ) {
    return 'resolved'
  }
  if (
    tokens.some((token) => REQUIRED_TOKEN.test(token)) ||
    /pending|awaiting|required|active|requested/.test(text)
  ) {
    return 'required'
  }
  return null
}

export function mapDeskDiveNotificationError(
  notification: DeskDiveNotification
): RuntimeClientError | null {
  const signal = classifyDeskDiveNotification(notification)
  if (signal === 'denied') {
    return new RuntimeClientError(
      'confirmation_denied',
      `DeskDive confirmation was denied or expired: ${notificationText(notification)}`
    )
  }
  if (signal === 'required') {
    return new RuntimeClientError(
      'confirmation_required',
      `DeskDive is waiting for local confirmation: ${notificationText(notification)}`
    )
  }
  return null
}

function latestNotificationSignal(result: DeskDiveToolResult): DeskDiveConfirmationSignal {
  let state: DeskDiveConfirmationSignal = null
  for (const notification of result.notifications ?? []) {
    const next = classifyDeskDiveNotification(notification)
    if (next) {
      state = next
    }
  }
  return state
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

type AnalyzedResult = {
  denied: boolean
  required: boolean
  reviewId: string | null
  tokens: string[]
  text: string
}

function analyzeResult(result: DeskDiveToolResult): AnalyzedResult {
  const structured = getDeskDiveStructured(result)
  const tokens: string[] = []
  const review = emptyReviewState()
  if (structured) {
    collectStructuredTokens(structured, tokens, review)
  }
  const text = errorMessage(result, structured)
  const lowerText = text.toLowerCase()
  const notification = latestNotificationSignal(result)
  const tokenDenied = tokens.some((token) => DENIED_TOKEN.test(token))
  const tokenRequired = review.requiredFlag || tokens.some((token) => REQUIRED_TOKEN.test(token))
  const tokenResolved = tokens.some((token) => RESOLVED_TOKEN.test(token))
  const notificationResolved = notification === 'resolved'
  const notificationDenied = notification === 'denied'
  const notificationRequired = notification === 'required'
  const hasStructuredReviewState =
    review.hasReviewId || tokenDenied || tokenRequired || tokenResolved
  const denied =
    tokenDenied ||
    notificationDenied ||
    (!tokenResolved && !notificationResolved && DENIED_TEXT.test(lowerText))
  const structuredRequired =
    tokenRequired || (review.hasReviewId && !tokenResolved && !notificationResolved)
  const required =
    !denied &&
    !notificationResolved &&
    (notificationRequired ||
      structuredRequired ||
      (!hasStructuredReviewState && REQUIRED_TEXT.test(lowerText)))
  return { denied, required, reviewId: review.reviewId, tokens, text }
}

function confirmationRequiredMessage(analyzed: AnalyzedResult): string {
  const base = analyzed.text || 'DeskDive requires local confirmation before this action'
  if (!analyzed.reviewId || base.includes(analyzed.reviewId)) {
    return base
  }
  return `${base} (review_id: ${analyzed.reviewId})`
}

function confirmationDeniedMessage(analyzed: AnalyzedResult): string {
  const base = analyzed.text || 'DeskDive confirmation was denied or expired'
  if (!analyzed.reviewId || base.includes(analyzed.reviewId)) {
    return base
  }
  return `${base} (review_id: ${analyzed.reviewId})`
}

export function deskDiveConfirmationError(result: DeskDiveToolResult): RuntimeClientError | null {
  const analyzed = analyzeResult(result)
  if (analyzed.denied) {
    return new RuntimeClientError('confirmation_denied', confirmationDeniedMessage(analyzed))
  }
  if (analyzed.required) {
    return new RuntimeClientError('confirmation_required', confirmationRequiredMessage(analyzed))
  }
  return null
}

export function mapDeskDiveToolError(result: DeskDiveToolResult): RuntimeClientError {
  const analyzed = analyzeResult(result)
  const { tokens, text } = analyzed
  const lowerText = text.toLowerCase()
  if (analyzed.denied) {
    return new RuntimeClientError('confirmation_denied', confirmationDeniedMessage(analyzed))
  }
  if (analyzed.required) {
    return new RuntimeClientError('confirmation_required', confirmationRequiredMessage(analyzed))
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
