import { describe, expect, it } from 'vitest'
import { coerceFieldValue } from '../src/coercion.js'
import { formatMultiUserList, parseMultiUserList, requireEntity } from '../src/entities.js'
import { decodeJsonText, parseDecimalId, parseTarget } from '../src/input.js'
import {
  applyMultiUserUpdate,
  buildDiffChanges,
  compileMutationFlags,
} from '../src/mutation-flags.js'
import { renderDiff, sanitizeInline } from '../src/output.js'
import { classifyWriteOutcome, planPolicy, resolveExecutionMode } from '../src/policy.js'
import { compileWhereFlags, parseSortFlag } from '../src/query-flags.js'

describe('TAPD decimal string IDs', () => {
  it('preserves 19-digit IDs beyond Number.MAX_SAFE_INTEGER as strings', () => {
    const id = '1156789012001001234'
    expect(Number(id).toString()).not.toBe(id)
    expect(parseDecimalId(id)).toBe(id)
    expect(parseTarget(`stories/${id}`, undefined, true)).toEqual({
      type: 'story',
      id,
    })
    expect(parseTarget(`BUG:${id}`, undefined, true)).toEqual({
      type: 'bug',
      id,
    })
    expect(parseTarget('task', id, true)).toEqual({
      type: 'task',
      id,
    })
  })

  it('rejects non-decimal or zero IDs', () => {
    expect(() => parseDecimalId('0')).toThrow()
    expect(() => parseDecimalId('-5')).toThrow()
    expect(() => parseDecimalId('12.3')).toThrow()
    expect(() => parseDecimalId('abc')).toThrow()
  })
})

describe('entities & multi-user helpers', () => {
  it('normalizes aliases to canonical singular entity names', () => {
    expect(requireEntity('stories').name).toBe('story')
    expect(requireEntity('Requirement').name).toBe('story')
    expect(requireEntity('bugs').commentEntryType).toBe('bug')
    expect(requireEntity('story').commentEntryType).toBe('stories')
    expect(requireEntity('task').commentEntryType).toBe('tasks')
  })

  it('parses and updates semicolon-delimited multi-user fields', () => {
    expect(parseMultiUserList('alice;bob;')).toEqual(['alice', 'bob'])
    expect(parseMultiUserList('alice; bob ; alice;')).toEqual(['alice', 'bob'])
    expect(formatMultiUserList(['alice', 'bob', 'alice'])).toBe('alice;bob')
    expect(applyMultiUserUpdate('alice;bob;', 'add', ['charlie', 'bob'])).toBe('alice;bob;charlie')
    expect(applyMultiUserUpdate('alice;bob;charlie', 'remove', ['bob'])).toBe('alice;charlie')
    expect(applyMultiUserUpdate('alice;bob', 'set', ['dave'])).toBe('dave')
  })
})

describe('strict JSON parser', () => {
  it('rejects comments and duplicate keys including unicode escapes', () => {
    expect(() => decodeJsonText('{ /* c */ "a": 1 }')).toThrow()
    expect(() => decodeJsonText('{"limit": 1, "limit": 2}')).toThrow()
    expect(() => decodeJsonText('{"limit": 1, "l\\u0069mit": 2}')).toThrow()
  })

  it('rejects excessive nesting', () => {
    const deep = `${'['.repeat(33)}1${']'.repeat(33)}`
    expect(() => decodeJsonText(deep)).toThrow()
  })

  it('accepts valid JSON objects', () => {
    expect(decodeJsonText('{"id":"1156789012001001234","limit":25}')).toEqual({
      id: '1156789012001001234',
      limit: 25,
    })
  })
})

describe('query-flags compiler', () => {
  it('compiles TAPD query operators cleanly', () => {
    expect(
      compileWhereFlags([
        'status in open,in_progress',
        'name~login',
        'created between 2026-01-01,2026-01-31',
        'priority!=low',
        'modified>=2026-01-10',
      ]),
    ).toEqual({
      status: 'open|in_progress',
      name: '%login%',
      created: '2026-01-01~2026-01-31',
      priority: '<>low',
      modified: '>=2026-01-10',
    })
  })

  it('rejects duplicate field filters and invalid bounds', () => {
    expect(() => compileWhereFlags(['status=open', 'status=closed'])).toThrow()
    expect(() => compileWhereFlags(['created between 2026-01-01'])).toThrow()
    expect(() => compileWhereFlags(['status'])).toThrow()
  })

  it('compiles --sort to TAPD order string', () => {
    expect(parseSortFlag('modified:desc')).toBe('modified DESC')
    expect(parseSortFlag('created')).toBe('created ASC')
    expect(() => parseSortFlag('bad field')).toThrow()
  })
})

