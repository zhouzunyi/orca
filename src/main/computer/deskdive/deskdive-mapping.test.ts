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
import { extractDeskDiveSessionState, mapDeskDiveSessionStateError } from './deskdive-mcp-types'
import {
  classifyDeskDiveNotification,
  deskDiveConfirmationError,
  mapDeskDiveNotificationError,
  mapDeskDiveToolError
} from './deskdive-tool-errors'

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
    expect(click.envelope).toMatchObject({ seq: 2 })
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
        content: [{ type: 'text', text: 'Confirmation expired. The action was cancelled.' }]
      }).code
    ).toBe('confirmation_denied')
    expect(
      mapDeskDiveToolError({
        isError: true,
        content: [{ type: 'text', text: 'Review rejected (user)' }]
      }).code
    ).toBe('confirmation_denied')
    expect(
      mapDeskDiveToolError({
        isError: true,
        content: [{ type: 'text', text: 'Awaiting confirmation on the desktop' }]
      }).code
    ).toBe('confirmation_required')
    expect(
      mapDeskDiveToolError({
        isError: true,
        structuredContent: {
          status: 'awaiting_confirmation',
          review_id: 'review-1',
          message: 'Waiting for local review'
        }
      }).code
    ).toBe('confirmation_required')
    expect(
      mapDeskDiveToolError({
        isError: true,
        structuredContent: {
          status: 'review_rejected',
          review_id: 'review-1',
          message: 'Review was rejected'
        }
      }).code
    ).toBe('confirmation_denied')
    expect(
      mapDeskDiveToolError({
        isError: true,
        structuredContent: { confirmation_required: true },
        content: [],
        notifications: [
          {
            method: 'notifications/message',
            params: { event: 'confirmation_pending', review_id: 'review-2' }
          }
        ]
      }).code
    ).toBe('confirmation_required')
    expect(
      mapDeskDiveToolError({
        isError: true,
        structuredContent: { code: 'action_timeout' }
      }).code
    ).toBe('action_timeout')
    expect(
      mapDeskDiveToolError({
        isError: true,
        structuredContent: { state: 'protected_paused' }
      }).code
    ).toBe('permission_denied')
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

  it('maps confirmation fields, review ids and notification state changes on success and error results', () => {
    for (const status of ['awaiting_confirmation', 'review_active', 'pending']) {
      const error = deskDiveConfirmationError({
        structuredContent: { status, review_id: 'review-1' }
      })
      expect(error?.code, status).toBe('confirmation_required')
      expect(error?.message, status).toContain('review-1')
    }
    for (const status of ['pending', 'awaiting', 'required']) {
      expect(deskDiveConfirmationError({ structuredContent: { status } })?.code, status).toBe(
        'confirmation_required'
      )
    }
    expect(
      deskDiveConfirmationError({
        structuredContent: { status: 'review_rejected', review_id: 'review-1' }
      })?.code
    ).toBe('confirmation_denied')
    for (const status of ['completed', 'applied', 'applied_unverified', 'terminated', 'ready']) {
      expect(
        deskDiveConfirmationError({
          structuredContent: { status, review_id: 'review-1' }
        }),
        status
      ).toBeNull()
    }
    expect(
      deskDiveConfirmationError({
        structuredContent: { status: 'cancelled' }
      })?.code
    ).toBe('confirmation_denied')
    expect(
      deskDiveConfirmationError({
        content: [],
        notifications: [{ method: 'notifications/deskdive', params: { status: 'confirmed' } }]
      })
    ).toBeNull()
    expect(
      deskDiveConfirmationError({
        structuredContent: { status: 'review_active', review_id: 'review-1' },
        notifications: [{ method: 'notifications/deskdive', params: { status: 'confirmed' } }]
      })
    ).toBeNull()
    expect(
      mapDeskDiveToolError({
        structuredContent: { status: 'review_active', review_id: 'review-1' }
      }).code
    ).toBe('confirmation_required')
    expect(
      classifyDeskDiveNotification({
        method: 'notifications/message',
        params: { state: 'review_active' }
      })
    ).toBe('required')
    expect(
      classifyDeskDiveNotification({
        method: 'notifications/message',
        params: { state: 'confirmation_denied' }
      })
    ).toBe('denied')
    expect(
      classifyDeskDiveNotification({
        method: 'notifications/message',
        params: { status: 'confirmed' }
      })
    ).toBe('resolved')
    expect(
      mapDeskDiveNotificationError({
        method: 'notifications/message',
        params: { status: 'awaiting_confirmation' }
      })?.code
    ).toBe('confirmation_required')
    expect(
      mapDeskDiveNotificationError({
        method: 'notifications/message',
        params: { status: 'expired', review_id: 'r' }
      })?.code
    ).toBe('confirmation_denied')
  })

  it('parses session_status/session_resume results and maps paused, review and terminated states', () => {
    const ready = extractDeskDiveSessionState({
      structuredContent: {
        execution_epoch: 1,
        generation_id: 1,
        next_seq: 1,
        observation_id: null,
        review_id: null,
        scene_revision: 0,
        session_id: 'session-1',
        state: 'ready'
      }
    })
    expect(ready).toEqual({
      sessionId: 'session-1',
      state: 'ready',
      generationId: 1,
      executionEpoch: 1,
      observationId: null,
      reviewId: null,
      nextSeq: 1,
      sceneRevision: 0
    })
    expect(mapDeskDiveSessionStateError(ready)).toBeNull()
    expect(mapDeskDiveSessionStateError({ ...ready, state: 'review_active' })?.code).toBe(
      'confirmation_required'
    )
    expect(mapDeskDiveSessionStateError({ ...ready, state: 'protected_paused' })?.code).toBe(
      'permission_denied'
    )
    expect(mapDeskDiveSessionStateError({ ...ready, state: 'terminated' })?.code).toBe(
      'provider_unavailable'
    )
  })
})
