import { formatMultiUserList, parseMultiUserList } from './entities.js'
import { CliErrors } from './errors.js'
import type { FieldSchema } from './types.js'

const DECIMAL_NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)$/
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?$/

function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  )
}

/**
 * Schema-driven value coercion for TAPD fields.
 * Offline (when `schema` is omitted), values stay strings so identifiers, codes like "010",
 * and 19-digit IDs are never silently corrupted into JS numbers.
 */
export function coerceFieldValue(raw: string, path: string, schema?: FieldSchema): unknown {
  if (!schema) return raw
  const trimmed = raw.trim()

  switch (schema.type) {
    case 'integer': {
      // Preserve long integer IDs (> safe integer) as decimal strings.
      if (!/^[+-]?\d+$/.test(trimmed)) {
        throw CliErrors.invalidField(
          `Field '${path}' (integer) expects an integer, got '${raw}'.`,
          path,
        )
      }
      const parsed = Number(trimmed)
      return Number.isSafeInteger(parsed) ? parsed : trimmed
    }
    case 'float': {
      const parsed = Number(trimmed)
      if (!DECIMAL_NUMBER_RE.test(trimmed) || !Number.isFinite(parsed)) {
        throw CliErrors.invalidField(
          `Field '${path}' (float) expects a number, got '${raw}'.`,
          path,
        )
      }
      return parsed
    }
    case 'date': {
      if (!isValidIsoDate(trimmed)) {
        throw CliErrors.invalidField(
          `Field '${path}' (date) expects YYYY-MM-DD, got '${raw}'.`,
          path,
        )
      }
      return trimmed
    }
    case 'datetime': {
      if (!ISO_DATETIME_RE.test(trimmed) || !isValidIsoDate(trimmed.slice(0, 10))) {
        throw CliErrors.invalidField(
          `Field '${path}' (datetime) expects 'YYYY-MM-DD HH:MM:SS', got '${raw}'.`,
          path,
        )
      }
      return trimmed.replace('T', ' ')
    }
    case 'enum': {
      if (schema.options && Object.keys(schema.options).length > 0) {
        if (!Object.hasOwn(schema.options, raw)) {
          throw CliErrors.invalidField(`Field '${path}' (enum) does not accept '${raw}'.`, path, {
            hint: `Allowed keys: ${Object.keys(schema.options).join(', ')}`,
          })
        }
      }
      return raw
    }
    case 'multi_user':
      return formatMultiUserList(parseMultiUserList(raw))
    case 'string':
    case 'text':
      return raw
  }
}
