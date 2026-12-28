import { styleText } from 'node:util'
import type { CliError } from './errors.js'
import type { ColorMode, CommandContext, DiffChange, OutputFormat, Recovery } from './types.js'

export type { ColorMode, DiffChange, OutputFormat }

export function installStdoutPipeGuard() {
  process.stdout.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EPIPE') process.exit(0)
    throw error
  })
}

export function shouldUseColor(
  stream: Pick<NodeJS.WriteStream, 'isTTY'>,
  colorMode: ColorMode = 'auto',
  json = false,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (json || colorMode === 'never') return false
  if (colorMode === 'always') return true
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') return false
  if (env.TERM === 'dumb') return false
  return Boolean(stream.isTTY)
}

function paint(enabled: boolean, format: Parameters<typeof styleText>[0], text: string): string {
  return enabled ? styleText(format, text) : text
}

/**
 * Escapes ASCII C0/DEL/C1 control characters from untrusted remote TAPD text
 * so record values can never inject terminal escape sequences.
 */
export function sanitizeInline(text: string): string {
  let out = ''
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if (ch === '\n') out += '\\n'
    else if (ch === '\r') out += '\\r'
    else if (ch === '\t') out += '\\t'
    else if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      out += `\\x${code.toString(16).padStart(2, '0')}`
    } else out += ch
  }
  return out
}

export function formatCell(value: unknown, emptyPlaceholder = '-'): string {
  if (value === null || value === undefined || value === '') return emptyPlaceholder
  if (typeof value === 'string') return sanitizeInline(value)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) {
    if (value.length === 0) return emptyPlaceholder
    return sanitizeInline(
      value.map((item) => (typeof item === 'string' ? item : JSON.stringify(item))).join(', '),
    )
  }
  return sanitizeInline(JSON.stringify(value))
}

function resolveColumns(
  rows: readonly Record<string, unknown>[],
  columns?: readonly string[],
): string[] {
  return columns && columns.length > 0
    ? [...columns]
    : Array.from(new Set(rows.flatMap((row) => Object.keys(row))))
}

function maxLength(values: Iterable<number>, initial = 0): number {
  let max = initial
  for (const value of values) {
    if (value > max) max = value
  }
  return max
}

function getOwnCell(row: Record<string, unknown>, col: string): unknown {
  return Object.hasOwn(row, col) ? row[col] : undefined
}

export function renderTable(
  rows: readonly Record<string, unknown>[],
  columns?: readonly string[],
  options: { noHeaders?: boolean; color?: boolean; footer?: string } = {},
): string {
  if (rows.length === 0) return options.noHeaders ? '' : 'No matching records.'
  const cols = resolveColumns(rows, columns)
  const headers = cols.map((col) => sanitizeInline(col.toUpperCase()))
  const matrix = rows.map((row) => cols.map((col) => formatCell(getOwnCell(row, col), '-')))
  const widths = cols.map((_, idx) =>
    maxLength(
      matrix.map((line) => line[idx].length),
      options.noHeaders ? 0 : headers[idx].length,
    ),
  )
  const formatRow = (cells: readonly string[], header = false) => {
    const joined = cells
      .map((cell, idx) => (idx === cells.length - 1 ? cell : cell.padEnd(widths[idx])))
      .join('  ')
    return header ? paint(Boolean(options.color), 'bold', joined) : joined
  }
  const lines: string[] = []
  if (!options.noHeaders) lines.push(formatRow(headers, true))
  for (const line of matrix) lines.push(formatRow(line))
  if (options.footer && !options.noHeaders) {
    lines.push(paint(Boolean(options.color), 'dim', options.footer))
  }
  return lines.join('\n')
}

export function renderTsv(
  rows: readonly Record<string, unknown>[],
  columns?: readonly string[],
  options: { noHeaders?: boolean } = {},
): string {
  if (rows.length === 0) return ''
  const cols = resolveColumns(rows, columns)
  const lines: string[] = []
  if (!options.noHeaders) lines.push(cols.map((col) => sanitizeInline(col)).join('\t'))
  for (const row of rows) {
    lines.push(cols.map((col) => formatCell(getOwnCell(row, col), '')).join('\t'))
  }
  return lines.join('\n')
}

export function renderNames(rows: readonly Record<string, unknown>[]): string {
  return rows
    .map((row) => {
      if (typeof row.type === 'string' && typeof row.id === 'string') {
        return `${sanitizeInline(row.type)}/${sanitizeInline(row.id)}`
      }
      if (typeof row.name === 'string') return sanitizeInline(row.name)
      if (typeof row.id === 'string') return sanitizeInline(row.id)
      return sanitizeInline(JSON.stringify(row))
    })
    .join('\n')
}

