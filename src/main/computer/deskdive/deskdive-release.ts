import { createHash } from 'node:crypto'
import {
  DESKDIVE_RELEASE_ASSET,
  DESKDIVE_RELEASE_REPO,
  DESKDIVE_SUPPORTED_VERSION,
  isVerifiedDeskDiveVersion,
  normalizeDeskDiveVersion
} from '../../../shared/computer/computer-provider-types'
import { RuntimeClientError } from '../runtime-client-error'

export {
  isVerifiedDeskDiveVersion,
  normalizeDeskDiveVersion
} from '../../../shared/computer/computer-provider-types'

export type DeskDiveReleaseAsset = {
  name: string
  browser_download_url: string
  size?: number
}

export type DeskDiveRelease = {
  tag_name: string
  assets: DeskDiveReleaseAsset[]
}

export const DESKDIVE_ASSET_NAME = DESKDIVE_RELEASE_ASSET
export const DESKDIVE_CHECKSUMS_NAME = 'SHA256SUMS'

export function compareVersions(left: string, right: string): number {
  const a = (normalizeDeskDiveVersion(left) ?? left).split('.').map(Number)
  const b = (normalizeDeskDiveVersion(right) ?? right).split('.').map(Number)
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const diff = (a[index] ?? 0) - (b[index] ?? 0)
    if (diff !== 0) {
      return diff
    }
  }
  return 0
}

export function parseSha256Sums(text: string, assetName = DESKDIVE_ASSET_NAME): string {
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) {
      continue
    }
    const match = /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(trimmed)
    if (match?.[2]?.trim() === assetName) {
      return match[1].toLowerCase()
    }
  }
  throw new RuntimeClientError(
    'provider_checksum_failed',
    `SHA256SUMS does not contain a valid entry for ${assetName}`
  )
}

export function sha256Hex(data: Buffer | Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex')
}

export function verifySha256(data: Buffer | Uint8Array, expectedHex: string): void {
  const actual = sha256Hex(data)
  if (actual !== expectedHex.toLowerCase()) {
    throw new RuntimeClientError(
      'provider_checksum_failed',
      `Checksum mismatch for ${DESKDIVE_ASSET_NAME}: expected ${expectedHex}, got ${actual}`
    )
  }
}

export function isOfficialReleaseUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'github.com' &&
      parsed.pathname.startsWith(`/${DESKDIVE_RELEASE_REPO}/releases/download/`)
    )
  } catch {
    return false
  }
}

export function selectDeskDiveAssets(release: DeskDiveRelease): {
  archive: DeskDiveReleaseAsset
  checksums: DeskDiveReleaseAsset
} {
  const archive = release.assets.find((asset) => asset.name === DESKDIVE_ASSET_NAME)
  const checksums = release.assets.find((asset) => asset.name === DESKDIVE_CHECKSUMS_NAME)
  if (!archive || !checksums) {
    throw new RuntimeClientError(
      'provider_install_failed',
      `DeskDive release ${release.tag_name} is missing ${DESKDIVE_ASSET_NAME} or ${DESKDIVE_CHECKSUMS_NAME}`
    )
  }
  for (const asset of [archive, checksums]) {
    if (!isOfficialReleaseUrl(asset.browser_download_url)) {
      throw new RuntimeClientError(
        'provider_install_failed',
        `Refusing non-official DeskDive download URL for ${asset.name}`
      )
    }
  }
  return { archive, checksums }
}

export async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 30_000): Promise<T> {
  if (
    !isOfficialReleaseUrl(url) &&
    !url.startsWith(`https://api.github.com/repos/${DESKDIVE_RELEASE_REPO}/releases`)
  ) {
    throw new RuntimeClientError('provider_install_failed', 'Refusing non-official DeskDive URL')
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'orca-computer-use' },
      signal: controller.signal
    })
    if (!response.ok) {
      throw new RuntimeClientError(
        'provider_install_failed',
        `DeskDive release request failed with HTTP ${response.status}`
      )
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: callers validate GitHub release JSON fields after this boundary.
    return (await response.json()) as T
  } catch (error) {
    if (error instanceof RuntimeClientError) {
      throw error
    }
    throw new RuntimeClientError(
      'provider_install_failed',
      `DeskDive release request failed: ${error instanceof Error ? error.message : String(error)}`
    )
  } finally {
    clearTimeout(timer)
  }
}

