import type {
  ComputerProviderCapabilities,
  ComputerActionResult,
  ComputerSnapshotResult
} from '../../../shared/computer/computer-use-runtime-types'
import {
  DESKDIVE_SUPPORTED_VERSION,
  isVerifiedDeskDiveVersion
} from '../../../shared/computer/computer-provider-types'
import type { ComputerActionMethod, ComputerProvider } from '../computer-provider'
import { RuntimeClientError } from '../runtime-client-error'
import {
  buildDeskDiveActionArgs,
  buildDeskDiveObserveArgs,
  buildDeskDiveSnapshot,
  DESKDIVE_CAPABILITIES,
  extractDeskDiveActionResult,
  extractDeskDiveObservation,
  type DeskDiveActionState
} from './deskdive-mapping'
import { DeskDiveMcpClient } from './deskdive-mcp-client'
import type { DeskDiveToolResult } from './deskdive-mcp-types'

export class DeskDiveProviderClient implements ComputerProvider {
  private readonly client: DeskDiveMcpClient
  private readonly state: DeskDiveActionState = {
    envelope: null,
    observationId: null,
    lastWidth: 0,
    lastHeight: 0,
    sequence: 0
  }
  private connected = false
  private providerVersion = DESKDIVE_SUPPORTED_VERSION
  private lastSnapshot: ComputerSnapshotResult | null = null

  constructor(private readonly executablePath: string) {
    this.client = new DeskDiveMcpClient(executablePath)
  }

  private async ensureConnected(): Promise<void> {
    if (process.platform !== 'win32') {
      throw new RuntimeClientError(
        'unsupported_capability',
        'DeskDive provider is only supported on Windows'
      )
    }
    if (!this.executablePath) {
      throw new RuntimeClientError(
        'provider_not_configured',
        'DeskDive executable path is not configured; open Settings → Computer Use to install DeskDive.'
      )
    }
    if (this.connected) {
      return
    }
    const info = await this.client.connect()
    this.providerVersion = info.version || DESKDIVE_SUPPORTED_VERSION
    if (!isVerifiedDeskDiveVersion(this.providerVersion)) {
      await this.client.close()
      throw new RuntimeClientError(
        'provider_version_unverified',
        `DeskDive ${this.providerVersion} is not verified; only v${DESKDIVE_SUPPORTED_VERSION} is supported.`
      )
    }
    await this.client.requireTools()
    this.connected = true
  }

  async capabilities(): Promise<ComputerProviderCapabilities> {
    await this.ensureConnected()
    return DESKDIVE_CAPABILITIES(this.providerVersion)
  }

  async listApps(): Promise<never> {
    throw new RuntimeClientError(
      'unsupported_capability',
      'DeskDive does not provide app enumeration'
    )
  }

  async launchApp(): Promise<never> {
    throw new RuntimeClientError('unsupported_capability', 'DeskDive does not launch apps')
  }

  async listWindows(): Promise<never> {
    throw new RuntimeClientError(
      'unsupported_capability',
      'DeskDive does not provide window enumeration'
    )
  }

  async snapshot(params: Record<string, unknown>): Promise<ComputerSnapshotResult> {
    await this.ensureConnected()
    const result = await this.client.callTool('desktop_observe', buildDeskDiveObserveArgs(params))
    const observation = extractDeskDiveObservation(result, {
      noScreenshot: params.noScreenshot === true
    })
    this.state.envelope = observation.envelope
    this.state.observationId = observation.observationId
    this.state.lastWidth = observation.width
    this.state.lastHeight = observation.height
    this.state.sequence = 0
    const appHint = typeof params.app === 'string' && params.app ? params.app : 'Desktop'
    const snapshot = buildDeskDiveSnapshot(observation, appHint)
    this.lastSnapshot = snapshot
    return snapshot
  }

  async action(
    method: ComputerActionMethod,
    params: Record<string, unknown>
  ): Promise<ComputerActionResult> {
    await this.ensureConnected()
    const args = buildDeskDiveActionArgs(method, params, this.state)
    const result = await this.callDesktopAct(args)
    const observation = extractDeskDiveObservation(result)
    if (observation.screenshot || observation.structured || observation.observationId !== null) {
      this.state.envelope = observation.envelope ?? this.state.envelope
      this.state.observationId = observation.observationId ?? this.state.observationId
      if (observation.width > 0) {
        this.state.lastWidth = observation.width
      }
      if (observation.height > 0) {
        this.state.lastHeight = observation.height
      }
      this.state.sequence = 0
    }
    const actionResult = extractDeskDiveActionResult(result, this.lastSnapshot)
    this.lastSnapshot = {
      snapshot: actionResult.snapshot,
      screenshot: actionResult.screenshot,
      screenshotStatus: actionResult.screenshotStatus
    }
    return actionResult
  }

  private async callDesktopAct(args: Record<string, unknown>): Promise<DeskDiveToolResult> {
    try {
      return await this.client.callTool('desktop_act', args)
    } catch (error) {
      if (error instanceof RuntimeClientError) {
        throw error
      }
      throw new RuntimeClientError(
        'accessibility_error',
        error instanceof Error ? error.message : String(error)
      )
    }
  }

  shutdown(): void {
    void (async () => {
      if (this.connected) {
        try {
          await this.client.callTool('session_stop', {})
        } catch {
          // Best effort; always terminate the MCP process below.
        }
      }
      await this.client.close()
    })()
    this.connected = false
  }
}
