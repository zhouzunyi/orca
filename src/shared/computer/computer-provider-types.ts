export const COMPUTER_PROVIDER_IDS = ['macos-native', 'desktop-script', 'deskdive'] as const
export type ComputerProviderId = (typeof COMPUTER_PROVIDER_IDS)[number]
export type ComputerProviderPreference = 'auto' | ComputerProviderId

export const DESKDIVE_SUPPORTED_VERSION = '0.4.2'
export const DESKDIVE_RELEASE_ASSET = 'deskdive-x86_64-pc-windows-msvc.zip'
export const DESKDIVE_RELEASE_REPO = 'lymvista/DeskDive'
export const DESKDIVE_EXECUTABLE_NAME = 'deskdive.exe'
export const COMPUTER_PROVIDER_CONFIG_ENV = 'ORCA_COMPUTER_PROVIDER_CONFIG'
export const COMPUTER_PROVIDER_RELEASES_API = `https://api.github.com/repos/${DESKDIVE_RELEASE_REPO}`

export type ComputerProviderGlobalSettings = {
  computerUseProvider?: ComputerProviderPreference
  deskdiveExecutablePath?: string
}

export type ComputerProviderConfig = {
  computerUseProvider: ComputerProviderPreference
  deskdiveExecutablePath: string
}

export const DEFAULT_COMPUTER_PROVIDER_CONFIG: ComputerProviderConfig = {
  computerUseProvider: 'auto',
  deskdiveExecutablePath: ''
}

export type ComputerProviderCheck = {
  id: 'version' | 'doctor' | 'mcp' | 'path'
  ok: boolean
  detail: string
}

export type ComputerProviderProbeResult = {
  executablePath: string
  version: string | null
  verifiedVersion: boolean
  ok: boolean
  checks: ComputerProviderCheck[]
  message: string | null
}

export type ComputerDeskDiveInstallStatus = {
  supported: boolean
  executablePath: string
  installed: boolean
  version: string | null
  verifiedVersion: boolean
  updateAvailable: boolean
  latestVersion: string | null
  message: string | null
}

export type ComputerProviderStatus = {
  platform: NodeJS.Platform
  preference: ComputerProviderPreference
  activeProvider: ComputerProviderId | null
  deskdive: ComputerDeskDiveInstallStatus
}

export type ComputerProviderUpdateCheckResult = {
  supported: boolean
  currentVersion: string | null
  latestVersion: string | null
  updateAvailable: boolean
  unverifiedUpdate: boolean
  message: string
}

export type ComputerDeskDiveInstallResult = {
  installed: boolean
  executablePath: string
  version: string | null
  verifiedVersion: boolean
  message: string
}

export function normalizeDeskDiveVersion(value: string | null | undefined): string | null {
  if (!value) {
    return null
  }
  const normalized = value
    .trim()
    .replace(/^v/i, '')
    .split(/[+\-\s]/)[0]
  return /^\d+\.\d+\.\d+$/.test(normalized) ? normalized : null
}

export function isVerifiedDeskDiveVersion(version: string | null | undefined): boolean {
  return normalizeDeskDiveVersion(version) === DESKDIVE_SUPPORTED_VERSION
}

export function isComputerProviderId(value: unknown): value is ComputerProviderId {
  return (
    typeof value === 'string' && COMPUTER_PROVIDER_IDS.some((providerId) => providerId === value)
  )
}

export function normalizeComputerProviderPreference(value: unknown): ComputerProviderPreference {
  return value === 'auto' || isComputerProviderId(value) ? value : 'auto'
}

export function readComputerProviderConfig(
  settings: Partial<ComputerProviderGlobalSettings> | null | undefined
): ComputerProviderConfig {
  return {
    computerUseProvider: normalizeComputerProviderPreference(settings?.computerUseProvider),
    deskdiveExecutablePath:
      typeof settings?.deskdiveExecutablePath === 'string' ? settings.deskdiveExecutablePath : ''
  }
}

export function parseComputerProviderConfigEnv(raw: string | undefined): ComputerProviderConfig {
  if (!raw) {
    return DEFAULT_COMPUTER_PROVIDER_CONFIG
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return DEFAULT_COMPUTER_PROVIDER_CONFIG
    }
    const preference = 'computerUseProvider' in parsed ? parsed.computerUseProvider : undefined
    const executablePath =
      'deskdiveExecutablePath' in parsed && typeof parsed.deskdiveExecutablePath === 'string'
        ? parsed.deskdiveExecutablePath
        : ''
    return {
      computerUseProvider: normalizeComputerProviderPreference(preference),
      deskdiveExecutablePath: executablePath
    }
  } catch {
    return DEFAULT_COMPUTER_PROVIDER_CONFIG
  }
}

export type DeskDivePathInput =
  | { kind: 'executable'; executablePath: string }
  | { kind: 'directory'; path: string }

export function classifyDeskDivePathInput(value: string): DeskDivePathInput {
  const trimmed = value.trim()
  const lastSegment = trimmed.split(/[\\/]/).pop() ?? ''
  if (/\.exe$/i.test(lastSegment)) {
    return { kind: 'executable', executablePath: trimmed }
  }
  return { kind: 'directory', path: trimmed }
}

export function resolveDeskDiveExecutableInput(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) {
    return ''
  }
  const input = classifyDeskDivePathInput(trimmed)
  if (input.kind === 'executable') {
    return input.executablePath
  }
  const separator = trimmed.includes('/') && !trimmed.includes('\\') ? '/' : '\\'
  return `${trimmed.replace(/[\\/]+$/, '')}${separator}${DESKDIVE_EXECUTABLE_NAME}`
}

export function serializeComputerProviderConfig(config: ComputerProviderConfig): string {
  return JSON.stringify({
    computerUseProvider: normalizeComputerProviderPreference(config.computerUseProvider),
    deskdiveExecutablePath: config.deskdiveExecutablePath
  })
}