export async function fetchOfficialRelease(
  version = DESKDIVE_SUPPORTED_VERSION
): Promise<DeskDiveRelease> {
  const tag = `v${normalizeDeskDiveVersion(version) ?? version}`
  return await fetchJsonWithTimeout<DeskDiveRelease>(
    `https://api.github.com/repos/${DESKDIVE_RELEASE_REPO}/releases/tags/${encodeURIComponent(tag)}`
  )
}

export async function fetchLatestRelease(): Promise<DeskDiveRelease> {
  return await fetchJsonWithTimeout<DeskDiveRelease>(
    `https://api.github.com/repos/${DESKDIVE_RELEASE_REPO}/releases/latest`
  )
}

export async function downloadOfficialAsset(
  asset: DeskDiveReleaseAsset,
  maxBytes = 64 * 1024 * 1024,
  timeoutMs = 120_000
): Promise<Buffer> {
  if (!isOfficialReleaseUrl(asset.browser_download_url)) {
    throw new RuntimeClientError('provider_install_failed', 'Refusing non-official DeskDive URL')
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(asset.browser_download_url, {
      headers: { 'User-Agent': 'orca-computer-use' },
      redirect: 'follow',
      signal: controller.signal
    })
    if (!response.ok) {
      throw new RuntimeClientError(
        'provider_install_failed',
        `DeskDive download failed with HTTP ${response.status}`
      )
    }
    const length = Number(response.headers.get('content-length'))
    if (Number.isFinite(length) && length > maxBytes) {
      throw new RuntimeClientError(
        'provider_install_failed',
        'DeskDive download exceeds size limit'
      )
    }
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.length > maxBytes) {
      throw new RuntimeClientError(
        'provider_install_failed',
        'DeskDive download exceeds size limit'
      )
    }
    return buffer
  } catch (error) {
    if (error instanceof RuntimeClientError) {
      throw error
    }
    throw new RuntimeClientError(
      'provider_install_failed',
      `DeskDive download failed: ${error instanceof Error ? error.message : String(error)}`
    )
  } finally {
    clearTimeout(timer)
  }
}

export function buildUpdateCheckResult(args: {
  platform?: NodeJS.Platform
  currentVersion: string | null
  latestVersion: string | null
}): {
  supported: boolean
  currentVersion: string | null
  latestVersion: string | null
  updateAvailable: boolean
  unverifiedUpdate: boolean
  message: string
} {
  const platform = args.platform ?? process.platform
  const supported = platform === 'win32'
  const current = normalizeDeskDiveVersion(args.currentVersion)
  const latest = normalizeDeskDiveVersion(args.latestVersion)
  if (!supported) {
    return {
      supported: false,
      currentVersion: current,
      latestVersion: latest,
      updateAvailable: false,
      unverifiedUpdate: false,
      message: 'DeskDive optional backend is only supported on Windows.'
    }
  }
  if (!latest) {
    return {
      supported: true,
      currentVersion: current,
      latestVersion: null,
      updateAvailable: false,
      unverifiedUpdate: false,
      message: 'No published DeskDive release version was found.'
    }
  }
  const updateAvailable = !current || compareVersions(latest, current) > 0
  const unverifiedUpdate = updateAvailable && !isVerifiedDeskDiveVersion(latest)
  return {
    supported: true,
    currentVersion: current,
    latestVersion: latest,
    updateAvailable,
    unverifiedUpdate,
    message: updateAvailable
      ? unverifiedUpdate
        ? `DeskDive ${latest} is available but is not verified; only v${DESKDIVE_SUPPORTED_VERSION} is supported and Orca will not auto-upgrade.`
        : `DeskDive ${latest} is available.`
      : 'DeskDive is up to date.'
  }
}

export async function checkDeskDiveUpdate(
  currentVersion: string | null
): Promise<ReturnType<typeof buildUpdateCheckResult>> {
  if (process.platform !== 'win32') {
    return buildUpdateCheckResult({ currentVersion, latestVersion: null })
  }
  try {
    const release = await fetchLatestRelease()
    return buildUpdateCheckResult({
      currentVersion,
      latestVersion: normalizeDeskDiveVersion(release.tag_name)
    })
  } catch (error) {
    return {
      ...buildUpdateCheckResult({ currentVersion, latestVersion: null }),
      message: error instanceof Error ? error.message : String(error)
    }
  }
}
