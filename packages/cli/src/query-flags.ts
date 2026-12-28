import { CliErrors } from './errors.js'
import { fieldPattern } from './input.js'

export interface CompiledWhereClause {
  field: string
  operator: '=' | '!=' | '~' | '>' | '<' | '>=' | '<=' | 'in' | 'between'
  value: string
  tapdValue: string
}

const KEYWORD_RE = /^([A-Za-z][A-Za-z0-9_]*)\s+(in|between)\s+(.+)$/i
const SYMBOL_RE = /^([A-Za-z][A-Za-z0-9_]*)\s*(!=|>=|<=|~|=|>|<)\s*(.*)$/

/**
 * Compiles inline `--where` clauses to TAPD API v2 query parameter values:
 * - `status=open` -> `status: "open"`
 * - `status in open,in_progress` -> `status: "open|in_progress"`
 * - `name~login` -> `name: "%login%"`
 * - `created between 2026-01-01,2026-01-31` -> `created: "2026-01-01~2026-01-31"`
 * - `modified>=2026-01-01` -> `modified: ">=2026-01-01"`
 * - `status!=closed` -> `status: "<>closed"`
 */
export function parseWhereClause(raw: string): CompiledWhereClause {
  const trimmed = raw.trim()
  const keywordMatch = KEYWORD_RE.exec(trimmed)
  if (keywordMatch) {
    const field = keywordMatch[1]
    if (!fieldPattern.test(field)) {
      throw CliErrors.invalidInput(`Invalid field name '${field}' in --where.`, 'where')
    }
    const op = keywordMatch[2].toLowerCase() as 'in' | 'between'
    const rhs = keywordMatch[3].trim()
    const parts = rhs.split(',').map((p) => p.trim())
    if (parts.some((p) => p.length === 0)) {
      throw CliErrors.invalidInput(
        `Operator '${op}' requires non-empty comma-separated values.`,
        'where',
      )
    }
    if (op === 'between') {
      if (parts.length !== 2) {
        throw CliErrors.invalidInput(
          `Operator 'between' expects exactly two comma-separated bounds (e.g. 'created between 2026-01-01,2026-01-31').`,
          'where',
        )
      }
      return { field, operator: 'between', value: rhs, tapdValue: `${parts[0]}~${parts[1]}` }
    }
    return { field, operator: 'in', value: rhs, tapdValue: parts.join('|') }
  }

  const symMatch = SYMBOL_RE.exec(trimmed)
  if (!symMatch) {
    throw CliErrors.invalidInput(
      `Invalid --where filter '${raw}'. Supported forms: field=value, field!=value, field~substr, field>value, field>=value, field<value, field<=value, 'field in a,b', 'field between a,b'.`,
      'where',
    )
  }
  const field = symMatch[1]
  const operator = symMatch[2] as '=' | '!=' | '~' | '>' | '<' | '>=' | '<='
  const value = symMatch[3].trim()
  if (value.length === 0) {
    throw CliErrors.invalidInput(`Filter for '${field}' requires a non-empty value.`, 'where')
  }

  let tapdValue: string
  switch (operator) {
    case '=':
      tapdValue = value
      break
    case '!=':
      tapdValue = `<>${value}`
      break
    case '~':
      tapdValue = value.includes('%') ? value : `%${value}%`
      break
    case '>':
    case '<':
    case '>=':
    case '<=':
      tapdValue = `${operator}${value}`
      break
  }

  return { field, operator, value, tapdValue }
}

export function compileWhereFlags(clauses: readonly string[] | undefined): Record<string, string> {
  const filters: Record<string, string> = {}
  for (const raw of clauses ?? []) {
    const parsed = parseWhereClause(raw)
    if (Object.hasOwn(filters, parsed.field)) {
      throw CliErrors.invalidInput(
        `Duplicate --where filter on field '${parsed.field}'. Combine multiple values with 'in' or 'between'.`,
        `where.${parsed.field}`,
      )
    }
    filters[parsed.field] = parsed.tapdValue
  }
  return filters
}

export function parseSortFlag(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined
  const trimmed = raw.trim()
  const match = /^([A-Za-z][A-Za-z0-9_]*)(?::(asc|desc))?$/i.exec(trimmed)
  if (!match) {
    throw CliErrors.invalidInput(
      `Invalid --sort value '${raw}'. Expected '<field>' or '<field>:asc|desc'.`,
      'sort',
    )
  }
  const field = match[1]
  const direction = (match[2] ?? 'asc').toUpperCase()
  return `${field} ${direction}`
}
