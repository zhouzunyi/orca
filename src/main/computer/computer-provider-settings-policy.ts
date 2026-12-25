import {
  ComputerProviderPreferenceSchema,
  DeskDiveExecutablePathSchema
} from '../../shared/computer/computer-provider-settings'
import type { ComputerProviderConfig } from '../../shared/computer/computer-provider-types'
import { assertTeamAllowsComputerUse } from './computer-team-policy'
import { probeDeskDiveExecutable } from './deskdive/deskdive-probe'
import { RuntimeClientError } from './runtime-client-error'

export type ComputerProviderSettingsPatch = {
  computerUseProvider?: unknown
  deskdiveExecutablePath?: unknown
}

export function hasComputerProviderSettingsPatch(patch: ComputerProviderSettingsPatch): boolean {
  return patch.computerUseProvider !== undefined || patch.deskdiveExecutablePath !== undefined
}

export async function validateComputerProviderSettingsChange(
  current: ComputerProviderConfig,
  patch: ComputerProviderSettingsPatch
): Promise<ComputerProviderConfig> {
  assertTeamAllowsComputerUse()
  if (!hasComputerProviderSettingsPatch(patch)) {
    return { ...current }
  }
  const next: ComputerProviderConfig = { ...current }
  if (patch.computerUseProvider !== undefined) {
    const parsed = ComputerProviderPreferenceSchema.safeParse(patch.computerUseProvider)
    if (!parsed.success) {
      throw new RuntimeClientError('invalid_argument', 'Invalid computerUseProvider value')
    }
    next.computerUseProvider = parsed.data
  }
  if (patch.deskdiveExecutablePath !== undefined) {
    const parsed = DeskDiveExecutablePathSchema.safeParse(patch.deskdiveExecutablePath)
    if (!parsed.success) {
      throw new RuntimeClientError('invalid_argument', 'Invalid deskdiveExecutablePath value')
    }
    next.deskdiveExecutablePath = parsed.data
  }
  if (patch.deskdiveExecutablePath !== undefined || next.computerUseProvider === 'deskdive') {
    if (next.deskdiveExecutablePath) {
      const probe = await probeDeskDiveExecutable(next.deskdiveExecutablePath)
      if (!probe.ok) {
        const code =
          probe.version && !probe.verifiedVersion
            ? 'provider_version_unverified'
            : 'provider_unavailable'
        throw new RuntimeClientError(code, probe.message ?? 'DeskDive probe failed.')
      }
    } else if (next.computerUseProvider === 'deskdive') {
      throw new RuntimeClientError(
        'provider_not_configured',
        'Install DeskDive before enabling the optional provider.'
      )
    }
  }
  return next
}
