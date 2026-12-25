import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import {
  DESKDIVE_SUPPORTED_VERSION,
  classifyDeskDivePathInput,
  readComputerProviderConfig,
  type ComputerDeskDiveInstallResult,
  type ComputerProviderConfig,
  type ComputerProviderGlobalSettings,
  type ComputerProviderPreference,
  type ComputerProviderProbeResult,
  type ComputerProviderStatus,
  type ComputerProviderUpdateCheckResult
} from '../../shared/computer/computer-provider-types'
import { assertTeamAllowsComputerUse } from './computer-team-policy'
import {
  hasComputerProviderSettingsPatch,
  validateComputerProviderSettingsChange
} from './computer-provider-settings-policy'
import { RuntimeClientError } from './runtime-client-error'
import { installDeskDive } from './deskdive/deskdive-installer'
import { probeDeskDiveExecutable } from './deskdive/deskdive-probe'
import { buildUpdateCheckResult, checkDeskDiveUpdate } from './deskdive/deskdive-release'
import { setComputerProviderConfig } from './sidecar-transport/sidecar-client'

export type ComputerProviderStoreAdapter = {
  getSettings(): Partial<ComputerProviderGlobalSettings>
  updateSettings(patch: Partial<ComputerProviderGlobalSettings>): Promise<unknown> | void
}

let storeAdapter: ComputerProviderStoreAdapter | null = null

export function setComputerProviderStore(adapter: ComputerProviderStoreAdapter | null): void {
  storeAdapter = adapter
  syncComputerProviderConfig()
}

export function currentComputerProviderConfig(): ComputerProviderConfig {
  return readComputerProviderConfig(storeAdapter?.getSettings())
}

export function syncComputerProviderConfig(): void {
  setComputerProviderConfig(currentComputerProviderConfig())
}

export async function reconcileComputerProviderSettingsAfterWrite(args: {
  store: ComputerProviderStoreAdapter
  before: Partial<ComputerProviderGlobalSettings>
}): Promise<void> {
  const beforeConfig = readComputerProviderConfig(args.before)
  const currentConfig = readComputerProviderConfig(args.store.getSettings())
  const patch = {
    ...(currentConfig.computerUseProvider !== beforeConfig.computerUseProvider
      ? { computerUseProvider: currentConfig.computerUseProvider }
      : {}),
    ...(currentConfig.deskdiveExecutablePath !== beforeConfig.deskdiveExecutablePath
      ? { deskdiveExecutablePath: currentConfig.deskdiveExecutablePath }
      : {})
  }
  if (!hasComputerProviderSettingsPatch(patch)) {
    setComputerProviderConfig(currentConfig)
    return
  }
  try {
    await validateComputerProviderSettingsChange(beforeConfig, patch)
    setComputerProviderConfig(currentConfig)
  } catch (error) {
    await args.store.updateSettings({
      computerUseProvider: beforeConfig.computerUseProvider,
      deskdiveExecutablePath: beforeConfig.deskdiveExecutablePath
    })
    setComputerProviderConfig(beforeConfig)
    throw error
  }
}

export function defaultDeskDiveInstallDir(): string {
  const base = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
  return join(base, 'Orca', 'deskdive')
}

function activeProviderFor(
  config: ComputerProviderConfig,
  platform: NodeJS.Platform,
  deskDiveReady: boolean
): ComputerProviderStatus['activeProvider'] {
  if (config.computerUseProvider === 'deskdive') {
    return platform === 'win32' && deskDiveReady ? 'deskdive' : null
  }
  if (config.computerUseProvider !== 'auto') {
    const supported =
      config.computerUseProvider === 'macos-native'
        ? platform === 'darwin'
        : platform === 'win32' || platform === 'linux'
    return supported ? config.computerUseProvider : null
  }
  if (platform === 'darwin') {
    return 'macos-native'
  }
  if (platform === 'win32' || platform === 'linux') {
    return 'desktop-script'
  }
  return null
}

