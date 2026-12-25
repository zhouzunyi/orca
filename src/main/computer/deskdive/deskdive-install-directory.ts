import { randomUUID } from 'node:crypto'
import { lstat, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import {
  DESKDIVE_SUPPORTED_VERSION,
  classifyDeskDivePathInput
} from '../../../shared/computer/computer-provider-types'
import { RuntimeClientError } from '../runtime-client-error'

export const DESKDIVE_INSTALL_MARKER_FILENAME = '.orca-deskdive-install.json'

export function validateInstallDirectory(installDir: string): string {
  if (!installDir || installDir.includes('\0') || /[\r\n]/.test(installDir)) {
    throw new RuntimeClientError('invalid_argument', 'DeskDive install directory is required')
  }
  if (!isAbsolute(installDir)) {
    throw new RuntimeClientError('invalid_argument', 'DeskDive install directory must be absolute')
  }
  if (classifyDeskDivePathInput(installDir).kind === 'executable') {
    throw new RuntimeClientError(
      'invalid_argument',
      'DeskDive install directory must be a folder, not an executable path'
    )
  }
  return resolve(installDir)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export async function hasDeskDiveInstallMarker(directory: string): Promise<boolean> {
  try {
    const parsed: unknown = JSON.parse(
      await readFile(join(directory, DESKDIVE_INSTALL_MARKER_FILENAME), 'utf8')
    )
    return isRecord(parsed) && parsed.managedBy === 'orca' && parsed.product === 'deskdive'
  } catch {
    return false
  }
}

export async function writeDeskDiveInstallMarker(
  directory: string,
  version = DESKDIVE_SUPPORTED_VERSION
): Promise<void> {
  await writeFile(
    join(directory, DESKDIVE_INSTALL_MARKER_FILENAME),
    `${JSON.stringify({ managedBy: 'orca', product: 'deskdive', version }, null, 2)}\n`
  )
}

export async function assertInstallDirectorySafe(installDir: string): Promise<'new' | 'managed'> {
  const info = await lstat(installDir).catch(() => null)
  if (!info) {
    return 'new'
  }
  if (!info.isDirectory()) {
    throw new RuntimeClientError(
      'provider_install_failed',
      `Refusing to install DeskDive over existing non-folder path: ${installDir}. Choose a new folder or remove that file first.`
    )
  }
  if (!(await hasDeskDiveInstallMarker(installDir))) {
    const entries = await readdir(installDir).catch(() => [])
    const detail = entries.length > 0 ? 'non-empty folder' : 'folder'
    throw new RuntimeClientError(
      'provider_install_failed',
      `Refusing to install DeskDive into an existing unmanaged ${detail}: ${installDir}. Choose a new folder or remove it after checking its contents; Orca will not delete user files.`
    )
  }
  return 'managed'
}

export async function replaceInstallDirectory(
  stagingDir: string,
  installDir: string
): Promise<void> {
  if (!(await hasDeskDiveInstallMarker(stagingDir))) {
    throw new RuntimeClientError(
      'provider_install_failed',
      'Staged DeskDive install is missing its Orca management marker'
    )
  }
  const existing = await assertInstallDirectorySafe(installDir)
  if (existing === 'new') {
    await rename(stagingDir, installDir)
    return
  }
  const backupDir = join(
    dirname(installDir),
    `.${basename(installDir)}-backup-${Date.now()}-${randomUUID()}`
  )
  await rename(installDir, backupDir)
  try {
    await rename(stagingDir, installDir)
  } catch (error) {
    await rename(backupDir, installDir).catch(() => {})
    throw error
  }
  await rm(backupDir, { recursive: true, force: true }).catch(() => {})
}
