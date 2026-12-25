import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { resolveDeskDiveExecutableInput } from '../../../shared/computer/computer-provider-types'
import {
  DESKDIVE_ASSET_NAME,
  buildUpdateCheckResult,
  isOfficialReleaseUrl,
  isVerifiedDeskDiveVersion,
  normalizeDeskDiveVersion,
  parseSha256Sums,
  selectDeskDiveAssets,
  sha256Hex,
  verifySha256
} from './deskdive-release'
import { extractZipSafely, replaceInstallDirectory, safeZipEntryPath } from './deskdive-installer'

function makeZip(
  entries: { name: string; data: Buffer; method?: number; uncompressedSize?: number }[]
): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8')
    const method = entry.method ?? 0
    const data = method === 8 ? deflateRawSync(entry.data) : entry.data
    const uncompressedSize = entry.uncompressedSize ?? entry.data.length
    const local = Buffer.alloc(30 + name.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(0, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(uncompressedSize, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    name.copy(local, 30)
    locals.push(local, data)

    const central = Buffer.alloc(46 + name.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt32LE(0, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(uncompressedSize, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt32LE(offset, 42)
    name.copy(central, 46)
    centrals.push(central)
    offset += local.length + data.length
  }
  const centralDirectory = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralDirectory.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, centralDirectory, eocd])
}

describe('DeskDive release verification', () => {
  it('parses SHA256SUMS and requires the exact official asset entry', () => {
    const hash = 'a'.repeat(64)
    expect(parseSha256Sums(`${hash}  ${DESKDIVE_ASSET_NAME}\n`, DESKDIVE_ASSET_NAME)).toBe(hash)
    expect(() => parseSha256Sums('', DESKDIVE_ASSET_NAME)).toThrow(/does not contain/)
    expect(() => parseSha256Sums(`${hash}  other.zip`, DESKDIVE_ASSET_NAME)).toThrow(
      /does not contain/
    )
  })

  it('rejects checksum mismatches and non-official asset URLs', () => {
    const data = Buffer.from('deskdive')
    expect(verifySha256(data, sha256Hex(data))).toBeUndefined()
    expect(() => verifySha256(data, '0'.repeat(64))).toThrow(/Checksum mismatch/)
    expect(
      isOfficialReleaseUrl(
        'https://github.com/lymvista/DeskDive/releases/download/v0.4.2/deskdive-x86_64-pc-windows-msvc.zip'
      )
    ).toBe(true)
    expect(isOfficialReleaseUrl('https://example.com/deskdive-x86_64-pc-windows-msvc.zip')).toBe(
      false
    )
    expect(() =>
      selectDeskDiveAssets({
        tag_name: 'v0.4.2',
        assets: [
          { name: DESKDIVE_ASSET_NAME, browser_download_url: 'https://example.com/deskdive.zip' },
          {
            name: 'SHA256SUMS',
            browser_download_url:
              'https://github.com/lymvista/DeskDive/releases/download/v0.4.2/SHA256SUMS'
          }
        ]
      })
    ).toThrow(/non-official/)
  })

  it('locks verification to v0.4.2 and treats newer releases as unverified update prompts', () => {
    expect(normalizeDeskDiveVersion('deskdive 0.4.2')).toBe(null)
    expect(normalizeDeskDiveVersion('v0.4.2')).toBe('0.4.2')
    expect(isVerifiedDeskDiveVersion('v0.4.2')).toBe(true)
    expect(isVerifiedDeskDiveVersion('0.4.3')).toBe(false)
    const upToDate = buildUpdateCheckResult({
      platform: 'win32',
      currentVersion: '0.4.2',
      latestVersion: '0.4.2'
    })
    expect(upToDate.updateAvailable).toBe(false)
    const update = buildUpdateCheckResult({
      platform: 'win32',
      currentVersion: '0.4.2',
      latestVersion: '0.5.0'
    })
    expect(update.updateAvailable).toBe(true)
    expect(update.unverifiedUpdate).toBe(true)
    expect(update.message).toContain('not verified')
    expect(
      buildUpdateCheckResult({ platform: 'linux', currentVersion: '0.4.2', latestVersion: '0.4.2' })
        .supported
    ).toBe(false)
  })

  it('extracts safe zip entries and rejects path traversal and oversized inflate output', async () => {
    expect(() => safeZipEntryPath('/tmp/root', '../escape.txt')).toThrow(/unsafe path/)
    expect(() => safeZipEntryPath('/tmp/root', '/absolute.txt')).toThrow(/unsafe path/)
    expect(() => safeZipEntryPath('/tmp/root', 'C:/windows/evil.exe')).toThrow(/unsafe path/)
    expect(safeZipEntryPath('/tmp/root', 'nested/file.txt')).toBe(
      resolve('/tmp/root', 'nested', 'file.txt')
    )
    const dir = await mkdtemp(join(tmpdir(), 'orca-deskdive-test-'))
    try {
      const zip = makeZip([{ name: 'deskdive.exe', data: Buffer.from('binary') }])
      const files = await extractZipSafely(zip, dir)
      expect(files).toHaveLength(1)
      expect(await readFile(join(dir, 'deskdive.exe'), 'utf8')).toBe('binary')
      const compressed = makeZip([{ name: 'deskdive.exe', data: Buffer.from('binary'), method: 8 }])
      await expect(extractZipSafely(compressed, dir)).resolves.toHaveLength(1)
      const badZip = makeZip([{ name: '../escape.txt', data: Buffer.from('bad') }])
      await expect(extractZipSafely(badZip, dir)).rejects.toThrow(/unsafe path/)
      const bomb = makeZip([
        {
          name: 'deskdive.exe',
          data: Buffer.alloc(64 * 1024, 0x61),
          method: 8,
          uncompressedSize: 16
        }
      ])
      await expect(extractZipSafely(bomb, dir)).rejects.toThrow(
        /too large|size mismatch|could not be decompressed/
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('resolves an install directory or executable input to the DeskDive executable', () => {
    expect(resolveDeskDiveExecutableInput('C:\\DeskDive')).toBe('C:\\DeskDive\\deskdive.exe')
    expect(resolveDeskDiveExecutableInput('C:\\DeskDive\\')).toBe('C:\\DeskDive\\deskdive.exe')
    expect(resolveDeskDiveExecutableInput('C:\\DeskDive\\deskdive.exe')).toBe(
      'C:\\DeskDive\\deskdive.exe'
    )
    expect(resolveDeskDiveExecutableInput('')).toBe('')
  })

  it('atomically replaces an existing install directory and cleans up staging', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'orca-deskdive-replace-'))
    try {
      const installDir = join(dir, 'deskdive')
      const stagingDir = join(dir, 'deskdive.staging')
      await mkdir(installDir)
      await mkdir(stagingDir)
      await writeFile(join(installDir, 'old.txt'), 'old')
      await writeFile(join(stagingDir, 'deskdive.exe'), 'new')

      await replaceInstallDirectory(stagingDir, installDir)

      expect(await readFile(join(installDir, 'deskdive.exe'), 'utf8')).toBe('new')
      await expect(readFile(join(installDir, 'old.txt'))).rejects.toThrow()
      await expect(readFile(join(stagingDir, 'deskdive.exe'))).rejects.toThrow()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
