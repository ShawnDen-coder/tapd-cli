# tapd-cli

A verb-first, agent-friendly CLI for **TAPD** built on `@tapd/tapd-node-sdk` (default endpoint `https://apiv2.tapd.tencent.com`).

- **Curated core verbs only** (no `api call` proxy)
- **Full-precision decimal string IDs** (safe for 19-digit TAPD IDs)
- **Offline self-discovery**: `tapd commands --json`, `tapd inspect <cmd> --json`, `tapd entities --json`
- **Safe single-dispatch writes**: `--dry-run`, `--dry-run --diff`, `-y/--yes`, `READ_ONLY`, and exit code `7` (`WRITE_OUTCOME_UNKNOWN`) with read-only recovery command
- **Dual auth**: Basic (`TAPD_CLIENT` + `TAPD_SECRET`) and OAuth (`TAPD_ACCESS_TOKEN`), with Windows DPAPI local profiles

## Commands

| Group | Command | Effect |
| --- | --- | --- |
| Discovery | `commands [resource]`, `inspect <path...>`, `entities` | read (offline) |
| Auth | `auth login / list / use / status / logout` | read / local write |
| Schema | `workspaces`, `explain <entity>[.<field>]`, `transitions <entity/id>` | read |
| Read | `get <entity/id>`, `find <entity>`, `count <entity>`, `comments <entity/id>` | read |
| Write | `create <entity>`, `update <entity/id>`, `comment <entity/id>`, `file upload <path>` | write |
| Destructive | `delete <entity/id>` (`story`, `iteration` only) | destructive |
| File read | `file download <id> <output>` | read |

## Environment variables

- `TAPD_BASE_URL` (default `https://apiv2.tapd.tencent.com`; HTTP allowed only on `localhost` / `127.0.0.1`)
- `TAPD_CLIENT` + `TAPD_SECRET` (Basic) **or** `TAPD_ACCESS_TOKEN` (OAuth)
- `TAPD_WORKSPACE_ID` (optional default workspace)
- `TAPD_READ_ONLY` (`1`/`true`/`yes`/`on` blocks remote writes)
- `TAPD_TIMEOUT_MS` (default `30000`)
