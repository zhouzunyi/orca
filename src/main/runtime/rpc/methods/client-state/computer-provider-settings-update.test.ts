import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type * as SidecarClient from '../../../../computer/sidecar-transport/sidecar-client'
import { ORCHESTRATION_PERSON_APPROVALS_CLIENT_CAPABILITY } from '../../../../../shared/orchestration/orchestration-runtime-capabilities'
import { Store } from '../../../../persistence/loading-store/store'
import {
  closeTestStores,
  createSqliteTestStore
} from '../../../../persistence/persistence-test-harness'
import { OrcaRuntimeService } from '../../../orca-runtime'
import { RpcDispatcher } from '../../dispatcher'
import { CLIENT_UI_METHODS } from './client-ui'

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

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0-test', isPackaged: false },
  safeStorage: { isEncryptionAvailable: () => false }
}))

vi.mock('../../../../claude/agent-view/agent-view-service', () => ({
  getClaudeAgentViewService: () => ({ reconcile: async () => {} })
}))

vi.mock('../../../../computer/deskdive/deskdive-probe', () => ({
  probeDeskDiveExecutable: vi.fn(async (executablePath: string) => ({
    executablePath,
    version: probeState.version,
    verifiedVersion: probeState.verifiedVersion,
    ok: probeState.ok,
    checks: [],
    message: probeState.message
  }))
}))

vi.mock('../../../../computer/sidecar-transport/sidecar-client', async (importOriginal) => {
  const actual = await importOriginal<typeof SidecarClient>()
  return { ...actual, setComputerProviderConfig }
})

let directory: string

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'orca-provider-settings-update-'))
})

afterEach(async () => {
  const { setComputerProviderStore } =
    await import('../../../../computer/computer-provider-service')
  setComputerProviderStore(null)
  await closeTestStores()
  rmSync(directory, { recursive: true, force: true })
  vi.clearAllMocks()
})

it('validates provider settings.update through probe and syncs the sidecar config', async () => {
  const store = createSqliteTestStore(Store, { dataFile: join(directory, 'state.json') })
  const runtime = new OrcaRuntimeService(store)
  const { setComputerProviderStore } =
    await import('../../../../computer/computer-provider-service')
  setComputerProviderStore({
    getSettings: () => store.getSettings(),
    updateSettings: async (patch) => {
      store.updateSettings(patch, { notifyListeners: true })
    }
  })
  const update = (params: unknown) =>
    new RpcDispatcher({ runtime, methods: CLIENT_UI_METHODS }).dispatch(
      { id: 'settings', authToken: 'test', method: 'settings.update', params },
      {
        callerScope: { kind: 'runtime-paired', grants: [] },
        pairedDeviceId: 'desktop-1',
        clientCapabilities: [ORCHESTRATION_PERSON_APPROVALS_CLIENT_CAPABILITY]
      }
    )
  setComputerProviderConfig.mockClear()

  // A failing probe is refused before persistence and never syncs the sidecar.
  probeState.ok = false
  probeState.version = null
  probeState.message = 'DeskDive executable not found'
  await expect(
    update({ computerUseProvider: 'deskdive', deskdiveExecutablePath: 'C:\\missing\\deskdive.exe' })
  ).resolves.toMatchObject({ ok: false, error: { code: 'provider_unavailable' } })
  await expect(update({ computerUseProvider: 'deskdive' })).resolves.toMatchObject({
    ok: false,
    error: { code: 'provider_not_configured' }
  })
  expect(store.getSettings().computerUseProvider).toBe('auto')
  expect(store.getSettings().deskdiveExecutablePath).toBe('')
  expect(setComputerProviderConfig).not.toHaveBeenCalled()

  probeState.ok = true
  probeState.version = '0.4.2'
  probeState.verifiedVersion = true
  probeState.message = 'DeskDive v0.4.2 is ready.'
  await expect(
    update({
      computerUseProvider: 'deskdive',
      deskdiveExecutablePath: 'C:\\DeskDive\\deskdive.exe'
    })
  ).resolves.toMatchObject({ ok: true })
  expect(store.getSettings()).toMatchObject({
    computerUseProvider: 'deskdive',
    deskdiveExecutablePath: 'C:\\DeskDive\\deskdive.exe'
  })
  expect(setComputerProviderConfig).toHaveBeenCalledWith({
    computerUseProvider: 'deskdive',
    deskdiveExecutablePath: 'C:\\DeskDive\\deskdive.exe'
  })
})
