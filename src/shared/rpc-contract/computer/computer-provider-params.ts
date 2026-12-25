import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { COMPUTER_PROVIDER_IDS } from '../../computer/computer-provider-types'

export const ComputerProviderStatusParams = lazyZodSchema(() => z.object({}))

export const ComputerProviderProbeParams = lazyZodSchema(() =>
  z
    .object({
      executablePath: z.string().max(4096).optional()
    })
    .strict()
)

export const ComputerProviderConfigureParams = lazyZodSchema(() =>
  z
    .object({
      computerUseProvider: z.enum(['auto', ...COMPUTER_PROVIDER_IDS]).optional(),
      deskdiveExecutablePath: z.string().max(4096).optional()
    })
    .strict()
)

export const ComputerProviderInstallParams = lazyZodSchema(() =>
  z
    .object({
      installDir: z.string().max(4096).optional()
    })
    .strict()
)

export const ComputerProviderUpdateCheckParams = lazyZodSchema(() => z.object({}))
