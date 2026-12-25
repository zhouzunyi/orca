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
  const drained = previousSidecar.drainAndShutdown()
  const prior = providerTransition ?? Promise.resolve()
  let transition: Promise<void>
  transition = prior
    .then(
      () => drained,
      () => drained
    )
    .catch(() => {})
    .finally(() => {
      if (providerTransition === transition) {
        providerTransition = null
      }
    })
  providerTransition = transition
}

export function resetComputerSidecar(): void {
  void sidecar?.shutdown()
  sidecar = null
}

export async function callComputerSidecarListApps(): Promise<ComputerListAppsResult> {
  const current = await getComputerSidecar()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the sidecar returns the provider result unchanged.
  return (await current.call('listApps', {})) as ComputerListAppsResult
}

export async function callComputerSidecarCapabilities(): Promise<ComputerProviderCapabilities> {
  const current = await getComputerSidecar()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the sidecar returns the provider result unchanged.
  return (await current.call('capabilities', {})) as ComputerProviderCapabilities
}

export async function callComputerSidecarLaunchApp(
  params: unknown
): Promise<ComputerLaunchAppResult> {
  const current = await getComputerSidecar()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the sidecar returns the provider's launchApp result unchanged, like its sibling calls.
  return (await current.call('launchApp', params)) as ComputerLaunchAppResult
}

export async function callComputerSidecarListWindows(
  params: unknown
): Promise<ComputerListWindowsResult> {
  const current = await getComputerSidecar()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the sidecar returns the provider result unchanged.
  return (await current.call('listWindows', params)) as ComputerListWindowsResult
}

export async function callComputerSidecarSnapshot(
  params: unknown
): Promise<ComputerSnapshotResult> {
  const current = await getComputerSidecar()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the sidecar returns the provider result unchanged.
  return (await current.call('getAppState', params)) as ComputerSnapshotResult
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
  const current = await getComputerSidecar()
  const result = await current.call(method, params)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the sidecar returns the provider action result unchanged.
  const normalized = normalizeComputerActionResult(result as ComputerActionResult)
  return rejectContradictedComputerAction(normalized)
}

async function getComputerSidecar(): Promise<ComputerSidecarProcess> {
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
  return sidecar
}
