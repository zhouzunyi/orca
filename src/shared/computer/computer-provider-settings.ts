import * as z from 'zod'
import { COMPUTER_PROVIDER_IDS } from './computer-provider-types'

export const ComputerProviderPreferenceSchema = z.enum(['auto', ...COMPUTER_PROVIDER_IDS])

export const DeskDiveExecutablePathSchema = z
  .string()
  .max(4096)
  .refine((value) => !value.includes('\0') && !/[\r\n]/.test(value), 'must be one line')
