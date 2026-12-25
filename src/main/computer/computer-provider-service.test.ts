import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type * as DeskDiveProbe from './deskdive/deskdive-probe'
import type * as SidecarClient from './sidecar-transport/sidecar-client'

const { probeState, setComputerProviderConfig } = vi.hoisted(() => {
  const probeState: {
    ok: boolean
    version: string | null
    verifiedVersion: boolean
    message: string
  } = {
    ok: true,
    version: '0.4.2',
    verifiedVersion: true,
    message: 'DeskDive v0.4.2 is ready.'
  }
  return { probeState, setComputerProviderConfig: vi.fn() }
})

vi.mock('./deskdive/deskdive-probe', async (importOriginal) => {
  const actual = await importOriginal<typeof DeskDiveProbe>()
  return {
    ...actual,
    probeDeskDiveExecutable: vi.fn(async (executablePath: string) => ({
      executablePath,
      version: probeState.version,
      verifiedVersion: probeState.verifiedVersion,
      ok: probeState.ok,
      checks: [],
      message: probeState.message
    }))
  }
})

vi.mock('./sidecar-transport/sidecar-client', async (importOriginal) => {
  const actual = await importOriginal<typeof SidecarClient>()
  return { ...actual, setComputerProviderConfig }
})

import {
  installComputerProvider,
  reconcileComputerProviderSettingsAfterWrite,
  setComputerProviderStore
} from './computer-provider-service'

type TestSettings = {
  computerUseProvider?: 'auto' | 'macos-native' | 'desktop-script' | 'deskdive'
  deskdiveExecutablePath?: string
}

function memoryStore(initial: TestSettings) {
  const settings: TestSettings = { ...initial }
  const updateSettings = vi.fn(async (patch: TestSettings) => {
    Object.assign(settings, patch)
  })
  setComputerProviderStore({
    getSettings: () => settings,
    updateSettings
  })
  return { settings, updateSettings }
}

afterEach(() => {
  setComputerProviderStore(null)
  probeState.ok = true
  probeState.version = '0.4.2'
  probeState.verifiedVersion = true
  probeState.message = 'DeskDive v0.4.2 is ready.'
  vi.clearAllMocks()
})

describe('computer provider install/register and external settings reconciliation', () => {
  it('registers an existing executable read-only without overwriting its files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'orca-deskdive-service-'))
    try {
      const executablePath = join(dir, 'deskdive.exe')
      await writeFile(executablePath, 'user binary')
      const store = memoryStore({ computerUseProvider: 'auto', deskdiveExecutablePath: '' })

      const result = await installComputerProvider(executablePath)

      expect(result).toMatchObject({
        installed: true,
        executablePath,
        version: '0.4.2',
        verifiedVersion: true
      })
      expect(result.message).toMatch(/not modified/)
      expect(await readFile(executablePath, 'utf8')).toBe('user binary')
      expect(store.settings).toEqual({
        computerUseProvider: 'auto',
        deskdiveExecutablePath: executablePath
      })
      expect(setComputerProviderConfig).toHaveBeenLastCalledWith({
        computerUseProvider: 'auto',
        deskdiveExecutablePath: executablePath
      })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('refuses an unverified existing executable without changing settings', async () => {
    probeState.ok = false
    probeState.version = '0.4.3'
    probeState.verifiedVersion = false
    probeState.message = 'not verified'
    const store = memoryStore({ computerUseProvider: 'auto', deskdiveExecutablePath: '' })

    await expect(installComputerProvider('C:\\Tools\\deskdive.exe')).rejects.toMatchObject({
      code: 'provider_version_unverified'
    })
    expect(store.updateSettings).not.toHaveBeenCalled()
  })

  it('reverts an external provider settings write that fails probe or policy validation', async () => {
    probeState.ok = false
    probeState.version = null
    probeState.message = 'missing executable'
    const store = memoryStore({
      computerUseProvider: 'deskdive',
      deskdiveExecutablePath: 'C:\\Missing\\deskdive.exe'
    })

    await expect(
      reconcileComputerProviderSettingsAfterWrite({
        store: {
          getSettings: () => store.settings,
          updateSettings: store.updateSettings
        },
        before: { computerUseProvider: 'auto', deskdiveExecutablePath: '' }
      })
    ).rejects.toMatchObject({ code: 'provider_unavailable' })
    expect(store.settings).toEqual({
      computerUseProvider: 'auto',
      deskdiveExecutablePath: ''
    })
    expect(store.updateSettings).toHaveBeenCalledWith({
      computerUseProvider: 'auto',
      deskdiveExecutablePath: ''
    })
    expect(setComputerProviderConfig).toHaveBeenLastCalledWith({
      computerUseProvider: 'auto',
      deskdiveExecutablePath: ''
    })
  })
})
