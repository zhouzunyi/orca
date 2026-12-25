import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_COMPUTER_PROVIDER_CONFIG,
  type ComputerProviderConfig
} from '../../shared/computer/computer-provider-types'
import { validateComputerProviderSettingsChange } from './computer-provider-settings-policy'

const { probeState, teamState } = vi.hoisted(() => {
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
  const teamState: {
    capabilities: { flags: Record<string, boolean> } | undefined
  } = { capabilities: undefined }
  return { probeState, teamState }
})

vi.mock('./deskdive/deskdive-probe', () => ({
  probeDeskDiveExecutable: vi.fn(async (executablePath: string) => ({
    executablePath,
    version: probeState.version,
    verifiedVersion: probeState.verifiedVersion,
    ok: probeState.ok,
    checks: [],
    message: probeState.message
  }))
}))

vi.mock('../orca-profiles/cloud-auth/active-team-capabilities', () => ({
  getActiveTeamCapabilities: () => teamState.capabilities
}))

const current: ComputerProviderConfig = { ...DEFAULT_COMPUTER_PROVIDER_CONFIG }
const executablePath = 'C:\\DeskDive\\deskdive.exe'

afterEach(() => {
  probeState.ok = true
  probeState.version = '0.4.2'
  probeState.verifiedVersion = true
  probeState.message = 'DeskDive v0.4.2 is ready.'
  teamState.capabilities = undefined
})

describe('validateComputerProviderSettingsChange', () => {
  it('requires a configured path before enabling DeskDive', async () => {
    await expect(
      validateComputerProviderSettingsChange(current, { computerUseProvider: 'deskdive' })
    ).rejects.toMatchObject({ code: 'provider_not_configured' })
  })

  it('rejects failed probes and unverified versions before writing', async () => {
    probeState.ok = false
    probeState.version = null
    probeState.message = 'deskdive.exe not found'
    await expect(
      validateComputerProviderSettingsChange(current, { deskdiveExecutablePath: executablePath })
    ).rejects.toMatchObject({ code: 'provider_unavailable' })

    probeState.ok = false
    probeState.version = '0.4.3'
    probeState.verifiedVersion = false
    probeState.message = '0.4.3 is not verified'
    await expect(
      validateComputerProviderSettingsChange(current, { deskdiveExecutablePath: executablePath })
    ).rejects.toMatchObject({ code: 'provider_version_unverified' })
  })

  it('applies team policy before writing provider settings', async () => {
    teamState.capabilities = { flags: { 'desktop.computerUse': false } }
    await expect(
      validateComputerProviderSettingsChange(current, {
        computerUseProvider: 'deskdive',
        deskdiveExecutablePath: executablePath
      })
    ).rejects.toMatchObject({ code: 'computer_use_disabled' })
  })

  it('accepts a verified DeskDive path and validates value types', async () => {
    await expect(
      validateComputerProviderSettingsChange(current, {
        computerUseProvider: 'deskdive',
        deskdiveExecutablePath: executablePath
      })
    ).resolves.toEqual({
      computerUseProvider: 'deskdive',
      deskdiveExecutablePath: executablePath
    })
    await expect(
      validateComputerProviderSettingsChange(current, { computerUseProvider: 'unknown' })
    ).rejects.toMatchObject({ code: 'invalid_argument' })
    await expect(
      validateComputerProviderSettingsChange(current, { deskdiveExecutablePath: 'a\nb' })
    ).rejects.toMatchObject({ code: 'invalid_argument' })
  })
})
