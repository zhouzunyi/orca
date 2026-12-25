import { describe, expect, it } from 'vitest'
import {
  DEFAULT_COMPUTER_PROVIDER_CONFIG,
  type ComputerProviderConfig
} from '../../shared/computer/computer-provider-types'
import {
  ComputerProviderRegistry,
  type ComputerProviderDescriptor
} from './computer-provider-registry'
import type { ComputerProvider } from './computer-provider'
import { RuntimeClientError } from './runtime-client-error'

function providerStub(): ComputerProvider {
  return {
    capabilities: async () => {
      throw new Error('unused')
    },
    listApps: async () => {
      throw new Error('unused')
    },
    launchApp: async () => {
      throw new Error('unused')
    },
    listWindows: async () => {
      throw new Error('unused')
    },
    snapshot: async () => {
      throw new Error('unused')
    },
    action: async () => {
      throw new Error('unused')
    },
    shutdown: () => {}
  }
}

function config(overrides: Partial<ComputerProviderConfig> = {}): ComputerProviderConfig {
  return { ...DEFAULT_COMPUTER_PROVIDER_CONFIG, ...overrides }
}

describe('ComputerProviderRegistry', () => {
  it('keeps the built-in auto order: macOS native first, then desktop-script', () => {
    const native = providerStub()
    const desktop = providerStub()
    const registry = new ComputerProviderRegistry([
      { id: 'desktop-script', platforms: ['win32', 'linux'], create: () => desktop },
      {
        id: 'macos-native',
        platforms: ['darwin'],
        isAvailable: () => true,
        create: () => native
      }
    ] satisfies ComputerProviderDescriptor[])
    expect(registry.resolve(config(), 'darwin')).toEqual({ id: 'macos-native', provider: native })
    expect(registry.resolve(config(), 'win32')).toEqual({ id: 'desktop-script', provider: desktop })
    expect(registry.resolve(config(), 'linux')).toEqual({ id: 'desktop-script', provider: desktop })
  })

  it('falls back to desktop-script on macOS when the native helper is unavailable', () => {
    const desktop = providerStub()
    const registry = new ComputerProviderRegistry([
      {
        id: 'macos-native',
        platforms: ['darwin'],
        isAvailable: () => false,
        create: () => providerStub()
      },
      { id: 'desktop-script', platforms: ['darwin'], create: () => desktop }
    ])
    expect(registry.resolve(config(), 'darwin')).toEqual({
      id: 'desktop-script',
      provider: desktop
    })
  })

  it('reuses one active provider instance until shutdown', () => {
    let created = 0
    const provider = providerStub()
    const registry = new ComputerProviderRegistry([
      {
        id: 'desktop-script',
        platforms: ['win32'],
        create: () => {
          created += 1
          return provider
        }
      }
    ])
    expect(registry.resolve(config(), 'win32')?.provider).toBe(provider)
    expect(registry.resolve(config(), 'win32')?.provider).toBe(provider)
    expect(created).toBe(1)
    registry.shutdown()
    expect(registry.getProvider('desktop-script')).toBeNull()
  })

  it('accepts explicit DeskDive only on Windows with a configured executable path', () => {
    const deskdive = providerStub()
    const registry = new ComputerProviderRegistry([
      {
        id: 'deskdive',
        platforms: ['win32'],
        create: () => deskdive
      }
    ])
    const enabled = config({
      computerUseProvider: 'deskdive',
      deskdiveExecutablePath: 'C:\\DeskDive\\deskdive.exe'
    })
    expect(registry.resolve(enabled, 'win32')).toEqual({ id: 'deskdive', provider: deskdive })
    expect(() => registry.resolve(enabled, 'linux')).toThrowError(RuntimeClientError)
    expect(() =>
      registry.resolve(config({ computerUseProvider: 'deskdive' }), 'win32')
    ).toThrowError(/not configured/)
  })

  it('never silently falls back to the built-in provider when DeskDive is explicitly selected and unavailable', () => {
    const registry = new ComputerProviderRegistry([
      { id: 'desktop-script', platforms: ['win32'], create: () => providerStub() },
      { id: 'deskdive', platforms: ['win32'], isAvailable: () => false, create: () => null }
    ])
    expect(() =>
      registry.resolve(
        config({ computerUseProvider: 'deskdive', deskdiveExecutablePath: 'C:\\missing.exe' }),
        'win32'
      )
    ).toThrowError(RuntimeClientError)
  })

  it('refuses an explicitly selected built-in provider that is unavailable instead of returning null', () => {
    const registry = new ComputerProviderRegistry([
      {
        id: 'macos-native',
        platforms: ['darwin'],
        isAvailable: () => false,
        create: () => providerStub()
      },
      { id: 'desktop-script', platforms: ['darwin'], create: () => providerStub() }
    ])
    expect(() =>
      registry.resolve(config({ computerUseProvider: 'macos-native' }), 'darwin')
    ).toThrowError(/unavailable/)
  })

  it('keeps DeskDive out of the default auto order', () => {
    const desktop = providerStub()
    const registry = new ComputerProviderRegistry([
      { id: 'desktop-script', platforms: ['win32'], create: () => desktop },
      {
        id: 'deskdive',
        platforms: ['win32'],
        create: () => providerStub()
      }
    ])
    expect(registry.resolve(config(), 'win32')?.id).toBe('desktop-script')
  })
})
