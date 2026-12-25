import { randomUUID } from 'node:crypto'
import type {
  ComputerActionResult,
  ComputerSnapshotResult
} from '../../../shared/computer/computer-use-runtime-types'
import { RuntimeClientError } from '../runtime-client-error'
import type { DeskDiveToolResult } from './deskdive-mcp-client'
import { buildDeskDiveSnapshot, extractDeskDiveObservation } from './deskdive-observation'

export * from './deskdive-observation'

export type DeskDiveActionState = {
  envelope: Record<string, unknown> | null
  observationId: number | null
  lastWidth: number
  lastHeight: number
  sequence: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requireCoordinate(value: unknown, axis: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RuntimeClientError('invalid_argument', `DeskDive action requires numeric ${axis}`)
  }
  return value
}

function normalizePoint(
  x: unknown,
  y: unknown,
  state: DeskDiveActionState
): { x: number; y: number } {
  const px = requireCoordinate(x, 'x')
  const py = requireCoordinate(y, 'y')
  const width = state.lastWidth > 0 ? state.lastWidth : 0
  const height = state.lastHeight > 0 ? state.lastHeight : 0
  if (width <= 0 || height <= 0) {
    throw new RuntimeClientError(
      'unsupported_capability',
      'DeskDive requires a fresh observation with dimensions before coordinate actions'
    )
  }
  return {
    x: Math.max(0, Math.min(1, px / width)),
    y: Math.max(0, Math.min(1, py / height))
  }
}

function buildEnvelope(state: DeskDiveActionState): Record<string, unknown> {
  const base = state.envelope
  if (!base || typeof base.session_id !== 'string') {
    throw new RuntimeClientError(
      'provider_incompatible',
      'DeskDive observation did not return a session envelope; refresh observation before acting.'
    )
  }
  const seq = (typeof base.seq === 'number' ? base.seq : state.sequence) + 1
  state.sequence = seq
  return {
    ...base,
    seq,
    command_id: randomUUID(),
    observation_id: state.observationId
  }
}

function keyChord(params: Record<string, unknown>): string[] {
  const raw = typeof params.key === 'string' ? params.key : ''
  if (!raw) {
    throw new RuntimeClientError('invalid_argument', 'DeskDive key action requires key')
  }
  const parts = raw
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean)
  return parts.map((part) => {
    const lower = part.toLowerCase()
    if (lower === 'cmdorctrl' || lower === 'ctrl' || lower === 'control') {
      return 'Control'
    }
    if (lower === 'cmd' || lower === 'meta' || lower === 'command') {
      return 'Meta'
    }
    if (lower === 'alt' || lower === 'option') {
      return 'Alt'
    }
    if (lower === 'shift') {
      return 'Shift'
    }
    return part
  })
}

export function buildDeskDiveActionArgs(
  method:
    | 'click'
    | 'performSecondaryAction'
    | 'scroll'
    | 'drag'
    | 'typeText'
    | 'pressKey'
    | 'hotkey'
    | 'pasteText'
    | 'setValue',
  params: Record<string, unknown>,
  state: DeskDiveActionState
): Record<string, unknown> {
  if (
    params.elementIndex !== undefined ||
    params.fromElementIndex !== undefined ||
    params.toElementIndex !== undefined
  ) {
    throw new RuntimeClientError(
      'unsupported_capability',
      'DeskDive does not support accessibility element targets; use coordinates from a fresh observation.'
    )
  }
  const envelope = buildEnvelope(state)
  let action: Record<string, unknown>
  switch (method) {
    case 'click': {
      const point = normalizePoint(params.x, params.y, state)
      const button =
        params.mouseButton === 'right' || params.mouseButton === 'middle'
          ? params.mouseButton
          : 'left'
      const count =
        typeof params.clickCount === 'number' && params.clickCount > 0
          ? Math.round(params.clickCount)
          : 1
      action = { click: { target: { point }, button, count } }
      break
    }
    case 'drag': {
      const from = normalizePoint(params.fromX, params.fromY, state)
      const to = normalizePoint(params.toX, params.toY, state)
      action = { drag: { from: { point: from }, to: { point: to } } }
      break
    }
    case 'scroll': {
      const point = normalizePoint(params.x, params.y, state)
      const direction = typeof params.direction === 'string' ? params.direction : 'down'
      const pages = typeof params.pages === 'number' && params.pages > 0 ? params.pages : 1
      const magnitude = Math.max(1, Math.round(pages * 120))
      const delta = direction === 'up' || direction === 'left' ? -magnitude : magnitude
      action = { scroll: { target: { point }, delta } }
      break
    }
    case 'typeText':
    case 'pasteText': {
      if (typeof params.text !== 'string') {
        throw new RuntimeClientError('invalid_argument', 'DeskDive text action requires text')
      }
      action = { text: params.text }
      break
    }
    case 'pressKey':
    case 'hotkey': {
      action = { key: { chord: keyChord(params) } }
      break
    }
    case 'setValue':
    case 'performSecondaryAction':
    default:
      throw new RuntimeClientError(
        'unsupported_capability',
        `DeskDive provider does not support ${method}`
      )
  }
  return { action, envelope, post_action: 'automatic', return_observation: true }
}

export function extractDeskDiveActionResult(
  result: DeskDiveToolResult,
  previous: ComputerSnapshotResult | null
): ComputerActionResult {
  const observation = extractDeskDiveObservation(result, { noScreenshot: false })
  if (observation.screenshot || observation.observationId !== null || observation.structured) {
    const snapshot = buildDeskDiveSnapshot(observation)
    return {
      ...snapshot,
      action: {
        path: 'synthetic',
        actionName: 'deskdive',
        delivery: 'foreground',
        verification: { state: 'unverified', reason: 'synthetic_input' }
      }
    }
  }
  if (previous) {
    return {
      ...previous,
      action: {
        path: 'synthetic',
        actionName: 'deskdive',
        delivery: 'foreground',
        verification: { state: 'unverified', reason: 'provider_unavailable' }
      }
    }
  }
  throw new RuntimeClientError(
    'accessibility_error',
    'DeskDive action returned no observation or previous state to normalize.'
  )
}

export function validateDeskDiveEnvelopeState(state: DeskDiveActionState): void {
  if (!isRecord(state.envelope)) {
    throw new RuntimeClientError('provider_not_configured', 'DeskDive session is not initialized')
  }
}
