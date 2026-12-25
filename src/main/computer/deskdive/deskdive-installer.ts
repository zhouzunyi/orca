import { mkdir, mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { inflateRaw } from 'node:zlib'
import {
  DESKDIVE_EXECUTABLE_NAME,
  DESKDIVE_SUPPORTED_VERSION
} from '../../../shared/computer/computer-provider-types'
import { RuntimeClientError } from '../runtime-client-error'
import {
  downloadOfficialAsset,
  fetchOfficialRelease,
  parseSha256Sums,
  selectDeskDiveAssets,
  verifySha256
} from './deskdive-release'

function inflateZipEntry(compressed: Buffer, maxOutputLength: number): Promise<Buffer> {
  return new Promise((resolveInflate, rejectInflate) => {
    inflateRaw(compressed, { maxOutputLength }, (error, result) => {
      if (error) {
        rejectInflate(
          new RuntimeClientError(
            'provider_install_failed',
            error.message.includes('larger than')
              ? 'DeskDive archive entry is too large'
              : 'DeskDive archive entry could not be decompressed'
          )
        )
      } else {
        resolveInflate(result)
      }
    })
  })
}

const MAX_EXTRACTED_BYTES = 256 * 1024 * 1024
const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_SIGNATURE = 0x02014b50
const LOCAL_SIGNATURE = 0x04034b50

type ZipEntry = {
  name: string
  method: number
  compressedSize: number
  uncompressedSize: number
  localHeaderOffset: number
}

function findEndOfCentralDirectory(buffer: Buffer): number {
  const minOffset = Math.max(0, buffer.length - 65_557)
  for (let offset = buffer.length - 22; offset >= minOffset; offset -= 1) {
    if (buffer.readUInt32LE(offset) === EOCD_SIGNATURE) {
      return offset
    }
  }
  throw new RuntimeClientError(
    'provider_install_failed',
    'DeskDive archive is not a valid zip file'
  )
}

export function listZipEntries(buffer: Buffer): ZipEntry[] {
  const eocd = findEndOfCentralDirectory(buffer)
  const entryCount = buffer.readUInt16LE(eocd + 10)
  const centralOffset = buffer.readUInt32LE(eocd + 16)
  if (centralOffset >= buffer.length) {
    throw new RuntimeClientError(
      'provider_install_failed',
      'DeskDive archive central directory is invalid'
    )
  }
  const entries: ZipEntry[] = []
  let offset = centralOffset
  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== CENTRAL_SIGNATURE) {
      throw new RuntimeClientError(
        'provider_install_failed',
        'DeskDive archive central directory is corrupt'
      )
    }
    const method = buffer.readUInt16LE(offset + 10)
    const compressedSize = buffer.readUInt32LE(offset + 20)
    const uncompressedSize = buffer.readUInt32LE(offset + 24)
    const nameLength = buffer.readUInt16LE(offset + 28)
    const extraLength = buffer.readUInt16LE(offset + 30)
    const commentLength = buffer.readUInt16LE(offset + 32)
    const localHeaderOffset = buffer.readUInt32LE(offset + 42)
    if (offset + 46 + nameLength > buffer.length) {
      throw new RuntimeClientError(
        'provider_install_failed',
        'DeskDive archive entry name is truncated'
      )
    }
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString('utf8')
    entries.push({ name, method, compressedSize, uncompressedSize, localHeaderOffset })
    offset += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

export function safeZipEntryPath(targetDir: string, entryName: string): string | null {
  if (!entryName || entryName.includes('\0')) {
    throw new RuntimeClientError(
      'provider_install_failed',
      'DeskDive archive contains an invalid path'
    )
  }
  const normalized = entryName.replace(/\\/g, '/')
  if (
    normalized.startsWith('/') ||
    normalized.startsWith('//') ||
    /^[A-Za-z]:/.test(normalized) ||
    normalized.split('/').some((part) => part === '..')
  ) {
    throw new RuntimeClientError(
      'provider_install_failed',
      `DeskDive archive contains an unsafe path: ${entryName}`
    )
  }
  const destination = resolve(targetDir, ...normalized.split('/').filter(Boolean))
  const root = resolve(targetDir)
  const rel = relative(root, destination)
  if (!rel || rel.startsWith(`..${sep}`) || rel === '..' || isAbsolute(rel)) {
    return null
  }
  return destination
}

export async function extractZipSafely(zipBuffer: Buffer, targetDir: string): Promise<string[]> {
  const root = resolve(targetDir)
  await mkdir(root, { recursive: true })
  const entries = listZipEntries(zipBuffer)
  const extracted: string[] = []
  let totalBytes = 0
  for (const entry of entries) {
    const destination = safeZipEntryPath(root, entry.name)
    if (!destination) {
      continue
    }
    if (entry.name.endsWith('/')) {
      await mkdir(destination, { recursive: true })
      continue
    }
    if (entry.method !== 0 && entry.method !== 8) {
      throw new RuntimeClientError(
        'provider_install_failed',
        `DeskDive archive uses unsupported compression method ${entry.method}`
      )
    }
    if (entry.uncompressedSize > MAX_EXTRACTED_BYTES) {
      throw new RuntimeClientError('provider_install_failed', 'DeskDive archive entry is too large')
    }
    const localOffset = entry.localHeaderOffset
    if (
      localOffset + 30 > zipBuffer.length ||
      zipBuffer.readUInt32LE(localOffset) !== LOCAL_SIGNATURE
    ) {
      throw new RuntimeClientError(
        'provider_install_failed',
        'DeskDive archive local header is corrupt'
      )
    }
    const localNameLength = zipBuffer.readUInt16LE(localOffset + 26)
    const localExtraLength = zipBuffer.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    const compressed = zipBuffer.subarray(dataStart, dataStart + entry.compressedSize)
    if (compressed.length !== entry.compressedSize) {
      throw new RuntimeClientError('provider_install_failed', 'DeskDive archive entry is truncated')
    }
    const maxOutputLength = Math.max(1, Math.min(MAX_EXTRACTED_BYTES, entry.uncompressedSize))
    const data =
      entry.method === 0 ? compressed : await inflateZipEntry(compressed, maxOutputLength)
    if (data.length !== entry.uncompressedSize) {
      throw new RuntimeClientError(
        'provider_install_failed',
        'DeskDive archive entry size mismatch'
      )
    }
    totalBytes += data.length
    if (totalBytes > MAX_EXTRACTED_BYTES) {
      throw new RuntimeClientError(
        'provider_install_failed',
        'DeskDive archive expands past size limit'
      )
    }
    await mkdir(dirname(destination), { recursive: true })
    await writeFile(destination, data)
    extracted.push(destination)
  }
  return extracted
}

export function validateInstallDirectory(installDir: string): string {
  if (!installDir || installDir.includes('\0') || /[\r\n]/.test(installDir)) {
    throw new RuntimeClientError('invalid_argument', 'DeskDive install directory is required')
  }
  if (!isAbsolute(installDir)) {
    throw new RuntimeClientError('invalid_argument', 'DeskDive install directory must be absolute')
  }
  return resolve(installDir)
}

export async function replaceInstallDirectory(
  stagingDir: string,
  installDir: string
): Promise<void> {
  const backupDir = join(dirname(installDir), `.${basename(installDir)}-backup-${process.pid}`)
  const existing = await stat(installDir).catch(() => null)
  if (existing) {
    await rm(backupDir, { recursive: true, force: true }).catch(() => {})
    await rename(installDir, backupDir)
  }
  try {
    await rename(stagingDir, installDir)
  } catch (error) {
    if (existing) {
      await rename(backupDir, installDir).catch(() => {})
    }
    throw error
  }
  if (existing) {
    await rm(backupDir, { recursive: true, force: true }).catch(() => {})
  }
}

export async function installDeskDive(options: {
  installDir: string
  platform?: NodeJS.Platform
}): Promise<{
  installed: boolean
  executablePath: string
  version: string
  verifiedVersion: boolean
  message: string
}> {
  const platform = options.platform ?? process.platform
  if (platform !== 'win32') {
    throw new RuntimeClientError('unsupported_capability', 'DeskDive is only supported on Windows')
  }
  const installDir = validateInstallDirectory(options.installDir)
  const release = await fetchOfficialRelease(DESKDIVE_SUPPORTED_VERSION)
  const { archive, checksums } = selectDeskDiveAssets(release)
  const [archiveBuffer, checksumBuffer] = await Promise.all([
    downloadOfficialAsset(archive),
    downloadOfficialAsset(checksums, 1024 * 1024)
  ])
  const expected = parseSha256Sums(checksumBuffer.toString('utf8'), archive.name)
  verifySha256(archiveBuffer, expected)
  await mkdir(dirname(installDir), { recursive: true })
  const stagingDir = await mkdtemp(join(dirname(installDir), `.${basename(installDir)}-staging-`))
  let renamed = false
  try {
    await extractZipSafely(archiveBuffer, stagingDir)
    const executable = join(stagingDir, DESKDIVE_EXECUTABLE_NAME)
    const info = await stat(executable).catch(() => null)
    if (!info?.isFile()) {
      throw new RuntimeClientError(
        'provider_install_failed',
        'DeskDive archive did not contain deskdive.exe'
      )
    }
    await replaceInstallDirectory(stagingDir, installDir)
    renamed = true
    const executablePath = join(installDir, DESKDIVE_EXECUTABLE_NAME)
    return {
      installed: true,
      executablePath,
      version: DESKDIVE_SUPPORTED_VERSION,
      verifiedVersion: true,
      message: `DeskDive v${DESKDIVE_SUPPORTED_VERSION} installed to ${installDir}.`
    }
  } finally {
    if (!renamed) {
      await rm(stagingDir, { recursive: true, force: true }).catch(() => {})
    }
  }
}
