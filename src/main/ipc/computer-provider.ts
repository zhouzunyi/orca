import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
import type {
  ComputerDeskDiveInstallResult,
  ComputerProviderPreference,
  ComputerProviderProbeResult,
  ComputerProviderStatus,
  ComputerProviderUpdateCheckResult
} from '../../shared/computer/computer-provider-types'
import {
  checkComputerProviderUpdate,
  configureComputerProvider,
  defaultDeskDiveInstallDir,
  getComputerProviderStatus,
  installComputerProvider,
  probeComputerProvider
} from '../computer/computer-provider-service'

export function registerComputerProviderHandlers(ipc: IpcHandleRegistrar = ipcMain): void {
  ipc.handle('computerProvider:getStatus', (): Promise<ComputerProviderStatus> =>
    getComputerProviderStatus()
  )
  ipc.handle(
    'computerProvider:probe',
    (_event, args?: { executablePath?: string }): Promise<ComputerProviderProbeResult> =>
      probeComputerProvider(args?.executablePath)
  )
  ipc.handle(
    'computerProvider:configure',
    (
      _event,
      args: {
        computerUseProvider?: ComputerProviderPreference
        deskdiveExecutablePath?: string
      }
    ): Promise<ComputerProviderStatus> => configureComputerProvider(args)
  )
  ipc.handle(
    'computerProvider:install',
    (_event, args?: { installDir?: string }): Promise<ComputerDeskDiveInstallResult> =>
      installComputerProvider(args?.installDir ?? defaultDeskDiveInstallDir())
  )
  ipc.handle('computerProvider:checkUpdate', (): Promise<ComputerProviderUpdateCheckResult> =>
    checkComputerProviderUpdate()
  )
}
