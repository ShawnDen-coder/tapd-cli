import { coerceFieldValue } from './coercion.js'
import {
  formatMultiUserList,
  isMultiUserField,
  lookupEntity,
  parseMultiUserList,
} from './entities.js'
import { CliErrors } from './errors.js'
import { fieldPattern, parseCsvValues } from './input.js'
import type { Atomicity, DiffChange, FieldSchema } from './types.js'

export interface CompiledMutations {
  data: Record<string, unknown>
  multiUserModes?: Record<string, 'set' | 'add' | 'remove'>
  atomicity: Atomicity
}

function splitAssignment(entry: string, flagName: string): [string, string] {
  const idx = entry.indexOf('=')
  if (idx <= 0) {
    throw CliErrors.invalidInput(
      `Expected <field>=<value> for --${flagName}, got '${entry}'.`,
      flagName,
    )
  }
  const field = entry.slice(0, idx).trim()
  if (!fieldPattern.test(field)) {
    throw CliErrors.invalidInput(`Invalid field name '${field}' in --${flagName}.`, field)
  }
  return [field, entry.slice(idx + 1)]
}

/**
 * Compiles `--set`, `--add`, `--remove`, and `--clear` into a validated mutation object.
 * Unlike ShotGrid's native multi-entity modes, TAPD stores multi-user fields (`owner`, `cc`,
 * `developer`, etc.) as semicolon-delimited strings, so `--add`/`--remove` are marked
 * `atomicity: 'read_modify_write'`.
 */
export function compileMutationFlags(
  entityName: string,
  flags: {
    set?: readonly string[]
    add?: readonly string[]
    remove?: readonly string[]
    clear?: readonly string[]
  },
  schemas?: Record<string, FieldSchema>,
  allowMultiModes = true,
): CompiledMutations {
  const entityDef = lookupEntity(entityName)
  const readOnlySet = new Set(entityDef?.readOnlyFields ?? ['id', 'workspace_id'])
  const seen = new Set<string>()
  const data: Record<string, unknown> = {}
  const modes: Record<string, 'set' | 'add' | 'remove'> = {}
  let usesReadModifyWrite = false

  const claim = (field: string): FieldSchema | undefined => {
    if (readOnlySet.has(field)) {
      throw CliErrors.invalidField(`Field '${field}' is read-only and cannot be modified.`, field)
    }
    if (seen.has(field)) {
      throw CliErrors.invalidInput(
        `Conflicting or duplicate mutation on field '${field}'. Specify at most one operation per field.`,
        field,
      )
    }
    if (schemas && !Object.hasOwn(schemas, field)) {
      throw CliErrors.invalidField(`Unknown field '${field}' on entity '${entityName}'.`, field)
    }
    const info = schemas?.[field]
    if (info?.editable === false) {
      throw CliErrors.invalidField(`Field '${field}' is read-only in TAPD schema.`, field)
    }
    seen.add(field)
    return info
  }

  for (const item of flags.set ?? []) {
    const [field, raw] = splitAssignment(item, 'set')
    const info = claim(field)
    const multiUser = isMultiUserField(entityName, field) || info?.type === 'multi_user'
    if (multiUser) {
      data[field] = formatMultiUserList(parseMultiUserList(raw))
      if (allowMultiModes) modes[field] = 'set'
    } else {
      data[field] = coerceFieldValue(raw, field, info)
    }
  }

  for (const mode of ['add', 'remove'] as const) {
    const list = flags[mode] ?? []
    if (list.length > 0 && !allowMultiModes) {
      throw CliErrors.invalidInput(`--${mode} is only supported on update.`, mode)
    }
    for (const item of list) {
      const [field, raw] = splitAssignment(item, mode)
      const info = claim(field)
      const multiUser = isMultiUserField(entityName, field) || info?.type === 'multi_user'
      if (!multiUser) {
        throw CliErrors.invalidField(
          `Field '${field}' is not a semicolon-delimited multi-user field on '${entityName}'; use --set instead of --${mode}.`,
          field,
        )
      }
      const users = parseMultiUserList(raw.replaceAll(',', ';'))
      if (users.length === 0) {
        throw CliErrors.invalidInput(`Expected at least one username in --${mode}.`, field)
      }
      data[field] = users
      modes[field] = mode
      usesReadModifyWrite = true
    }
  }

  for (const fieldRaw of parseCsvValues(flags.clear, 'clear')) {
    if (!fieldPattern.test(fieldRaw)) {
      throw CliErrors.invalidInput(`Invalid field name '${fieldRaw}' in --clear.`, 'clear')
    }
    const info = claim(fieldRaw)
    if (info?.required === true) {
      throw CliErrors.invalidField(
        `Field '${fieldRaw}' is required and cannot be cleared.`,
        fieldRaw,
      )
    }
    data[fieldRaw] = ''
    if (isMultiUserField(entityName, fieldRaw) || info?.type === 'multi_user') {
      if (allowMultiModes) modes[fieldRaw] = 'set'
    }
  }

  if (seen.size === 0) {
    throw CliErrors.invalidInput(
      'Specify at least one field change (--set, --add, --remove, --clear) or pass -f/--input.',
      'data',
    )
  }

  return {
    data,
    ...(Object.keys(modes).length > 0 ? { multiUserModes: modes } : {}),
    atomicity: usesReadModifyWrite ? 'read_modify_write' : 'native',
  }
}

/**
 * Applies a semicolon-delimited multi-user update against the latest observed string value.
 * Used during live diff previews and Phase C read-modify-write execution.
 */
export function applyMultiUserUpdate(
  observed: unknown,
  mode: 'set' | 'add' | 'remove',
  incoming: readonly string[],
): string {
  const current = parseMultiUserList(observed)
  if (mode === 'set') return formatMultiUserList(incoming)
  if (mode === 'add') return formatMultiUserList([...current, ...incoming])
  const drop = new Set(incoming.map((u) => u.trim()).filter(Boolean))
  return formatMultiUserList(current.filter((u) => !drop.has(u)))
}

export function buildDiffChanges(
  data: Record<string, unknown>,
  modes?: Record<string, 'set' | 'add' | 'remove'>,
  observedRecord?: Record<string, unknown>,
): DiffChange[] {
  return Object.entries(data).map(([field, proposed]) => {
    const mode = modes?.[field]
    const operation: DiffChange['operation'] =
      mode === 'add' || mode === 'remove' ? mode : proposed === '' ? 'clear' : 'set'
    const atomicity: Atomicity =
      mode === 'add' || mode === 'remove' ? 'read_modify_write' : 'native'
    const base: DiffChange = { field, operation, proposed, atomicity }
    if (observedRecord) base.observed = observedRecord[field] ?? ''
    return base
  })
}
