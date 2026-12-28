---
name: tapd-cli
description: Inspect TAPD entity contracts, validate queries and field mutations, and safely operate on TAPD records with the tapd CLI.
---

# TAPD CLI

## 1. Discover contracts offline first

Always pass `--json` when calling as an agent:

```sh
tapd commands --json
tapd inspect find --json
tapd inspect update --json
tapd entities --json
```

## 2. Respect TAPD-specific rules

- **String IDs**: TAPD record IDs can be 19 digits (larger than `Number.MAX_SAFE_INTEGER`). Always keep IDs as decimal strings (`story/1156789012001001234`), never convert to JS numbers.
- **Workspace scope**: Pass `-w <workspace_id>` (or configure `TAPD_WORKSPACE_ID`).
- **Curated verbs only**: `tapd` intentionally exposes core verbs only (no `api call` proxy). Check `tapd entities --json` for supported entities and capabilities (`delete` is only available on `story` and `iteration`).
- **Semicolon multi-user fields**: `--add` / `--remove` on `owner`, `cc`, `developer`, `current_owner`, etc. are non-atomic `read_modify_write` operations (`meta.atomicity === "read_modify_write"`). Always preview with `-n --diff --json` before executing.

## 3. Validate and preview before writes

```sh
tapd workspaces --json
tapd explain story.status -w 123456 --json
tapd find story -w 123456 --where "status in open,in_progress" --json
tapd update story/1156789012001001234 -w 123456 --set status=in_progress --add owner=alice -n --diff --json
```

- Never pass `-y` / `--yes` automatically to bypass `CONFIRMATION_REQUIRED` (exit `4`).
- If a write ever fails with exit `7` (`WRITE_OUTCOME_UNKNOWN`), **never** replay the write blindly — run the read-only `error.recovery.command` first.
