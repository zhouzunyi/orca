import { readComputerProviderConfig } from '../../../../shared/computer/computer-provider-types'
import { applyNativeChatSessionOptionSettingsMutation } from '../../../../shared/native-chat/input/session-options/native-chat-session-option-defaults'
import type { NativeChatSessionOptionSettingsMutation } from '../../../../shared/native-chat/input/native-chat-session-options'
import { applyPRBotAuthorOverride } from '../../../../shared/source-control/review-comments/pr-bot-author-overrides'
import { projectHostOwnedSettings } from '../../../../shared/settings/host-owned-settings'
import {
  applyTerminalQuickCommandMutation,
  type TerminalQuickCommandMutation
} from '../../../../shared/terminal/quick-commands/terminal-quick-commands'
import type { TerminalQuickCommand } from '../../../../shared/terminal/quick-commands/terminal-quick-command-types'
import type { SettingsStore } from './runtime-client-settings-hook-reconcile'
import type {
  RuntimeClientSettings,
  RuntimeClientSettingsUpdate
} from './runtime-client-settings-shape'

export type DirectSettingsStore = SettingsStore | null | undefined

type ReadySettingsStore = {
  getSettings: NonNullable<SettingsStore['getSettings']>
  updateSettings: NonNullable<SettingsStore['updateSettings']>
}

function requireSettingsStore(store: DirectSettingsStore): ReadySettingsStore {
  if (!store?.getSettings || !store.updateSettings) {
    throw new Error('runtime_unavailable')
  }
  return { getSettings: store.getSettings, updateSettings: store.updateSettings }
}

export async function normalizeProviderSettingsUpdate(
  store: DirectSettingsStore,
  updates: RuntimeClientSettingsUpdate
): Promise<{
  updates: RuntimeClientSettingsUpdate
  syncProviderConfig: (() => void) | null
}> {
  if (updates.computerUseProvider === undefined && updates.deskdiveExecutablePath === undefined) {
    return { updates, syncProviderConfig: null }
  }
  const [{ validateComputerProviderSettingsChange }, { syncComputerProviderConfig }] =
    await Promise.all([
      import('../../../computer/computer-provider-settings-policy'),
      import('../../../computer/computer-provider-service')
    ])
  const settings = store?.getSettings?.()
  const hostSettings = projectHostOwnedSettings(settings ?? {})
  const validated = await validateComputerProviderSettingsChange(
    readComputerProviderConfig(hostSettings),
    updates
  )
  return { updates: { ...updates, ...validated }, syncProviderConfig: syncComputerProviderConfig }
}

export function readTerminalQuickCommands(store: DirectSettingsStore): TerminalQuickCommand[] {
  return requireSettingsStore(store).getSettings().terminalQuickCommands ?? []
}

export function writeTerminalQuickCommands(
  store: DirectSettingsStore,
  mutation: TerminalQuickCommandMutation
): TerminalQuickCommand[] {
  const settings = requireSettingsStore(store)
  const next = applyTerminalQuickCommandMutation(
    settings.getSettings().terminalQuickCommands ?? [],
    mutation
  )
  settings.updateSettings({ terminalQuickCommands: next }, { notifyListeners: true })
  return settings.getSettings().terminalQuickCommands ?? []
}

export function writePRBotAuthorOverride(
  store: DirectSettingsStore,
  args: { author: string; isBot: boolean },
  getSettings: () => RuntimeClientSettings
): RuntimeClientSettings {
  const settings = requireSettingsStore(store)
  const current = settings.getSettings().prBotAuthorOverrides
  settings.updateSettings(
    { prBotAuthorOverrides: applyPRBotAuthorOverride(current, args.author, args.isBot) },
    { notifyListeners: true }
  )
  return getSettings()
}

export function writeNativeChatSessionOptions(
  store: DirectSettingsStore,
  mutation: NativeChatSessionOptionSettingsMutation
): void {
  const settings = requireSettingsStore(store)
  const next = applyNativeChatSessionOptionSettingsMutation(
    settings.getSettings().nativeChatSessionOptions,
    mutation
  )
  if (next) {
    settings.updateSettings({ nativeChatSessionOptions: next }, { notifyListeners: true })
  }
}
