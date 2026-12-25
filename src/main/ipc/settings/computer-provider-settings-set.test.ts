import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { closeTestStores, createStore, testState } from '../../persistence/persistence-test-harness'
import { handleSettingsSet } from './settings-set-handler'

const { probeState } = vi.hoisted(() => {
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
  return { probeState }
})

vi.mock('electron', () => ({ nativeTheme: {} }))
vi.mock('../../computer/deskdive/deskdive-probe', () => ({
  probeDeskDiveExecutable: vi.fn(async (executablePath: string) => ({
    executablePath,
    version: probeState.version,
    verifiedVersion: probeState.verifiedVersion,
    ok: probeState.ok,
    checks: [],
    message: probeState.message
  }))
}))

beforeEach(() => {
  testState.dir = mkdtempSync(join(tmpdir(), 'computer-provider-ipc-'))
})

afterEach(async () => {
  probeState.ok = true
  probeState.version = '0.4.2'
  probeState.verifiedVersion = true
  probeState.message = 'DeskDive v0.4.2 is ready.'
  await closeTestStores()
  rmSync(testState.dir, { recursive: true, force: true })
})

const event = { sender: { id: 7 } }

it('rejects invalid provider settings from the local settings IPC path before persisting', async () => {
  const store = createStore()
  probeState.ok = false
  probeState.version = null
  probeState.message = 'DeskDive executable not found'
  await expect(
    handleSettingsSet(store, undefined, event, {
      computerUseProvider: 'deskdive',
      deskdiveExecutablePath: 'C:\\missing\\deskdive.exe'
    })
  ).rejects.toMatchObject({ code: 'provider_unavailable' })
  expect(store.getSettings().computerUseProvider).toBe('auto')
  expect(store.getSettings().deskdiveExecutablePath).toBe('')

  probeState.ok = true
  probeState.version = '0.4.2'
  probeState.verifiedVersion = true
  probeState.message = 'DeskDive v0.4.2 is ready.'
  const applySideEffects = vi.fn(async () => {})
  const { sanitizedArgs } = await handleSettingsSet(
    store,
    undefined,
    event,
    {
      computerUseProvider: 'deskdive',
      deskdiveExecutablePath: 'C:\\DeskDive\\deskdive.exe'
    },
    undefined,
    { applySideEffects }
  )
  expect(applySideEffects).toHaveBeenCalledWith(
    expect.objectContaining({ providerSettingsValidated: true })
  )
  expect(sanitizedArgs).toMatchObject({
    computerUseProvider: 'deskdive',
    deskdiveExecutablePath: 'C:\\DeskDive\\deskdive.exe'
  })
  expect(store.getSettings()).toMatchObject({
    computerUseProvider: 'deskdive',
    deskdiveExecutablePath: 'C:\\DeskDive\\deskdive.exe'
  })
})
