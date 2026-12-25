import { computerProviderUnavailableMessage } from './computer-provider-unavailable-message'
import { currentComputerProvider, shutdownComputerProviders } from './computer-provider-lifecycle'
import { RuntimeClientError } from './runtime-client-error'
import { ComputerTreeBaselines } from './computer-snapshot-tree-diff'
import type { ComputerProviderCapabilities } from '../../shared/computer/computer-use-runtime-types'
import {
  COMPUTER_PROVIDER_CONFIG_ENV,
  parseComputerProviderConfigEnv
} from '../../shared/computer/computer-provider-types'
import { computerTypeTextTargetUnsupportedMessage } from '../../shared/computer/computer-use-type-text-target'
import { COMPUTER_SIDECAR_SHUTDOWN_METHOD } from './sidecar-transport/computer-sidecar-process-types'

type SidecarRequest = {
  id: number
  method: string
  params?: Record<string, unknown>
}

const SHUTDOWN_TIMEOUT_MS = 4_500
let shutdownPromise: Promise<void> | null = null

// Handle IPC disconnect too: Windows SIGTERM does not run JavaScript signal handlers.
process.once('disconnect', () => exitAfterShutdown(0))
process.once('SIGTERM', () => exitAfterShutdown(0))
process.once('SIGINT', () => exitAfterShutdown(130))
process.once('beforeExit', () => {
  void shutdownProviders()
})

const treeBaselines = new ComputerTreeBaselines()
const providerConfig = parseComputerProviderConfigEnv(process.env[COMPUTER_PROVIDER_CONFIG_ENV])

process.on('message', (message: unknown) => {
  void handleMessage(message)
})

async function handleMessage(message: unknown): Promise<void> {
  if (!isRequest(message)) {
    return
  }
  if (message.method === COMPUTER_SIDECAR_SHUTDOWN_METHOD) {
    await shutdownProviders()
    sendAndExit({ id: message.id, ok: true, result: null }, 0)
    return
  }

  try {
    const result = await dispatch(message.method, message.params ?? {})
    process.send?.({ id: message.id, ok: true, result })
  } catch (error) {
    const mapped = errorToResponse(error)
    process.send?.({ id: message.id, ok: false, error: mapped })
  }
}

function sendAndExit(message: unknown, code: number): void {
  const send = process.send?.bind(process)
  if (!send) {
    process.exit(code)
    return
  }
  try {
    send(message, () => process.exit(code))
  } catch {
    process.exit(code)
  }
}

function exitAfterShutdown(code: number): void {
  void shutdownProviders().finally(() => process.exit(code))
}

async function dispatch(method: string, params: Record<string, unknown>): Promise<unknown> {
  const provider = currentComputerProvider(providerConfig)
  if (!provider) {
    throw new RuntimeClientError(
      'unsupported_capability',
      computerProviderUnavailableMessage(process.platform)
    )
  }

  switch (method) {
    case 'capabilities': {
      return withTreeDiffCapability(await provider.capabilities())
    }
    case 'listApps': {
      return await provider.listApps()
    }
    case 'launchApp': {
      return await provider.launchApp(params)
    }
    case 'listWindows': {
      return await provider.listWindows(params)
    }
    case 'getAppState': {
      return treeBaselines.apply(params, await provider.snapshot(params))
    }
    case 'click': {
      return treeBaselines.apply(params, await provider.action('click', params))
    }
    case 'performSecondaryAction': {
      return treeBaselines.apply(params, await provider.action('performSecondaryAction', params))
    }
    case 'scroll': {
      return treeBaselines.apply(params, await provider.action('scroll', params))
    }
    case 'drag': {
      return treeBaselines.apply(params, await provider.action('drag', params))
    }
    case 'typeText': {
      if (params.elementIndex !== undefined) {
        const unsupported = computerTypeTextTargetUnsupportedMessage(await provider.capabilities())
        if (unsupported) {
          throw new RuntimeClientError('unsupported_capability', unsupported)
        }
      }
      return treeBaselines.apply(params, await provider.action('typeText', params))
    }
    case 'pressKey': {
      return treeBaselines.apply(params, await provider.action('pressKey', params))
    }
    case 'hotkey': {
      return treeBaselines.apply(params, await provider.action('hotkey', params))
    }
    case 'pasteText': {
      return treeBaselines.apply(params, await provider.action('pasteText', params))
    }
    case 'setValue': {
      return treeBaselines.apply(params, await provider.action('setValue', params))
    }
    default:
      throw new RuntimeClientError(
        'invalid_argument',
        `unknown computer sidecar method '${method}'`
      )
  }
}

function withTreeDiffCapability(
  capabilities: ComputerProviderCapabilities
): ComputerProviderCapabilities {
  const { supports } = capabilities
  return {
    ...capabilities,
    supports: { ...supports, observation: { ...supports.observation, treeDiff: true } }
  }
}

function isRequest(message: unknown): message is SidecarRequest {
  if (!message || typeof message !== 'object') {
    return false
  }
  const record = message as Record<string, unknown>
  return (
    typeof record.id === 'number' &&
    typeof record.method === 'string' &&
    (record.params === undefined || (typeof record.params === 'object' && record.params !== null))
  )
}

function errorToResponse(error: unknown): { code: string; message: string } {
  if (
    error instanceof Error &&
    'code' in error &&
    typeof (error as { code: unknown }).code === 'string'
  ) {
    return { code: (error as { code: string }).code, message: error.message }
  }
  return {
    code: 'accessibility_error',
    message: error instanceof Error ? error.message : String(error)
  }
}

function shutdownProviders(): Promise<void> {
  if (!shutdownPromise) {
    shutdownPromise = Promise.race([
      shutdownComputerProviders().catch(() => {}),
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, SHUTDOWN_TIMEOUT_MS)
        timer.unref?.()
      })
    ])
  }
  return shutdownPromise
}
