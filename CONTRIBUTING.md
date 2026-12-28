# Contributing to tapd-cli

## Prerequisites

- **Node.js 22+**
- **pnpm 10+**

## Local workflow

```sh
pnpm install
pnpm lint
pnpm lint:boundaries
pnpm typecheck
pnpm test
pnpm test:package
pnpm formal
```

## Commits & hooks

- Commit messages follow **Conventional Commits** (`feat:`, `fix:`, `docs:`, `chore:`, `test:`), configured via `cog.toml`.
- `lefthook.yml` runs Biome check and `pnpm typecheck` in parallel on `pre-commit` (installed automatically via `pnpm prepare`).

## Boundaries

- Only `packages/cli/src/sdk-adapter.ts` may import `@tapd/tapd-node-sdk`, and only via its public entry point.
- Do not import `axios` directly inside CLI source modules (enforced by `scripts/check-boundaries.mjs`).
- Changes to `policy.ts`, pagination bounds, or write outcome classification must stay synchronized with `verification/tla/Cli.tla` and `verification/lean/Model/Cli.lean`.