export function renderCard(
  record: Record<string, unknown>,
  options: { title?: string; color?: boolean } = {},
): string {
  const entries = Object.entries(record)
  const lines: string[] = []
  if (options.title) {
    lines.push(paint(Boolean(options.color), 'bold', sanitizeInline(options.title)))
  }
  if (entries.length === 0) return lines.join('\n') || '(empty)'
  const width = maxLength(entries.map(([key]) => sanitizeInline(key).length)) + 1
  for (const [key, value] of entries) {
    const label = `${sanitizeInline(key)}:`.padEnd(width)
    lines.push(`${paint(Boolean(options.color), 'cyan', label)}  ${formatCell(value, '-')}`)
  }
  return lines.join('\n')
}

export function formatCollection(
  rows: readonly Record<string, unknown>[],
  columns: readonly string[],
  context: Pick<CommandContext, 'outputFormat' | 'noHeaders' | 'quiet' | 'colorStdout'>,
  options: { footer?: string; nameMapper?: (row: Record<string, unknown>) => string } = {},
): string {
  if (context.outputFormat === 'name' || context.quiet) {
    if (options.nameMapper) return rows.map(options.nameMapper).join('\n')
    return renderNames(rows)
  }
  if (context.outputFormat === 'tsv') {
    return renderTsv(rows, columns, { noHeaders: context.noHeaders })
  }
  if (context.outputFormat === 'card') {
    return (
      rows
        .map((row) =>
          renderCard(row, {
            title:
              typeof row.type === 'string' && typeof row.id === 'string'
                ? `${row.type}/${row.id}`
                : undefined,
            color: context.colorStdout,
          }),
        )
        .join('\n\n') || (context.noHeaders ? '' : 'No matching records.')
    )
  }
  return renderTable(rows, columns, {
    noHeaders: context.noHeaders,
    color: context.colorStdout,
    footer: options.footer,
  })
}

export function renderDiff(
  target: { type: string; id?: string },
  changes: readonly DiffChange[],
  options: { hasObserved: boolean; color?: boolean } = { hasObserved: false },
): string {
  const color = Boolean(options.color)
  const header = target.id ? `${target.type}/${target.id}` : target.type
  const lines = [
    paint(color, 'bold', `${options.hasObserved ? 'Diff' : 'Dry-run plan'} for ${header}:`),
  ]
  const width =
    maxLength(
      changes.map((c) => sanitizeInline(c.field).length),
      4,
    ) + 1
  let hasRmw = false
  for (const change of changes) {
    if (change.atomicity === 'read_modify_write') hasRmw = true
    const label = `  ${sanitizeInline(change.field)}:`.padEnd(width + 2)
    const after = formatCell(change.proposed, '""')
    const rmwTag = change.atomicity === 'read_modify_write' ? ' (read-modify-write)' : ''
    if (!options.hasObserved) {
      const tag = change.operation === 'set' ? '=' : change.operation
      lines.push(`${label}  [${tag}] ${after}${rmwTag}`)
      continue
    }
    const before = formatCell(change.observed, '""')
    if (change.operation === 'add') {
      lines.push(`${label}  ${before}  ${paint(color, 'green', `+ add [${after}]`)}${rmwTag}`)
    } else if (change.operation === 'remove') {
      lines.push(`${label}  ${before}  ${paint(color, 'red', `- remove [${after}]`)}${rmwTag}`)
    } else {
      lines.push(`${label}  ${paint(color, 'red', before)} -> ${paint(color, 'green', after)}`)
    }
  }
  if (hasRmw) {
    lines.push(
      paint(
        color,
        'yellow',
        'Note: TAPD semicolon multi-user updates are non-atomic read-modify-write.',
      ),
    )
  }
  return lines.join('\n')
}

export function formatHumanError(
  failure: CliError,
  recovery: Recovery | undefined,
  color: boolean,
): string {
  const prefix = paint(color, 'red', `Error [${failure.code}]`)
  const location = failure.path ? ` (${sanitizeInline(failure.path)})` : ''
  const lines = [`${prefix}${location}: ${sanitizeInline(failure.message)}`]
  const cmdHint = recovery
    ? `tapd ${recovery.command.filter((part) => part !== '--json').join(' ')}`
    : undefined
  if (failure.hint && cmdHint && !failure.hint.includes('tapd ')) {
    lines.push(paint(color, 'dim', `Hint: ${sanitizeInline(failure.hint)} (${cmdHint})`))
  } else if (failure.hint) {
    lines.push(paint(color, 'dim', `Hint: ${sanitizeInline(failure.hint)}`))
  } else if (cmdHint) {
    lines.push(paint(color, 'dim', `Hint: Run '${sanitizeInline(cmdHint)}' for details.`))
  }
  return lines.join('\n')
}
