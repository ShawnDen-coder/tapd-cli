import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const cliSrc = join(root, 'packages', 'cli', 'src')

function walk(dir) {
  const results = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) results.push(...walk(full))
    else if (entry.name.endsWith('.ts')) results.push(full)
  }
  return results
}

const forbidden = [
  {
    pattern: /from\s+['"]@tapd\/tapd-node-sdk\/[^'"]+['"]/,
    reason:
      'Import @tapd/tapd-node-sdk only through its public entry point (and isolate it in sdk-adapter.ts).',
  },
  {
    pattern: /from\s+['"]axios['"]/,
    reason: 'Do not import axios directly inside CLI source modules.',
  },
]

const violations = []
for (const file of walk(cliSrc)) {
  const content = readFileSync(file, 'utf8')
  const rel = relative(root, file)
  for (const rule of forbidden) {
    if (rule.pattern.test(content)) {
      violations.push(`${rel}: ${rule.reason}`)
    }
  }
}

if (violations.length > 0) {
  console.error(`Boundary violations found:\n${violations.map((v) => `  - ${v}`).join('\n')}`)
  process.exit(1)
}
console.log('Boundary checks passed.')
