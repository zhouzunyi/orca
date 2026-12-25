import type {
  ComputerActionResult,
  ComputerLaunchAppResult,
  ComputerListAppsResult,
  ComputerListWindowsResult,
  ComputerProviderCapabilities,
  ComputerSnapshotResult
} from '../../shared/computer/computer-use-runtime-types'

export type ComputerActionMethod =
  | 'click'
  | 'performSecondaryAction'
  | 'scroll'
  | 'drag'
  | 'typeText'
  | 'pressKey'
  | 'hotkey'
  | 'pasteText'
  | 'setValue'

export type ComputerProvider = {
  capabilities(): Promise<ComputerProviderCapabilities>
  listApps(): Promise<ComputerListAppsResult>
  launchApp(params: unknown): Promise<ComputerLaunchAppResult>
  listWindows(params: unknown): Promise<ComputerListWindowsResult>
  snapshot(params: Record<string, unknown>): Promise<ComputerSnapshotResult>
  action(
    method: ComputerActionMethod,
    params: Record<string, unknown>
  ): Promise<ComputerActionResult>
  shutdown(): void | Promise<void>
}
