import type {
  ComputerDeskDiveInstallResult,
  ComputerProviderPreference,
  ComputerProviderProbeResult,
  ComputerProviderStatus,
  ComputerProviderUpdateCheckResult
} from '../../../shared/computer/computer-provider-types'

export type ComputerProviderApi = {
  getStatus: () => Promise<ComputerProviderStatus>
  probe: (args?: { executablePath?: string }) => Promise<ComputerProviderProbeResult>
  configure: (args: {
    computerUseProvider?: ComputerProviderPreference
    deskdiveExecutablePath?: string
  }) => Promise<ComputerProviderStatus>
  install: (args?: { installDir?: string }) => Promise<ComputerDeskDiveInstallResult>
  checkUpdate: () => Promise<ComputerProviderUpdateCheckResult>
}
