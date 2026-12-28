import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const bin = resolve(import.meta.dirname, '..', 'dist', 'main.js')

function runCli(args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [bin, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
    timeout: 15_000,
  })
}

describe('tapd-cli offline contract', () => {
  it('emits version JSON envelope on stdout', () => {
    const res = runCli(['--version', '--json'])
    expect(res.status).toBe(0)
    expect(res.stderr).toBe('')
    const parsed = JSON.parse(res.stdout)
    expect(parsed.ok).toBe(true)
    expect(parsed.data.name).toBe('tapd-cli')
    expect(parsed.data.contractVersion).toBe(1)
  })

  it('discovers commands and exports JSON Schema offline', () => {
    const listRes = runCli(['commands', '--json'])
    expect(listRes.status).toBe(0)
    const list = JSON.parse(listRes.stdout)
    expect(list.ok).toBe(true)
    expect(list.data.some((c: { name: string }) => c.name === 'find')).toBe(true)
    expect(list.data.some((c: { name: string }) => c.name === 'api')).toBe(false)

    const inspectRes = runCli(['inspect', 'update', '--json'])
    expect(inspectRes.status).toBe(0)
    const desc = JSON.parse(inspectRes.stdout)
    expect(desc.data.effect).toBe('write')
    expect(desc.data.capabilities.diff).toBe(true)
    expect(desc.data.inputSchema.type).toBe('object')
  })

  it('lists curated entities offline', () => {
    const res = runCli(['entities', '--json'])
    expect(res.status).toBe(0)
    const parsed = JSON.parse(res.stdout)
    expect(parsed.ok).toBe(true)
    expect(parsed.data.map((e: { name: string }) => e.name)).toContain('story')
    expect(parsed.data.map((e: { name: string }) => e.name)).toContain('bug')
  })

  it('rejects api proxy command with curated-only hint', () => {
    const res = runCli(['api', 'call', 'getStories', '--json'])
    expect(res.status).toBe(2)
    expect(res.stdout).toBe('')
    const err = JSON.parse(res.stderr)
    expect(err.ok).toBe(false)
    expect(err.error.code).toBe('UNKNOWN_COMMAND')
    expect(err.error.hint).toContain('curated core commands only')
  })

  it('validates find with 19-digit IDs and rejects mixing -f with inline flags', () => {
    const ok = runCli([
      'find',
      'story',
      '-w',
      '1156789012001001234',
      '--where',
      'status in open,in_progress',
      '--limit',
      '20',
      '--validate',
      '--json',
    ])
    expect(ok.status).toBe(0)
    const parsed = JSON.parse(ok.stdout)
    expect(parsed.data.request.workspace_id).toBe('1156789012001001234')
    expect(parsed.data.request.filters.status).toBe('open|in_progress')
    expect(parsed.meta.mode).toBe('validate')

    const dir = mkdtempSync(join(tmpdir(), 'tapd-cli-test-'))
    try {
      const file = join(dir, 'query.json')
      writeFileSync(
        file,
        JSON.stringify({ entity: 'story', workspace_id: '1156789012001001234', limit: 10 }),
      )
      const jsonOk = runCli(['find', '-f', file, '--validate', '--json'])
      expect(jsonOk.status).toBe(0)
      expect(JSON.parse(jsonOk.stdout).data.request.limit).toBe(10)

      const mixed = runCli(['find', 'story', '-f', file, '--validate', '--json'])
      expect(mixed.status).toBe(2)
      expect(JSON.parse(mixed.stderr).error.code).toBe('INVALID_INPUT')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('supports dry-run with RMW metadata and blocks unconfirmed/read-only writes with exit 4', () => {
    const dry = runCli([
      'update',
      'story/1156789012001001234',
      '-w',
      '123456',
      '--set',
      'status=in_progress',
      '--add',
      'owner=alice',
      '-n',
      '--json',
    ])
    expect(dry.status).toBe(0)
    const dryJson = JSON.parse(dry.stdout)
    expect(dryJson.meta.mode).toBe('dryRun')
    expect(dryJson.meta.outcome).toBe('not_attempted')
    expect(dryJson.meta.atomicity).toBe('read_modify_write')

    const noYes = runCli([
      'update',
      'story/1156789012001001234',
      '-w',
      '123456',
      '--set',
      'status=in_progress',
      '--json',
    ])
    expect(noYes.status).toBe(4)
    expect(JSON.parse(noYes.stderr).error.code).toBe('CONFIRMATION_REQUIRED')

    const ro = runCli(
      [
        'update',
        'story/1156789012001001234',
        '-w',
        '123456',
        '--set',
        'status=in_progress',
        '-y',
        '--json',
      ],
      { TAPD_READ_ONLY: '1' },
    )
    expect(ro.status).toBe(4)
    expect(JSON.parse(ro.stderr).error.code).toBe('READ_ONLY')
  })

  it('rejects delete on unsupported entities like bug', () => {
    const res = runCli(['delete', 'bug/1156789012001001234', '-w', '123456', '-n', '--json'])
    expect(res.status).toBe(2)
    expect(JSON.parse(res.stderr).error.code).toBe('INVALID_INPUT')
  })

  it('supports tapd help find', () => {
    const res = runCli(['help', 'find'])
    expect(res.status).toBe(0)
    expect(res.stdout).toContain('Search TAPD records')
  })
})
