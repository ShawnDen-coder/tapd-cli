import assert from 'node:assert/strict'
import { execFileSync, execSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const { name, version } = read('package.json')
assert.equal(name, 'tapd-cli')
const cwd = fs.mkdtempSync(join(tmpdir(), 'tapd-consumer-'))
const { NODE_PATH, NODE_AUTH_TOKEN, NPM_TOKEN, ...env } = process.env
const options = { cwd, env, encoding: 'utf8', timeout: 120000 }
try {
  const pnpm = env.npm_execpath
  assert(pnpm, 'Run via pnpm test:package')
  const archive = join(cwd, 'package.tgz')
  const args = ['pack', '--out', archive]
  if (/\.[cm]?js$/.test(pnpm)) execFileSync(process.execPath, [pnpm, ...args], { env })
  else execFileSync(pnpm, args, { env })

  fs.writeFileSync(join(cwd, 'package.json'), '{"private":true}')
  execSync('npm install ./package.tgz --ignore-scripts --no-audit --no-fund', options)

  const pkg = join(cwd, 'node_modules', name)
  const manifest = read(join(pkg, 'package.json'))
  assert.equal(manifest.name, name)
  assert.equal(manifest.version, version)
  assert(!manifest.private)

  const files = fs.readdirSync(pkg)
  for (const forbidden of ['verification', 'tests', 'src', 'scripts', '.env', '.env.example']) {
    assert(!files.includes(forbidden), `Unexpected packed entry: ${forbidden}`)
  }
  fs.readFileSync(join(pkg, 'README.md'))

  const bin = join('node_modules', '.bin', 'tapd')
  const commands = JSON.parse(execSync(`${bin} commands --json`, options))
  assert.equal(commands.ok, true)

  const bad = spawnSync(`${bin} find story --limit 0 -w 123 --validate --json`, {
    ...options,
    shell: true,
    timeout: 5000,
  })
  assert.equal(bad.status, 2)
  assert.equal(bad.stdout, '')
  assert.equal(JSON.parse(bad.stderr).error.code, 'INVALID_INPUT')

  console.log(`Installed and verified ${name}@${version}`)
} finally {
  fs.rmSync(cwd, { recursive: true, force: true })
}
