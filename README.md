# tapd-cli

A verb-first, agent-friendly CLI for **TAPD** (`@tapd/tapd-node-sdk`, default `https://apiv2.tapd.tencent.com`), designed following the architecture and safety patterns of `shotgrid-js-sdk`.

- **Curated core verbs only** (no raw `api call` proxy)
- **Full-precision decimal string IDs** (safe for 19-digit TAPD IDs)
- **Offline self-discovery**: `tapd commands --json`, `tapd inspect <cmd> --json`, `tapd entities --json`
- **Strict human/agent separation**: formatted tables/cards by default; single UTF-8 JSON envelope with `--json`
- **Fail-closed safety kernel**: 192-state `planPolicy` verified with TLA+ and Lean 4

## Status

| Phase | Scope | Status |
| --- | --- | --- |
| A | Monorepo skeleton, offline registry, `commands`/`inspect`/`entities`, strict JSON input, `--where` / mutation compilers, `planPolicy`, TLA+ & Lean 4 models | Implemented |
| B | `auth` (Basic + OAuth, Windows DPAPI + env vars) and hardened `sdk-adapter.ts` | Implemented |
| C | Live `workspaces`, `explain`, `transitions`, `get`, `find`, `count`, `comments`, `create`, `update`, `delete`, `comment`, `--dry-run --diff`, `WRITE_OUTCOME_UNKNOWN` | Implemented |
| D | `file upload` / `file download` (atomic temp-file write) | Implemented |
| E | Optional `pi-tapd` plugin | Planned |

## Development

Requires **Node.js 22+** and **pnpm**:

```sh
pnpm install
pnpm lint
pnpm lint:boundaries
pnpm typecheck
pnpm test
pnpm test:package
pnpm formal
```

Try the CLI:

```sh
pnpm --silent cli commands --json
pnpm --silent cli inspect update --json
pnpm --silent cli entities --json
pnpm --silent cli find story -w 123456 --where "status in open,in_progress" --validate --json
pnpm --silent cli update story/1156789012001001234 -w 123456 --set status=in_progress --add owner=alice -n --diff --json
```

See [packages/cli/README.md](packages/cli/README.md) for command reference & environment variables, and [CONTRIBUTING.md](CONTRIBUTING.md) for engineering workflows.
