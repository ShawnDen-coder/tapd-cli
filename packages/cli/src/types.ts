import type { z } from 'zod'

export type Effect = 'read' | 'write' | 'destructive'
export type ExecutionMode = 'validate' | 'dryRun' | 'diff' | 'execute'
export type PolicyDecision = 'reject' | 'localOnly' | 'fetch' | 'prompt' | 'send'
export type Outcome = 'not_attempted' | 'confirmed' | 'rejected' | 'unknown'
export type OutputFormat = 'auto' | 'table' | 'card' | 'tsv' | 'name' | 'json'
export type ColorMode = 'auto' | 'always' | 'never'
export type FieldOperation = 'set' | 'add' | 'remove' | 'clear'
export type Atomicity = 'native' | 'read_modify_write'

export interface EntityRef {
  type: string
  /** TAPD IDs can exceed Number.MAX_SAFE_INTEGER (up to 19 digits); always keep as decimal string. */
  id: string
}

export interface Recovery {
  action: 'inspect_command' | 'inspect_schema' | 'inspect_auth' | 'verify_result'
  command: string[]
}

export interface DiffChange {
  field: string
  operation: FieldOperation
  observed?: unknown
  proposed: unknown
  atomicity?: Atomicity
}

export interface FieldSchema {
  name: string
  label?: string
  type: 'string' | 'integer' | 'float' | 'date' | 'datetime' | 'enum' | 'multi_user' | 'text'
  editable?: boolean | null
  required?: boolean | null
  options?: Record<string, string>
  custom?: boolean
}

export interface AuthContext {
  signal: AbortSignal
  timeoutMs: number
  prompt?: (question: string, secret?: boolean) => Promise<string>
}

export interface CommandContext extends AuthContext {
  outputFormat: OutputFormat
  noHeaders: boolean
  quiet: boolean
  colorStdout: boolean
  stdoutIsTTY?: boolean
  readOnly: boolean
  yes: boolean
  interactive: boolean
}

export interface CommandResult {
  data: unknown
  meta?: Record<string, unknown>
  text?: string
}

export interface OptionDefinition {
  flag: string
  description: string
  encoding?: 'integer'
  repeatable?: boolean
}

export interface Descriptor {
  run: (
    values: Record<string, unknown>,
    context: CommandContext,
  ) => CommandResult | Promise<CommandResult>
  path: string[]
  aliases?: string[]
  description: string
  effect: Effect
  requiresAuth: boolean
  mode: 'discover' | 'validate' | 'execute'
  supportsValidate?: boolean
  supportsDryRun?: boolean
  supportsDiff?: boolean
  localWrite?: boolean
  errors?: string[]
  arguments: { name: string; description: string; variadic?: boolean }[]
  options: OptionDefinition[]
  input: z.ZodType
  output: z.ZodType
  constraints: string[]
  examples: string[][]
  inputExample?: Record<string, unknown>
  relatedCommands: string[][]
}
