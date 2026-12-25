import { describe, expect, it } from 'vitest'
import { SettingsUpdate } from '../rpc-contract/client-ui/client-settings-params'
import {
  PAIRED_DESKTOP_ONLY_HOST_SETTING_KEYS,
  projectHostOwnedSettings,
  resolveHostOwnedSetting,
  settingScope
} from './host-owned-settings'
import { isPortableSettingKey } from './settings-file/portable-settings'

describe('host-owned settings schema and projection', () => {
  it('declares experimentalSlackQuestionCards as host-owned with false default and strict RPC update shape', () => {
    expect(settingScope('experimentalSlackQuestionCards')).toBe('host')
    expect(resolveHostOwnedSetting({}, 'experimentalSlackQuestionCards')).toBe(false)
    expect(
      resolveHostOwnedSetting(
        { experimentalSlackQuestionCards: true },
        'experimentalSlackQuestionCards'
      )
    ).toBe(true)

    const projectedDefault = projectHostOwnedSettings({})
    expect(projectedDefault.experimentalSlackQuestionCards).toBe(false)
    expect(projectedDefault.hostSettingWrites).toContain('experimentalSlackQuestionCards')

    const projectedOn = projectHostOwnedSettings({ experimentalSlackQuestionCards: true })
    expect(projectedOn.experimentalSlackQuestionCards).toBe(true)

    expect(SettingsUpdate.parse({ experimentalSlackQuestionCards: true })).toEqual({
      experimentalSlackQuestionCards: true
    })
    expect(() => SettingsUpdate.parse({ experimentalSlackQuestionCards: 'yes' })).toThrow()
  })

  it('keeps provider selection and local install path host-owned, desktop-only and non-portable', () => {
    expect(settingScope('computerUseProvider')).toBe('host')
    expect(settingScope('deskdiveExecutablePath')).toBe('host')
    expect(resolveHostOwnedSetting({}, 'computerUseProvider')).toBe('auto')
    expect(resolveHostOwnedSetting({}, 'deskdiveExecutablePath')).toBe('')
    expect(PAIRED_DESKTOP_ONLY_HOST_SETTING_KEYS).toContain('computerUseProvider')
    expect(PAIRED_DESKTOP_ONLY_HOST_SETTING_KEYS).toContain('deskdiveExecutablePath')
    expect(isPortableSettingKey('computerUseProvider')).toBe(false)
    expect(isPortableSettingKey('deskdiveExecutablePath')).toBe(false)
    expect(
      SettingsUpdate.parse({
        computerUseProvider: 'deskdive',
        deskdiveExecutablePath: 'C:\\Users\\me\\AppData\\Local\\Orca\\deskdive\\deskdive.exe'
      })
    ).toEqual({
      computerUseProvider: 'deskdive',
      deskdiveExecutablePath: 'C:\\Users\\me\\AppData\\Local\\Orca\\deskdive\\deskdive.exe'
    })
    expect(() => SettingsUpdate.parse({ computerUseProvider: 'unknown' })).toThrow()
    expect(() => SettingsUpdate.parse({ deskdiveExecutablePath: 'a\nb' })).toThrow()
  })
})
