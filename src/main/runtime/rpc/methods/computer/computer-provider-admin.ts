import { InvalidArgumentError, type RpcContext } from '../../core'
import { isPersonCaller } from '../orchestration/access/worker-approval-access'

const PROVIDER_ADMIN_MESSAGE = 'Change DeskDive provider settings from Orca Settings on desktop.'

export type ComputerProviderAdminContext = Pick<
  RpcContext,
  'caller' | 'callerScope' | 'clientKind' | 'plugin' | 'clientCapabilities' | 'orchestrationCaller'
>

export function isComputerProviderAdminCaller(context: ComputerProviderAdminContext): boolean {
  if (context.plugin || context.clientKind === 'mobile') {
    return false
  }
  const scope = context.callerScope
  if (scope === undefined || scope.kind === 'owner') {
    return context.caller?.kind === 'desktop'
  }
  if (scope.kind !== 'runtime-paired' || scope.browser) {
    return false
  }
  return (
    context.caller?.kind === 'paired-device' &&
    context.caller.agent !== true &&
    isPersonCaller(context)
  )
}

export function assertComputerProviderAdminCaller(context: ComputerProviderAdminContext): void {
  if (!isComputerProviderAdminCaller(context)) {
    throw new InvalidArgumentError(PROVIDER_ADMIN_MESSAGE)
  }
}
