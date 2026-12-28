import { existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

const packagesRoot = resolve(import.meta.dirname, 'packages')
const packageProjects = existsSync(packagesRoot)
  ? readdirSync(packagesRoot, { withFileTypes: true })
      .filter(
        (entry) => entry.isDirectory() && existsSync(resolve(packagesRoot, entry.name, 'tests')),
      )
      .map((entry) => ({
        test: {
          name: entry.name,
          root: resolve(packagesRoot, entry.name),
          include: ['tests/*.test.ts'],
          environment: 'node' as const,
          testTimeout: entry.name === 'cli' ? 30_000 : 15_000,
        },
      }))
  : []

export default defineConfig({
  test: {
    projects: packageProjects,
  },
})
