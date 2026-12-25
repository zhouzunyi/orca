import { describe, expect, it } from 'vitest'
import {
  buildDeskDiveActionArgs,
  buildDeskDiveObserveArgs,
  buildDeskDiveSnapshot,
  DESKDIVE_CAPABILITIES,
  extractDeskDiveActionResult,
  extractDeskDiveObservation,
  type DeskDiveActionState
} from './deskdive-mapping'
import { mapDeskDiveToolError } from './deskdive-mcp-client'

const state = (): DeskDiveActionState => ({
  envelope: {
    session_id: 'session-1',
    generation_id: 1,
    seq: 1,
    command_id: 'initial',
    scene_revision: 1,
    observation_id: 7
  },
  observationId: 7,
  lastWidth: 1000,
  lastHeight: 500,
  sequence: 0
})

describe('DeskDive capability matrix and mapping', () => {
  it('exposes only verified capabilities and keeps unsupported element actions unavailable', async () => {
    const caps = DESKDIVE_CAPABILITIES()
    expect(caps.provider).toBe('deskdive')
    expect(caps.supports.observation.screenshot).toBe(true)
    expect(caps.supports.observation.treeDiff).toBe(false)
    expect(caps.supports.actions.click).toBe(true)
    expect(caps.supports.actions.setValue).toBe(false)
    expect(caps.supports.actions.performAction).toBe(false)
    expect(caps.supports.apps.list).toBe(false)
    expect(caps.supports.windows.list).toBe(false)
    expect(caps.supports.input?.background).toBe(false)
    expect(() => buildDeskDiveActionArgs('click', { elementIndex: 1 }, state())).toThrow(
      /element targets/
    )
  })

  it('maps observation image and envelope without fabricating an accessibility tree or indexes', () => {
    const observation = extractDeskDiveObservation({
      content: [{ type: 'image', data: 'abc', mimeType: 'image/jpeg' }],
      structuredContent: {
        observation_id: 12,
        width: 1920,
        height: 1080,
        envelope: {
          session_id: 's',
          generation_id: 1,
          seq: 2,
          command_id: 'c',
          scene_revision: 1,
          observation_id: 12
        }
      }
    })
    expect(observation.observationId).toBe(12)
    expect(observation.screenshot?.data).toBe('abc')
    expect(observation.envelope?.session_id).toBe('s')
    const snapshot = buildDeskDiveSnapshot(observation)
    expect(snapshot.snapshot.treeText).toBe('')
    expect(snapshot.snapshot.elementCount).toBe(0)
    expect(snapshot.snapshot.focusedElementId).toBeNull()
    expect(snapshot.snapshot.window.width).toBe(1920)
  })

  it('normalizes coordinate click and key actions and fails when envelope is missing', () => {
    const click = buildDeskDiveActionArgs(
      'click',
      { x: 500, y: 250, mouseButton: 'right', clickCount: 2 },
      state()
    )
    expect(click.action).toEqual({
      click: { target: { point: { x: 0.5, y: 0.5 } }, button: 'right', count: 2 }
    })
    expect((click.envelope as Record<string, unknown>).seq).toBe(2)
    expect(click.return_observation).toBe(true)
    const key = buildDeskDiveActionArgs('hotkey', { key: 'CmdOrCtrl+A' }, state())
    expect(key.action).toEqual({ key: { chord: ['Control', 'A'] } })
    const missingEnvelope = state()
    missingEnvelope.envelope = null
    expect(() => buildDeskDiveActionArgs('click', { x: 1, y: 1 }, missingEnvelope)).toThrow(
      /envelope/
    )
    expect(buildDeskDiveObserveArgs({ screenshotMaxEdge: 800 })).toEqual({ max_size: [800, 800] })
  })

  it('maps tool errors to confirmation and capability errors and normalizes unverified action results', () => {
    expect(
      mapDeskDiveToolError({
        isError: true,
        content: [{ type: 'text', text: 'StepConfirm requires local confirmation' }]
      }).code
    ).toBe('confirmation_required')
    expect(
      mapDeskDiveToolError({
        isError: true,
        content: [{ type: 'text', text: 'local review denied' }]
      }).code
    ).toBe('confirmation_denied')
    expect(
      mapDeskDiveToolError({
        isError: true,
        content: [{ type: 'text', text: 'unsupported action' }]
      }).code
    ).toBe('unsupported_capability')
    const action = extractDeskDiveActionResult(
      {
        content: [{ type: 'image', data: 'img', mimeType: 'image/jpeg' }],
        structuredContent: { observation_id: 13, width: 800, height: 600 }
      },
      null
    )
    expect(action.action?.verification).toEqual({ state: 'unverified', reason: 'synthetic_input' })
    expect(action.action?.delivery).toBe('foreground')
  })
})
