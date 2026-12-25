import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { COMPUTER_PROVIDER_IDS } from './computer-provider-types'

export const ComputerProviderPreferenceSchema = lazyZodSchema(() =>
  z.enum(['auto', ...COMPUTER_PROVIDER_IDS])
)

export const DeskDiveExecutablePathSchema = lazyZodSchema(() =>
  z
    .string()
    .max(4096)
    .refine((value) => !value.includes('\0') && !/[\r\n]/.test(value), 'must be one line')
)

export const HOST_OWNED_COMPUTER_PROVIDER_SHAPE = {
  computerUseProvider: ComputerProviderPreferenceSchema,
  deskdiveExecutablePath: DeskDiveExecutablePathSchema
}

export const HOST_OWNED_COMPUTER_PROVIDER_FALLBACKS = {
  computerUseProvider: 'auto' as const,
  deskdiveExecutablePath: ''
}

export const HOST_OWNED_COMPUTER_PROVIDER_KEYS = [
  'computerUseProvider',
  'deskdiveExecutablePath'
] as const
