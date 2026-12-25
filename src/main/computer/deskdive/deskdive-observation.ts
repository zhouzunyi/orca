import type {
  ComputerProviderCapabilities,
  ComputerScreenshotData,
  ComputerScreenshotStatus,
  ComputerSnapshotData,
  ComputerSnapshotResult
} from '../../../shared/computer/computer-use-runtime-types'
import { DESKDIVE_SUPPORTED_VERSION } from '../../../shared/computer/computer-provider-types'
import type { DeskDiveToolResult } from './deskdive-mcp-client'

export const DESKDIVE_CAPABILITIES = (
  version = DESKDIVE_SUPPORTED_VERSION
): ComputerProviderCapabilities => ({
  platform: 'win32',
  provider: 'deskdive',
  providerVersion: version,
  protocolVersion: 1,
  supports: {
    apps: { list: false, bundleIds: false, pids: false, launch: false },
    windows: {
      list: false,
      targetById: false,
      targetByIndex: false,
      focus: false,
      moveResize: false
    },
    observation: {
      screenshot: true,
      annotatedScreenshot: false,
      elementFrames: false,
      ocr: false,
      treeDiff: false,
      disabledState: false
    },
    actions: {
      click: true,
      typeText: true,
      typeTextElement: false,
      pressKey: true,
      hotkey: true,
      pasteText: true,
      scroll: true,
      drag: true,
      setValue: false,
      performAction: false
    },
    surfaces: { menus: false, dialogs: false, dock: false, menubar: false },
    input: { background: false }
  }
})

export type DeskDiveObservation = {
  observationId: number | null
  envelope: Record<string, unknown> | null
  width: number
  height: number
  screenshot: ComputerScreenshotData | null
  screenshotStatus: ComputerScreenshotStatus
  structured: Record<string, unknown> | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseJsonFromText(text: string | undefined): Record<string, unknown> | null {
  if (!text?.trim()) {
    return null
  }
  try {
    const parsed = JSON.parse(text) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    // Text is human-readable output, not JSON.
  }
  return null
}

export function getDeskDiveStructured(result: DeskDiveToolResult): Record<string, unknown> | null {
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent
  }
  for (const item of result.content ?? []) {
    if (item.type === 'text' && typeof item.text === 'string') {
      const parsed = parseJsonFromText(item.text)
      if (parsed) {
        return parsed
      }
    }
  }
  return null
}

function findEnvelope(result: DeskDiveToolResult): Record<string, unknown> | null {
  const direct = result.envelope ?? getDeskDiveStructured(result)?.envelope
  if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
    return direct as Record<string, unknown>
  }
  const structured = getDeskDiveStructured(result)
  if (
    structured &&
    typeof structured.session_id === 'string' &&
    typeof structured.generation_id === 'number' &&
    typeof structured.seq === 'number' &&
    typeof structured.scene_revision === 'number'
  ) {
    return {
      session_id: structured.session_id,
      generation_id: structured.generation_id,
      seq: structured.seq,
      command_id: typeof structured.command_id === 'string' ? structured.command_id : undefined,
      scene_revision: structured.scene_revision,
      observation_id:
        typeof structured.observation_id === 'number' || structured.observation_id === null
          ? structured.observation_id
          : null
    }
  }
  return null
}

function readDimension(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0
}

export function extractDeskDiveObservation(
  result: DeskDiveToolResult,
  options: { noScreenshot?: boolean; observationIdFallback?: number } = {}
): DeskDiveObservation {
  const structured = getDeskDiveStructured(result)
  const image = (result.content ?? []).find(
    (item) => item.type === 'image' && typeof item.data === 'string'
  )
  const envelope = findEnvelope(result)
  const imageInfo = isRecord(structured?.image) ? structured.image : null
  const width = readDimension(structured?.width ?? structured?.image_width ?? imageInfo?.width)
  const height = readDimension(structured?.height ?? structured?.image_height ?? imageInfo?.height)
  const observationId =
    typeof structured?.observation_id === 'number'
      ? structured.observation_id
      : typeof structured?.observationId === 'number'
        ? structured.observationId
        : null
  let screenshot: ComputerScreenshotData | null = null
  let screenshotStatus: ComputerScreenshotStatus = {
    state: 'skipped',
    reason: 'no_screenshot_flag'
  }
  if (!options.noScreenshot) {
    if (image?.data) {
      const format = image.mimeType?.includes('png') ? 'png' : 'jpeg'
      screenshot = { data: image.data, format, width, height, scale: 1 }
      screenshotStatus = { state: 'captured' }
    } else {
      screenshotStatus = {
        state: 'failed',
        code: 'screenshot_failed',
        message: 'DeskDive observation did not include an image.'
      }
    }
  }
  return {
    observationId: observationId ?? options.observationIdFallback ?? null,
    envelope,
    width,
    height,
    screenshot,
    screenshotStatus,
    structured
  }
}

export function buildDeskDiveSnapshot(
  observation: DeskDiveObservation,
  appHint = 'Desktop'
): ComputerSnapshotResult {
  const id = `deskdive-${observation.observationId ?? Date.now()}`
  const snapshot: ComputerSnapshotData = {
    id,
    app: { name: appHint || 'Desktop', bundleId: null, pid: 0 },
    window: {
      id: null,
      index: null,
      title: appHint || 'Desktop',
      x: 0,
      y: 0,
      width: observation.width,
      height: observation.height,
      isMinimized: false,
      isOffscreen: false,
      screenIndex: null
    },
    coordinateSpace: 'window',
    treeText: '',
    elementCount: 0,
    focusedElementId: null
  }
  return {
    snapshot,
    screenshot: observation.screenshot,
    screenshotStatus: observation.screenshotStatus
  }
}

export function buildDeskDiveObserveArgs(params: Record<string, unknown>): Record<string, unknown> {
  const args: Record<string, unknown> = {}
  const maxEdge =
    typeof params.screenshotMaxEdge === 'number' && params.screenshotMaxEdge > 0
      ? Math.max(1, Math.round(params.screenshotMaxEdge))
      : typeof params.screenshotScale === 'number' && params.screenshotScale > 0
        ? Math.max(1, Math.round(1 / params.screenshotScale))
        : null
  if (maxEdge) {
    args.max_size = [maxEdge, maxEdge]
  }
  return args
}
