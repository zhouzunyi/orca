import { describe, expect, it } from 'vitest'
import { ORCHESTRATION_PERSON_APPROVALS_CLIENT_CAPABILITY } from '../../../../../shared/orchestration/orchestration-runtime-capabilities'
import {
  assertComputerProviderAdminCaller,
  isComputerProviderAdminCaller,
  type ComputerProviderAdminContext
} from './computer-provider-admin'

const paired = { kind: 'runtime-paired', grants: [] } as const
const personCapabilities = [ORCHESTRATION_PERSON_APPROVALS_CLIENT_CAPABILITY]

function context(overrides: Partial<ComputerProviderAdminContext>): ComputerProviderAdminContext {
  return { ...overrides }
}

describe('computer provider admin caller policy', () => {
  it('allows the local desktop and a non-browser paired desktop person', () => {
    expect(
      isComputerProviderAdminCaller(
        context({
          caller: { kind: 'desktop' },
          callerScope: { kind: 'owner' }
        })
      )
    ).toBe(true)
    expect(
      isComputerProviderAdminCaller(
        context({
          caller: { kind: 'paired-device', deviceId: 'desktop-1' },
          callerScope: paired,
          clientCapabilities: personCapabilities
        })
      )
    ).toBe(true)
  })

  it('refuses browser, mobile, agent, plugin, bot-share and remote callers', () => {
    const refused: Record<string, ComputerProviderAdminContext> = {
      'paired browser': context({
        caller: { kind: 'paired-device', deviceId: 'browser-1' },
        callerScope: { ...paired, browser: true },
        clientCapabilities: personCapabilities
      }),
      'desktop caller marked browser': context({
        caller: { kind: 'desktop' },
        callerScope: { ...paired, browser: true },
        clientCapabilities: personCapabilities
      }),
      phone: context({
        caller: { kind: 'paired-device', deviceId: 'phone-1' },
        callerScope: { kind: 'mobile' },
        clientKind: 'mobile',
        clientCapabilities: personCapabilities
      }),
      'local CLI agent': context({ caller: { kind: 'local-cli' } }),
      'paired CLI agent': context({
        caller: { kind: 'paired-device', deviceId: 'desktop-1', agent: true },
        callerScope: paired,
        clientCapabilities: personCapabilities
      }),
      plugin: context({
        caller: { kind: 'desktop' },
        callerScope: { kind: 'owner' },
        plugin: { key: 'test', name: 'Test' }
      }),
      'remote paired client without a person claim': context({
        caller: { kind: 'paired-device', deviceId: 'remote-1' },
        callerScope: paired
      }),
      'shared bot teammate': context({
        caller: { kind: 'paired-device', deviceId: 'teammate-1' },
        callerScope: { kind: 'bot-share', botId: 'b', accountId: 'a', workspaceTier: true },
        clientCapabilities: personCapabilities
      }),
      'paired client with no established caller': context({
        callerScope: paired,
        clientCapabilities: personCapabilities
      })
    }
    for (const [who, candidate] of Object.entries(refused)) {
      expect(isComputerProviderAdminCaller(candidate), who).toBe(false)
      expect(() => assertComputerProviderAdminCaller(candidate), who).toThrow(/desktop/)
    }
  })
})
