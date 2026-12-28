import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const bin = resolve(import.meta.dirname, '..', 'dist', 'main.js')
const STORY_ID = '1156789012001001234'
const WS_ID = '12345678'

interface RecordedRequest {
  method: string
  path: string
  query: Record<string, string>
  auth: string | undefined
  body: string
}

interface CliOutput {
  status: number | null
  stdout: string
  stderr: string
}

let server: ReturnType<typeof createServer>
let baseUrl = ''
let requests: RecordedRequest[] = []
let nextHandler:
  | ((req: RecordedRequest, res: ServerResponse, raw: IncomingMessage) => boolean)
  | null = null

function sendJson(res: ServerResponse, statusCode: number, body: unknown) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

function defaultRoute(req: RecordedRequest, res: ServerResponse) {
  if (req.path === '/workspaces/get_participant_projects') {
    return sendJson(res, 200, {
      status: 1,
      data: [{ Workspace: { id: WS_ID, name: 'Demo', status: 'normal' } }],
    })
  }
  if (req.path === '/stories' && req.method === 'GET') {
    if (req.query.id === '9999999999999999999') {
      return sendJson(res, 200, { status: 1, data: [] })
    }
    return sendJson(res, 200, {
      status: 1,
      data: [
        {
          Story: {
            id: STORY_ID,
            workspace_id: WS_ID,
            name: 'Ship CLI',
            status: 'open',
            owner: 'alice;',
          },
        },
      ],
    })
  }
  if (req.path === '/stories/count' && req.method === 'GET') {
    return sendJson(res, 200, { status: 1, data: { count: 42 } })
  }
  if (req.path === '/stories/get_fields_info') {
    return sendJson(res, 200, {
      status: 1,
      data: {
        status: { name: 'status', html_type: 'select', label: '状态' },
        name: { name: 'name', html_type: 'input', label: '标题' },
      },
    })
  }
  if (req.path === '/stories/custom_fields_settings') {
    return sendJson(res, 200, {
      status: 1,
      data: [
        {
          CustomFieldConfig: {
            custom_field: 'custom_field_one',
            name: '业务线',
            type: 'select',
            options: 'A|B',
          },
        },
      ],
    })
  }
  if (req.path === '/workflows/status_map') {
    return sendJson(res, 200, {
      status: 1,
      data: { open: '未开始', in_progress: '进行中' },
    })
  }
  if (req.path === '/stories' && req.method === 'POST') {
    const parsed = JSON.parse(req.body || '{}') as Record<string, unknown>
    return sendJson(res, 200, {
      status: 1,
      data: { Story: { id: parsed.id ?? STORY_ID, ...parsed } },
    })
  }
  if (req.path === '/stories/delete' && req.method === 'POST') {
    return sendJson(res, 200, { status: 1, data: { Story: { id: STORY_ID } } })
  }
  if (req.path === '/comments' && req.method === 'GET') {
    return sendJson(res, 200, {
      status: 1,
      data: [
        {
          Comment: {
            id: '777',
            entry_type: req.query.entry_type,
            entry_id: req.query.entry_id,
            description: 'Hello',
          },
        },
      ],
    })
  }
  if (req.path === '/comments' && req.method === 'POST') {
    const parsed = JSON.parse(req.body || '{}') as Record<string, unknown>
    return sendJson(res, 200, {
      status: 1,
      data: { Comment: { id: '778', ...parsed } },
    })
  }
  if (req.path === '/files/upload_attachment' && req.method === 'POST') {
    return sendJson(res, 200, { status: 1, data: { Attachment: { id: '888' } } })
  }
  if (req.path === '/attachments/down' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/octet-stream' })
    res.end(Buffer.from([0xde, 0xad, 0xbe, 0xef, 0x01, 0x02]))
    return
  }
  sendJson(res, 404, { status: 404, info: 'not found' })
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const query: Record<string, string> = {}
      url.searchParams.forEach((v, k) => {
        query[k] = v
      })
      const record: RecordedRequest = {
        method: req.method ?? 'GET',
        path: url.pathname,
        query,
        auth: req.headers.authorization,
        body: Buffer.concat(chunks).toString('utf8'),
      }
      requests.push(record)
      if (nextHandler?.(record, res, req)) return
      defaultRoute(record, res)
    })
  })
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  const addr = server.address() as AddressInfo
  baseUrl = `http://127.0.0.1:${addr.port}`
})

afterAll(async () => {
  await new Promise<void>((resolveClose) => server.close(() => resolveClose()))
})

beforeEach(() => {
  requests = []
  nextHandler = null
})

