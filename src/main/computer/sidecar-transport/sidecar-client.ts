import type {
  ComputerActionResult,
  ComputerLaunchAppResult,
  ComputerListAppsResult,
  ComputerListWindowsResult,
  ComputerProviderCapabilities,
  ComputerSnapshotResult
} from '../../../shared/computer/computer-use-runtime-types'
import {
  normalizeComputerActionResult,
  rejectContradictedComputerAction
} from '../action-contracts/computer-action-verification-normalization'
import { validateComputerSidecarPasteText } from '../action-contracts/computer-sidecar-paste-validation'
import { assertTeamAllowsComputerUse } from '../computer-team-policy'
import { getForkedChildEntryPath } from '../../worker-threads/forked-child-entry-path'
import {
  DEFAULT_COMPUTER_PROVIDER_CONFIG,
  serializeComputerProviderConfig,
  type ComputerProviderConfig
} from '../../../shared/computer/computer-provider-types'
import {
  ComputerSidecarProcess,
  computerSidecarMissingMessage,
  type ComputerSidecarMethod
} from './computer-sidecar-process'

// Bundled beside orcad.js on servers and under out/main on desktop.
export const COMPUTER_SIDECAR_ENTRY_FILENAME = 'computer-sidecar.js'
export { computerSidecarMissingMessage }

let sidecar: ComputerSidecarProcess | null = null
let providerConfig: ComputerProviderConfig = DEFAULT_COMPUTER_PROVIDER_CONFIG
let providerTransition: Promise<void> | null = null

function queueProviderTransition(work: Promise<void>): void {
  const prior = providerTransition ?? Promise.resolve()
  let transition: Promise<void>
  transition = prior
    .then(
      () => work,
      () => work
    )
    .catch(() => {})
    .finally(() => {
      if (providerTransition === transition) {
        providerTransition = null
      }
    })
  providerTransition = transition
}

export function setComputerProviderConfig(config: ComputerProviderConfig): void {
  const previous = serializeComputerProviderConfig(providerConfig)
  const next = serializeComputerProviderConfig(config)
  providerConfig = config
  if (previous === next) {
    return
  }
  const previousSidecar = sidecar
  sidecar = null
  if (!previousSidecar) {
    return
  }
  queueProviderTransition(previousSidecar.drainAndShutdown())
}

export function resetComputerSidecar(): void {
  const previousSidecar = sidecar
  sidecar = null
  if (previousSidecar) {
    queueProviderTransition(previousSidecar.shutdown())
  }
}

export async function callComputerSidecarListApps(): Promise<ComputerListAppsResult> {
  const result = await callComputerSidecar('listApps', {})
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the sidecar returns the provider result unchanged.
  return result as ComputerListAppsResult
}

export async function callComputerSidecarCapabilities(): Promise<ComputerProviderCapabilities> {
  const result = await callComputerSidecar('capabilities', {})
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the sidecar returns the provider result unchanged.
  return result as ComputerProviderCapabilities
}

export async function callComputerSidecarLaunchApp(
  params: unknown
): Promise<ComputerLaunchAppResult> {
  const result = await callComputerSidecar('launchApp', params)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the sidecar returns the provider's launchApp result unchanged, like its sibling calls.
  return result as ComputerLaunchAppResult
}

export async function callComputerSidecarListWindows(
  params: unknown
): Promise<ComputerListWindowsResult> {
  const result = await callComputerSidecar('listWindows', params)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the sidecar returns the provider result unchanged.
  return result as ComputerListWindowsResult
}

export async function callComputerSidecarSnapshot(
  params: unknown
): Promise<ComputerSnapshotResult> {
  const result = await callComputerSidecar('getAppState', params)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the sidecar returns the provider result unchanged.
  return result as ComputerSnapshotResult
}

export async function callComputerSidecarAction(
  method: Exclude<
    ComputerSidecarMethod,
    'capabilities' | 'listApps' | 'launchApp' | 'listWindows' | 'getAppState'
  >,
  params: unknown
): Promise<ComputerActionResult> {
  const validation = validateComputerSidecarPasteText(method, params)
  if (validation) {
    await validation
  }
  const result = await callComputerSidecar(method, params)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the sidecar returns the provider action result unchanged.
  const normalized = normalizeComputerActionResult(result as ComputerActionResult)
  return rejectContradictedComputerAction(normalized)
}

async function callComputerSidecar(
  method: ComputerSidecarMethod,
  params: unknown
): Promise<unknown> {
  let lastError: unknown
  for (let attempt = 0; attempt < 3; attempt += 1) {
    assertTeamAllowsComputerUse()
    while (providerTransition) {
      await providerTransition
    }
    if (!sidecar) {
      sidecar = new ComputerSidecarProcess(
        getForkedChildEntryPath(COMPUTER_SIDECAR_ENTRY_FILENAME),
        providerConfig
      )
    }
    const current = sidecar
    try {
      return await current.call(method, params)
    } catch (error) {
      lastError = error
      if (sidecar === current) {
        throw error
      }
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error('computer sidecar provider switch failed')
}