describe('mutation-flags compiler & diff', () => {
  it('marks semicolon multi-user --add/--remove as read_modify_write', () => {
    const compiled = compileMutationFlags('story', {
      set: ['status=in_progress'],
      add: ['owner=alice,bob'],
    })
    expect(compiled).toEqual({
      data: {
        status: 'in_progress',
        owner: ['alice', 'bob'],
      },
      multiUserModes: { owner: 'add' },
      atomicity: 'read_modify_write',
    })
    const diffText = renderDiff(
      { type: 'story', id: '1156789012001001234' },
      buildDiffChanges(compiled.data, compiled.multiUserModes, {
        status: 'open',
        owner: 'carol',
      }),
      { hasObserved: true, color: false },
    )
    expect(diffText).toContain('read-modify-write')
    expect(diffText).toContain('non-atomic')
  })

  it('rejects duplicate operations, read-only fields, and --add on scalar fields', () => {
    expect(() =>
      compileMutationFlags('story', { set: ['status=open'], clear: ['status'] }),
    ).toThrow()
    expect(() => compileMutationFlags('story', { set: ['id=123'] })).toThrow()
    expect(() => compileMutationFlags('story', { add: ['status=open'] })).toThrow()
  })
})

describe('schema-driven coercion', () => {
  it('preserves leading zeroes offline and large integers online', () => {
    expect(coerceFieldValue('010', 'code')).toBe('010')
    expect(coerceFieldValue('42', 'size', { name: 'size', type: 'integer' })).toBe(42)
    expect(
      coerceFieldValue('1156789012001001234', 'parent_id', { name: 'parent_id', type: 'integer' }),
    ).toBe('1156789012001001234')
    expect(coerceFieldValue('2026-02-28', 'begin', { name: 'begin', type: 'date' })).toBe(
      '2026-02-28',
    )
    expect(() => coerceFieldValue('2026-02-30', 'begin', { name: 'begin', type: 'date' })).toThrow()
    expect(() =>
      coerceFieldValue('bad', 'status', {
        name: 'status',
        type: 'enum',
        options: { open: '未开始', done: '已完成' },
      }),
    ).toThrow()
  })
})

describe('planPolicy (192 states) & classifyWriteOutcome', () => {
  it('enforces all invariants across all 192 combinations', () => {
    const effects = ['read', 'write', 'destructive'] as const
    const modes = ['validate', 'dryRun', 'diff', 'execute'] as const
    const bools = [false, true] as const
    let count = 0
    for (const effect of effects) {
      for (const mode of modes) {
        for (const readOnly of bools) {
          for (const confirmed of bools) {
            for (const interactive of bools) {
              for (const cancelled of bools) {
                count++
                const decision = planPolicy(
                  effect,
                  mode,
                  readOnly,
                  confirmed,
                  interactive,
                  cancelled,
                )
                if (cancelled) expect(decision).toBe('reject')
                if (decision === 'send') {
                  expect(cancelled).toBe(false)
                  expect(readOnly).toBe(false)
                  expect(confirmed).toBe(true)
                  expect(effect).not.toBe('read')
                  expect(mode).toBe('execute')
                }
                if (decision === 'prompt') {
                  expect(cancelled).toBe(false)
                  expect(readOnly).toBe(false)
                  expect(confirmed).toBe(false)
                  expect(interactive).toBe(true)
                  expect(effect).not.toBe('read')
                  expect(mode).toBe('execute')
                }
              }
            }
          }
        }
      }
    }
    expect(count).toBe(192)
  })

  it('rejects conflicting execution flags and classifies outcomes soundly', () => {
    expect(() => resolveExecutionMode({ validate: true, dryRun: true })).toThrow()
    expect(() => resolveExecutionMode({ diff: true })).toThrow()
    expect(classifyWriteOutcome(false, false, false)).toBe('not_attempted')
    expect(classifyWriteOutcome(true, true, false)).toBe('confirmed')
    expect(classifyWriteOutcome(true, false, true)).toBe('rejected')
    expect(classifyWriteOutcome(true, false, false)).toBe('unknown')
  })
})

describe('output sanitizer', () => {
  it('escapes ANSI/C0/DEL/C1 control sequences from remote text', () => {
    expect(sanitizeInline('ok\x1b[31mred\x1b[0m\nline\x7f\x9b')).toBe(
      'ok\\x1b[31mred\\x1b[0m\\nline\\x7f\\x9b',
    )
  })
})
