import {
  DEFAULT_COMPUTER_PROVIDER_CONFIG,
  type ComputerProviderConfig
} from '../../shared/computer/computer-provider-types'
import {
  ComputerProviderRegistry,
  type ComputerProviderDescriptor
} from './computer-provider-registry'
import { DeskDiveProviderClient } from './deskdive/deskdive-provider-client'
import { MacOSNativeProviderClient } from './macos-native/macos-native-provider-client'
import { shouldUseMacOSNativeProvider } from './macos-native/macos-native-provider-availability'
import {
  DesktopScriptProviderClient,
  shouldUseDesktopScriptProvider
} from './desktop-script/desktop-script-provider-client'

type ComputerProviderLifecycleDeps = {
  shouldUseMacOSNativeProvider: () => boolean
  createMacOSNativeProvider: () => MacOSNativeProviderClient
  shouldUseDesktopScriptProvider: () => boolean
  createDesktopScriptProvider: () => DesktopScriptProviderClient
  createDeskDiveProvider: (executablePath: string) => DeskDiveProviderClient
}

const defaultDeps: ComputerProviderLifecycleDeps = {
  shouldUseMacOSNativeProvider,
  createMacOSNativeProvider: () => new MacOSNativeProviderClient(),
  shouldUseDesktopScriptProvider,
  createDesktopScriptProvider: () => new DesktopScriptProviderClient(),
  createDeskDiveProvider: (executablePath) => new DeskDiveProviderClient(executablePath)
}

function createRegistry(deps: ComputerProviderLifecycleDeps): ComputerProviderRegistry {
  const descriptors: ComputerProviderDescriptor[] = [
    {
      id: 'macos-native',
      platforms: ['darwin'],
      isAvailable: () => deps.shouldUseMacOSNativeProvider(),
      create: () => deps.createMacOSNativeProvider()
    },
    {
      id: 'desktop-script',
      platforms: ['win32', 'linux'],
      isAvailable: () => deps.shouldUseDesktopScriptProvider(),
      create: () => deps.createDesktopScriptProvider()
    },
    {
      id: 'deskdive',
      platforms: ['win32'],
      isAvailable: (config) => Boolean(config.deskdiveExecutablePath),
      create: (config) =>
        config.deskdiveExecutablePath
          ? deps.createDeskDiveProvider(config.deskdiveExecutablePath)
          : null
    }
  ]
  return new ComputerProviderRegistry(descriptors)
}

export class ComputerProviderLifecycle {
  private readonly registry: ComputerProviderRegistry

  constructor(deps: ComputerProviderLifecycleDeps = defaultDeps) {
    this.registry = createRegistry(deps)
  }

  current(
    config: ComputerProviderConfig = DEFAULT_COMPUTER_PROVIDER_CONFIG,
    platform: NodeJS.Platform = process.platform
  ) {
    return this.registry.resolve(config, platform)?.provider ?? null
  }

  registryForTests(): ComputerProviderRegistry {
    return this.registry
  }

  shutdown(): Promise<void> {
    return this.registry.shutdown()
  }
}

const lifecycle = new ComputerProviderLifecycle()

export function currentComputerProvider(
  config: ComputerProviderConfig = DEFAULT_COMPUTER_PROVIDER_CONFIG
) {
  return lifecycle.current(config)
}

export function shutdownComputerProviders(): Promise<void> {
  return lifecycle.shutdown()
}
