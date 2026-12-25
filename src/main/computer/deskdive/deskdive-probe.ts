import { stat } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import { runProcess } from '@orca/process-host'
import {
  DESKDIVE_EXECUTABLE_NAME,
  DESKDIVE_SUPPORTED_VERSION,
  isVerifiedDeskDiveVersion,
  normalizeDeskDiveVersion,
  type ComputerProviderCheck,
  type ComputerProviderProbeResult
} from '../../../shared/computer/computer-provider-types'
import { RuntimeClientError } from '../runtime-client-error'
import { DeskDiveMcpClient } from './deskdive-mcp-client'

const PROBE_TIMEOUT_MS = 15_000

export function validateDeskDiveExecutablePath(
  executablePath: string,
  platform: NodeJS.Platform = process.platform
): string {
  if (platform !== 'win32') {
    throw new RuntimeClientError('unsupported_capability', 'DeskDive is only supported on Windows')
  }
  if (!executablePath || executablePath.includes('\0') || /[\r\n]/.test(executablePath)) {
    throw new RuntimeClientError('invalid_argument', 'DeskDive executable path is required')
  }
  const normalized = resolve(executablePath)
  if (extname(normalized).toLowerCase() !== '.exe') {
    throw new RuntimeClientError(
      'invalid_argument',
      'DeskDive executable must be a Windows .exe file'
    )
  }
  return normalized
}

export async function probeDeskDiveExecutable(
  executablePath: string,
  options: { platform?: NodeJS.Platform; timeoutMs?: number } = {}
): Promise<ComputerProviderProbeResult> {
  const platform = options.platform ?? process.platform
  const timeoutMs = options.timeoutMs ?? PROBE_TIMEOUT_MS
  let normalized: string
  try {
    normalized = validateDeskDiveExecutablePath(executablePath, platform)
  } catch (error) {
    return {
      executablePath,
      version: null,
      verifiedVersion: false,
      ok: false,
      checks: [
        {
          id: 'path',
          ok: false,
          detail: error instanceof Error ? error.message : String(error)
        }
      ],
      message: error instanceof Error ? error.message : String(error)
    }
  }
  const info = await stat(normalized).catch(() => null)
  if (!info?.isFile() || !normalized.toLowerCase().endsWith(DESKDIVE_EXECUTABLE_NAME)) {
    const message = `DeskDive executable not found or not named ${DESKDIVE_EXECUTABLE_NAME}: ${normalized}`
    return {
      executablePath: normalized,
      version: null,
      verifiedVersion: false,
      ok: false,
      checks: [{ id: 'path', ok: false, detail: message }],
      message
    }
  }
  const checks: ComputerProviderCheck[] = [{ id: 'path', ok: true, detail: normalized }]
  let version: string | null = null
  const versionResult = await runProcess({
    program: normalized,
    args: ['--version'],
    timeoutMs
  }).catch(() => null)
  if (versionResult && versionResult.code === 0) {
    version =
      normalizeDeskDiveVersion(versionResult.stdout) ??
      normalizeDeskDiveVersion(/deskdive\s+v?([0-9.]+)/i.exec(versionResult.stdout)?.[1])
  }
  const verifiedVersion = isVerifiedDeskDiveVersion(version)
  checks.push({
    id: 'version',
    ok: verifiedVersion,
    detail: version
      ? verifiedVersion
        ? `v${version}`
        : `v${version} is not verified; only v${DESKDIVE_SUPPORTED_VERSION} is supported`
      : `could not read DeskDive version${versionResult?.stderr ? `: ${versionResult.stderr.trim().slice(0, 200)}` : ''}`
  })
  const doctorResult = await runProcess({
    program: normalized,
    args: ['doctor', '--json'],
    timeoutMs
  }).catch(() => null)
  let doctorOk = false
  let doctorDetail = 'doctor --json did not run'
  if (doctorResult?.code === 0) {
    try {
      const parsed: unknown = JSON.parse(doctorResult.stdout)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const status =
          'status' in parsed && typeof parsed.status === 'string' ? parsed.status : undefined
        const checks =
          'checks' in parsed && Array.isArray(parsed.checks)
            ? parsed.checks.filter(
                (check): check is { ok?: boolean; status?: string } =>
                  typeof check === 'object' && check !== null
              )
            : []
        doctorOk =
          status === 'ok' ||
          (checks.length > 0 && checks.every((check) => check.ok === true || check.status === 'ok'))
        doctorDetail = doctorOk ? 'status: ok' : `status: ${status ?? 'unknown'}`
      } else {
        doctorDetail = 'doctor --json output was not a JSON object'
      }
    } catch {
      doctorDetail = 'doctor --json output was not valid JSON'
    }
  } else if (doctorResult) {
    doctorDetail = `doctor exited with code ${doctorResult.code ?? 'unknown'}`
  }
  checks.push({ id: 'doctor', ok: doctorOk, detail: doctorDetail })

  let mcpOk = false
  let mcpDetail = 'MCP handshake was not attempted'
  if (verifiedVersion) {
    const client = new DeskDiveMcpClient(normalized, timeoutMs)
    try {
      const info = await client.connect()
      const tools = await client.requireTools()
      mcpOk = true
      mcpDetail = `connected to ${info.name} ${info.version || version}; ${tools.length} tools`
    } catch (error) {
      mcpDetail = error instanceof Error ? error.message : String(error)
    } finally {
      await client.close().catch(() => {})
    }
  } else {
    mcpDetail = 'skipped because version is not verified'
  }
  checks.push({ id: 'mcp', ok: mcpOk, detail: mcpDetail })

  const ok = checks.every((check) => check.ok)
  const message = ok
    ? `DeskDive v${version} is ready.`
    : !verifiedVersion && version
      ? `DeskDive v${version} is not verified; only v${DESKDIVE_SUPPORTED_VERSION} is supported.`
      : (checks.find((check) => !check.ok)?.detail ?? 'DeskDive probe failed.')
  return { executablePath: normalized, version, verifiedVersion, ok, checks, message }
}
