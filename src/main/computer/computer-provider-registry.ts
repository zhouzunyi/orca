import type {
  ComputerProviderConfig,
  ComputerProviderId
} from '../../shared/computer/computer-provider-types'
import { RuntimeClientError } from './runtime-client-error'
import type { ComputerProvider } from './computer-provider'

export type ComputerProviderDescriptor = {
  id: ComputerProviderId
  platforms: readonly NodeJS.Platform[]
  create: (config: ComputerProviderConfig) => ComputerProvider | null
  isAvailable?: (config: ComputerProviderConfig, platform: NodeJS.Platform) => boolean
}

export type ResolvedComputerProvider = {
  id: ComputerProviderId
  provider: ComputerProvider
}

export class ComputerProviderRegistry {
  private readonly providers = new Map<ComputerProviderId, ComputerProvider>()

  constructor(private readonly descriptors: readonly ComputerProviderDescriptor[]) {}

  resolve(
    config: ComputerProviderConfig,
    platform: NodeJS.Platform = process.platform
  ): ResolvedComputerProvider | null {
    const preference = config.computerUseProvider
    if (preference === 'deskdive') {
      if (platform !== 'win32') {
        throw new RuntimeClientError(
          'unsupported_capability',
          'DeskDive optional provider is only supported on Windows'
        )
      }
      if (!config.deskdiveExecutablePath) {
        throw new RuntimeClientError(
          'provider_not_configured',
          'DeskDive executable path is not configured; open Settings → Computer Use to install DeskDive.'
        )
      }
      const descriptor = this.descriptors.find((entry) => entry.id === 'deskdive')
      if (!descriptor || !descriptor.platforms.includes(platform)) {
        throw new RuntimeClientError(
          'unsupported_capability',
          'DeskDive provider is not registered'
        )
      }
      const provider = this.getOrCreate(descriptor, config)
      if (!provider) {
        throw new RuntimeClientError('provider_unavailable', 'DeskDive provider is unavailable')
      }
      return { id: 'deskdive', provider }
    }

    if (preference !== 'auto') {
      const descriptor = this.descriptors.find((entry) => entry.id === preference)
      if (!descriptor || !descriptor.platforms.includes(platform)) {
        throw new RuntimeClientError(
          'unsupported_capability',
          `Provider ${preference} is not available on ${platform}`
        )
      }
      if (descriptor.isAvailable && !descriptor.isAvailable(config, platform)) {
        throw new RuntimeClientError(
          'provider_unavailable',
          `Provider ${preference} is unavailable on ${platform}`
        )
      }
      const provider = this.getOrCreate(descriptor, config)
      if (!provider) {
        return null
      }
      return { id: preference, provider }
    }

    for (const descriptor of this.descriptors) {
      if (descriptor.id === 'deskdive' || !descriptor.platforms.includes(platform)) {
        continue
      }
      if (descriptor.isAvailable && !descriptor.isAvailable(config, platform)) {
        continue
      }
      const provider = this.getOrCreate(descriptor, config)
      if (provider) {
        return { id: descriptor.id, provider }
      }
    }
    return null
  }

  getProvider(id: ComputerProviderId): ComputerProvider | null {
    return this.providers.get(id) ?? null
  }

  async shutdown(): Promise<void> {
    const providers = [...this.providers.values()]
    this.providers.clear()
    await Promise.allSettled(providers.map((provider) => Promise.resolve(provider.shutdown())))
  }

  private getOrCreate(
    descriptor: ComputerProviderDescriptor,
    config: ComputerProviderConfig
  ): ComputerProvider | null {
    const existing = this.providers.get(descriptor.id)
    if (existing) {
      return existing
    }
    const created = descriptor.create(config)
    if (created) {
      this.providers.set(descriptor.id, created)
    }
    return created
  }
}