export async function getComputerProviderStatus(): Promise<ComputerProviderStatus> {
  assertTeamAllowsComputerUse()
  const platform = process.platform
  const config = currentComputerProviderConfig()
  const supported = platform === 'win32'
  let probe: ComputerProviderProbeResult | null = null
  if (supported && config.deskdiveExecutablePath) {
    probe = await probeDeskDiveExecutable(config.deskdiveExecutablePath, { platform })
  }
  return {
    platform,
    preference: config.computerUseProvider,
    activeProvider: activeProviderFor(config, platform, Boolean(probe?.ok)),
    deskdive: {
      supported,
      executablePath: config.deskdiveExecutablePath,
      installed: Boolean(probe?.ok),
      version: probe?.version ?? null,
      verifiedVersion: Boolean(probe?.verifiedVersion),
      updateAvailable: false,
      latestVersion: null,
      message: supported
        ? (probe?.message ?? (config.deskdiveExecutablePath ? null : 'DeskDive is not installed.'))
        : 'DeskDive optional provider is only supported on Windows.'
    }
  }
}

export async function probeComputerProvider(
  executablePath?: string
): Promise<ComputerProviderProbeResult> {
  assertTeamAllowsComputerUse()
  const target = executablePath ?? currentComputerProviderConfig().deskdiveExecutablePath
  if (!target) {
    throw new RuntimeClientError(
      'provider_not_configured',
      'DeskDive executable path is not configured; install DeskDive first.'
    )
  }
  return await probeDeskDiveExecutable(target)
}

export async function configureComputerProvider(patch: {
  computerUseProvider?: ComputerProviderPreference
  deskdiveExecutablePath?: string
}): Promise<ComputerProviderStatus> {
  assertTeamAllowsComputerUse()
  if (!storeAdapter) {
    throw new RuntimeClientError(
      'provider_unavailable',
      'Computer provider settings store is unavailable'
    )
  }
  const next = await validateComputerProviderSettingsChange(currentComputerProviderConfig(), patch)
  await storeAdapter.updateSettings({
    computerUseProvider: next.computerUseProvider,
    deskdiveExecutablePath: next.deskdiveExecutablePath
  })
  syncComputerProviderConfig()
  return await getComputerProviderStatus()
}

export async function installComputerProvider(
  installDir?: string
): Promise<ComputerDeskDiveInstallResult> {
  assertTeamAllowsComputerUse()
  if (!storeAdapter) {
    throw new RuntimeClientError(
      'provider_unavailable',
      'Computer provider settings store is unavailable'
    )
  }
  const input = installDir?.trim() || defaultDeskDiveInstallDir()
  const parsed = classifyDeskDivePathInput(input)
  if (parsed.kind === 'executable') {
    if (!isAbsolute(parsed.executablePath)) {
      throw new RuntimeClientError('invalid_argument', 'DeskDive executable path must be absolute')
    }
    const probe = await probeDeskDiveExecutable(parsed.executablePath)
    if (!probe.ok) {
      throw new RuntimeClientError(
        probe.version && !probe.verifiedVersion
          ? 'provider_version_unverified'
          : 'provider_unavailable',
        probe.message ?? 'Existing DeskDive executable failed verification.'
      )
    }
    await storeAdapter.updateSettings({ deskdiveExecutablePath: probe.executablePath })
    syncComputerProviderConfig()
    return {
      installed: true,
      executablePath: probe.executablePath,
      version: probe.version,
      verifiedVersion: true,
      message: `Using existing DeskDive v${probe.version} at ${probe.executablePath}; existing files were not modified.`
    }
  }
  const result = await installDeskDive({ installDir: parsed.path })
  const probe = await probeDeskDiveExecutable(result.executablePath)
  if (!probe.ok) {
    throw new RuntimeClientError(
      probe.version && !probe.verifiedVersion
        ? 'provider_version_unverified'
        : 'provider_install_failed',
      probe.message ?? 'Installed DeskDive failed verification.'
    )
  }
  await storeAdapter.updateSettings({ deskdiveExecutablePath: result.executablePath })
  syncComputerProviderConfig()
  return result
}

export async function checkComputerProviderUpdate(): Promise<ComputerProviderUpdateCheckResult> {
  assertTeamAllowsComputerUse()
  if (process.platform !== 'win32') {
    return buildUpdateCheckResult({ currentVersion: null, latestVersion: null })
  }
  const config = currentComputerProviderConfig()
  let currentVersion: string | null = null
  if (config.deskdiveExecutablePath) {
    const probe = await probeDeskDiveExecutable(config.deskdiveExecutablePath)
    currentVersion = probe.version
  }
  return await checkDeskDiveUpdate(currentVersion)
}

export function supportedDeskDiveVersion(): string {
  return DESKDIVE_SUPPORTED_VERSION
}
