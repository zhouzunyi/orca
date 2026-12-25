import { useCallback, useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import {
  classifyDeskDivePathInput,
  resolveDeskDiveExecutableInput,
  type ComputerProviderStatus,
  type ComputerProviderUpdateCheckResult
} from '../../../../../shared/computer/computer-provider-types'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { SettingsRow } from '../form-controls/SettingsFormControls'
import { useTranslate } from '@/i18n/use-translate'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'

export function ComputerUseProviderSection(): React.JSX.Element {
  const t = useTranslate()
  const [status, setStatus] = useState<ComputerProviderStatus | null>(null)
  const [installDir, setInstallDir] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [updateInfo, setUpdateInfo] = useState<ComputerProviderUpdateCheckResult | null>(null)

  const load = useCallback(async (): Promise<void> => {
    try {
      const next = await window.api.computerProvider.getStatus()
      setStatus(next)
    } catch (cause) {
      setError(
        readIpcErrorDetail(cause) ??
          t('settings.computerUseProvider.loadFailed', 'Could not load Computer Use backend status')
      )
    }
    setLoading(false)
  }, [t])

  useEffect(() => {
    void load()
  }, [load])

  const run = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      await work()
    } catch (cause) {
      setError(
        readIpcErrorDetail(cause) ??
          t('settings.computerUseProvider.actionFailed', 'Computer Use backend action failed')
      )
    }
    setBusy(false)
    await load()
  }

  if (loading && !status) {
    return (
      <SettingsGroup title={t('settings.computerUseProvider.title', 'Computer Use backend')}>
        <SettingsRow
          label={t('settings.computerUseProvider.loading', 'Checking backend status...')}
          control={null}
        />
      </SettingsGroup>
    )
  }

  if (!status || !status.deskdive.supported) {
    return (
      <SettingsGroup title={t('settings.computerUseProvider.title', 'Computer Use backend')}>
        <SettingsRow
          label={t(
            'settings.computerUseProvider.notSupported',
            'DeskDive optional backend is only supported on Windows.'
          )}
          control={null}
        />
      </SettingsGroup>
    )
  }

  const deskdive = status.deskdive
  const enabled = status.preference === 'deskdive'
  const pathForAction = resolveDeskDiveExecutableInput(installDir.trim() || deskdive.executablePath)

  return (
    <SettingsGroup
      title={t('settings.computerUseProvider.title', 'Computer Use backend')}
      description={t(
        'settings.computerUseProvider.description',
        'Choose the built-in backend or install DeskDive as an optional Windows provider.'
      )}
    >
      <SettingsRow
        label={
          enabled
            ? t('settings.computerUseProvider.deskdiveBackend', 'DeskDive (optional)')
            : t('settings.computerUseProvider.defaultBackend', 'Default built-in backend')
        }
        description={
          enabled
            ? t(
                'settings.computerUseProvider.enabledDescription',
                'DeskDive is the active Computer Use provider for this host.'
              )
            : t(
                'settings.computerUseProvider.defaultDescription',
                'Existing Computer Use remains the default provider.'
              )
        }
        control={
          enabled ? (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await window.api.computerProvider.configure({ computerUseProvider: 'auto' })
                  setMessage(
                    t(
                      'settings.computerUseProvider.disabledMessage',
                      'Switched back to the default backend.'
                    )
                  )
                })
              }
            >
              {t('settings.computerUseProvider.disable', 'Use default backend')}
            </Button>
          ) : (
            <Button
              size="sm"
              disabled={busy || !deskdive.installed}
              onClick={() =>
                void run(async () => {
                  await window.api.computerProvider.configure({ computerUseProvider: 'deskdive' })
                  setMessage(
                    t(
                      'settings.computerUseProvider.enabledMessage',
                      'DeskDive is enabled for new Computer Use requests.'
                    )
                  )
                })
              }
            >
              {t('settings.computerUseProvider.enable', 'Enable DeskDive')}
            </Button>
          )
        }
      />
      <SettingsRow
        label={t('settings.computerUseProvider.installTitle', 'DeskDive installation')}
        description={
          deskdive.installed
            ? t('settings.computerUseProvider.installedVersion', '{{path}} · v{{version}}', {
                path: deskdive.executablePath,
                version: deskdive.version ?? '?'
              })
            : (deskdive.message ?? t('settings.computerUseProvider.notInstalled', 'Not installed'))
        }
        control={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Input
              value={installDir}
              onChange={(event) => setInstallDir(event.target.value)}
              placeholder={t(
                'settings.computerUseProvider.pathPlaceholder',
                'Install directory or path to deskdive.exe (default: Local AppData\\Orca\\deskdive)'
              )}
              className="w-64"
              aria-label={t(
                'settings.computerUseProvider.pathLabel',
                'DeskDive install directory or executable path'
              )}
            />
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const raw = installDir.trim()
                  const parsed = raw ? classifyDeskDivePathInput(raw) : null
                  const input =
                    parsed?.kind === 'executable'
                      ? parsed.executablePath
                      : parsed?.kind === 'directory'
                        ? parsed.path
                        : undefined
                  const result = await window.api.computerProvider.install(
                    input ? { installDir: input } : undefined
                  )
                  setMessage(result.message)
                })
              }
            >
              <RefreshCw className={busy ? 'size-3.5 animate-spin' : 'size-3.5'} />
              {busy
                ? t('settings.computerUseProvider.installing', 'Downloading and verifying...')
                : t('settings.computerUseProvider.download', 'Download and install DeskDive')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy || !pathForAction}
              onClick={() =>
                void run(async () => {
                  const result = await window.api.computerProvider.probe({
                    executablePath: pathForAction
                  })
                  setMessage(result.message)
                })
              }
            >
              {t('settings.computerUseProvider.check', 'Test installation')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const result = await window.api.computerProvider.checkUpdate()
                  setUpdateInfo(result)
                })
              }
            >
              {t('settings.computerUseProvider.checkUpdate', 'Check for updates')}
            </Button>
          </div>
        }
      />
      {updateInfo ? (
        <SettingsRow
          label={t('settings.computerUseProvider.updateTitle', 'DeskDive version status')}
          description={updateInfo.message}
          control={null}
        />
      ) : null}
      {message ? (
        <SettingsRow
          label={t('settings.computerUseProvider.statusTitle', 'Backend status')}
          description={message}
          control={null}
        />
      ) : null}
      {error ? (
        <SettingsRow
          label={t('settings.computerUseProvider.errorTitle', 'Backend error')}
          description={error}
          control={null}
        />
      ) : null}
      <SettingsRow
        label={t('settings.computerUseProvider.riskTitle', 'Third-party app risk')}
        description={t(
          'settings.computerUseProvider.risk',
          'DeskDive is an unsigned third-party desktop app. Only install from the official GitHub Release, verify SHA-256, confirm the install path, and keep Orca permissions and DeskDive confirmations enabled.'
        )}
        control={
          <span className="text-xs text-muted-foreground">
            {deskdive.verifiedVersion
              ? t('settings.computerUseProvider.ready', 'Ready')
              : t('settings.computerUseProvider.unverified', 'Unverified version')}
          </span>
        }
      />
    </SettingsGroup>
  )
}
