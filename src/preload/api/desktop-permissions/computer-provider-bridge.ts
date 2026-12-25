import { ipcRenderer } from 'electron'
import type { ComputerProviderPreference } from '../../../shared/computer/computer-provider-types'
import type { PreloadApi } from '../../api-types'

export const computerProviderApi = {
  getStatus: () => ipcRenderer.invoke('computerProvider:getStatus'),
  probe: (args?: { executablePath?: string }) => ipcRenderer.invoke('computerProvider:probe', args),
  configure: (args: {
    computerUseProvider?: ComputerProviderPreference
    deskdiveExecutablePath?: string
  }) => ipcRenderer.invoke('computerProvider:configure', args),
  install: (args?: { installDir?: string }) => ipcRenderer.invoke('computerProvider:install', args),
  checkUpdate: () => ipcRenderer.invoke('computerProvider:checkUpdate')
} satisfies PreloadApi['computerProvider']