function runCli(args: string[], extraEnv: NodeJS.ProcessEnv = {}): Promise<CliOutput> {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [bin, ...args], {
      env: {
        ...process.env,
        TAPD_BASE_URL: baseUrl,
        TAPD_CLIENT: 'demo_client',
        TAPD_SECRET: 'demo_secret',
        ...extraEnv,
      },
    })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill()
      rejectRun(new Error(`CLI timed out for args: ${args.join(' ')}`))
    }, 15_000)
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })
    child.on('error', (err) => {
      clearTimeout(timer)
      rejectRun(err)
    })
    child.on('close', (status) => {
      clearTimeout(timer)
      resolveRun({ status, stdout, stderr })
    })
  })
}

describe('tapd-cli live HTTP integration (mock server)', () => {
  it('validates Basic vs OAuth env config and rejects mixed/insecure endpoints', async () => {
    const basic = await runCli(['auth', 'status', '--json'])
    expect(basic.status).toBe(0)
    expect(JSON.parse(basic.stdout).data.method).toBe('basic')
    expect(JSON.parse(basic.stdout).data.verified).toBe(false)

    const oauth = await runCli(['auth', 'status', '--json'], {
      TAPD_CLIENT: undefined,
      TAPD_SECRET: undefined,
      TAPD_ACCESS_TOKEN: 'tok_123',
    })
    expect(oauth.status).toBe(0)
    expect(JSON.parse(oauth.stdout).data.method).toBe('oauth')

    const mixed = await runCli(['auth', 'status', '--json'], {
      TAPD_ACCESS_TOKEN: 'tok_123',
    })
    expect(mixed.status).toBe(3)
    expect(JSON.parse(mixed.stderr).error.code).toBe('CONFIG_INVALID')

    const insecure = await runCli(['auth', 'status', '--json'], {
      TAPD_BASE_URL: 'http://apiv2.tapd.tencent.com',
    })
    expect(insecure.status).toBe(3)
    expect(JSON.parse(insecure.stderr).error.code).toBe('CONFIG_INVALID')
  })

  it('lists workspaces with Basic auth and unwraps Workspace envelope', async () => {
    const res = await runCli(['workspaces', '--json'])
    expect(res.status).toBe(0)
    const parsed = JSON.parse(res.stdout)
    expect(parsed.data).toEqual([{ id: WS_ID, name: 'Demo', status: 'normal' }])
    expect(requests[0].auth).toBe(
      `Basic ${Buffer.from('demo_client:demo_secret').toString('base64')}`,
    )
  })

  it('runs find/count/get/explain with OAuth Bearer and preserves 19-digit string IDs', async () => {
    const env = {
      TAPD_CLIENT: undefined,
      TAPD_SECRET: undefined,
      TAPD_ACCESS_TOKEN: 'oauth_tok_xyz',
    }
    const findRes = await runCli(['find', 'story', '-w', WS_ID, '--limit', '10', '--json'], env)
    expect(findRes.status).toBe(0)
    const found = JSON.parse(findRes.stdout)
    expect(found.data[0].id).toBe(STORY_ID)
    expect(found.meta.hasMore).toBe(false)
    expect(requests[0].auth).toBe('Bearer oauth_tok_xyz')

    const countRes = await runCli(
      ['count', 'story', '-w', WS_ID, '--where', 'status=open', '--json'],
      env,
    )
    expect(countRes.status).toBe(0)
    expect(JSON.parse(countRes.stdout).data.count).toBe(42)

    const explainRes = await runCli(['explain', 'story.status', '-w', WS_ID, '--json'], env)
    expect(explainRes.status).toBe(0)
    expect(JSON.parse(explainRes.stdout).data.options).toEqual({
      open: '未开始',
      in_progress: '进行中',
    })

    const missing = await runCli(['get', 'story/9999999999999999999', '-w', WS_ID, '--json'], env)
    expect(missing.status).toBe(5)
    expect(JSON.parse(missing.stderr).error.code).toBe('NOT_FOUND')
  })

  it('previews live diff and executes read-modify-write update on semicolon fields', async () => {
    const diffRes = await runCli([
      'update',
      `story/${STORY_ID}`,
      '-w',
      WS_ID,
      '--set',
      'status=in_progress',
      '--add',
      'owner=bob',
      '-n',
      '--diff',
      '--json',
    ])
    expect(diffRes.status).toBe(0)
    const diffJson = JSON.parse(diffRes.stdout)
    expect(diffJson.meta.mode).toBe('diff')
    expect(diffJson.meta.atomicity).toBe('read_modify_write')
    expect(diffJson.data.changes.find((c: { field: string }) => c.field === 'owner').proposed).toBe(
      'alice;bob',
    )
    expect(requests.some((r) => r.method === 'POST')).toBe(false)

    requests = []
    const execRes = await runCli([
      'update',
      `story/${STORY_ID}`,
      '-w',
      WS_ID,
      '--set',
      'status=in_progress',
      '--add',
      'owner=bob',
      '-y',
      '--json',
    ])
    expect(execRes.status).toBe(0)
    const postReq = requests.find((r) => r.method === 'POST')
    expect(postReq).toBeDefined()
    expect(JSON.parse(postReq?.body ?? '{}').owner).toBe('alice;bob')
    expect(JSON.parse(execRes.stdout).meta.outcome).toBe('confirmed')
  })

  it('returns exit 7 WRITE_OUTCOME_UNKNOWN without replaying on dropped response', async () => {
    nextHandler = (req, _res, raw) => {
      if (req.method === 'POST' && req.path === '/stories') {
        raw.socket.destroy()
        return true
      }
      return false
    }
    const res = await runCli([
      'update',
      `story/${STORY_ID}`,
      '-w',
      WS_ID,
      '--set',
      'status=done',
      '-y',
      '--json',
    ])
    expect(res.status).toBe(7)
    expect(res.stdout).toBe('')
    const err = JSON.parse(res.stderr)
    expect(err.error.code).toBe('WRITE_OUTCOME_UNKNOWN')
    expect(err.meta.outcome).toBe('unknown')
    expect(err.error.recovery.command[0]).toBe('get')
    expect(requests.filter((r) => r.method === 'POST').length).toBe(1)
  })

  it('does not replay write on OAuth 422 expired response', async () => {
    nextHandler = (req, res) => {
      if (req.method === 'POST' && req.path === '/stories') {
        sendJson(res, 422, {
          status: 422,
          info: 'The access token provided has expired',
        })
        return true
      }
      return false
    }
    const res = await runCli(
      ['update', `story/${STORY_ID}`, '-w', WS_ID, '--set', 'status=done', '-y', '--json'],
      { TAPD_CLIENT: undefined, TAPD_SECRET: undefined, TAPD_ACCESS_TOKEN: 'expired_tok' },
    )
    expect(res.status).toBe(3)
    expect(JSON.parse(res.stderr).meta.outcome).toBe('rejected')
    expect(requests.filter((r) => r.method === 'POST').length).toBe(1)
  })

  it('handles HTTP 200 business errors, delete, comments, and file upload/download', async () => {
    nextHandler = (req, res) => {
      if (req.method === 'POST' && req.path === '/stories') {
        sendJson(res, 200, { status: 0, info: 'Invalid status transition' })
        return true
      }
      return false
    }
    const bizErr = await runCli([
      'update',
      `story/${STORY_ID}`,
      '-w',
      WS_ID,
      '--set',
      'status=nope',
      '-y',
      '--json',
    ])
    expect(bizErr.status).toBe(2)
    expect(JSON.parse(bizErr.stderr).error.code).toBe('INVALID_FIELD_VALUE')

    nextHandler = null
    const delRes = await runCli(['delete', `story/${STORY_ID}`, '-w', WS_ID, '-y', '--json'])
    expect(delRes.status).toBe(0)
    expect(JSON.parse(delRes.stdout).meta.outcome).toBe('confirmed')

    const cmtList = await runCli(['comments', `story/${STORY_ID}`, '-w', WS_ID, '--json'])
    expect(cmtList.status).toBe(0)
    expect(JSON.parse(cmtList.stdout).data[0].entry_type).toBe('stories')

    const cmtAdd = await runCli([
      'comment',
      `story/${STORY_ID}`,
      '-w',
      WS_ID,
      '--body',
      'LGTM',
      '-y',
      '--json',
    ])
    expect(cmtAdd.status).toBe(0)
    expect(JSON.parse(cmtAdd.stdout).data.entry_type).toBe('stories')

    const dir = mkdtempSync(join(tmpdir(), 'tapd-file-test-'))
    try {
      const uploadSrc = join(dir, 'sample.txt')
      writeFileSync(uploadSrc, 'hello tapd')
      const upRes = await runCli([
        'file',
        'upload',
        uploadSrc,
        '-w',
        WS_ID,
        '--target',
        `story/${STORY_ID}`,
        '-y',
        '--json',
      ])
      expect(upRes.status).toBe(0)
      expect(JSON.parse(upRes.stdout).meta.outcome).toBe('confirmed')

      const downDest = join(dir, 'downloaded.bin')
      const downRes = await runCli(['file', 'download', '888', downDest, '-w', WS_ID, '--json'])
      expect(downRes.status).toBe(0)
      expect(JSON.parse(downRes.stdout).data.bytes).toBe(6)
      expect(readFileSync(downDest)).toEqual(Buffer.from([0xde, 0xad, 0xbe, 0xef, 0x01, 0x02]))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
