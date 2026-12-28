# Changelog

## 0.1.0 (unreleased)

- Offline contract registry (`commands`, `inspect`, `entities`) with Zod 4 JSON Schema export.
- Basic (`client`/`secret`) and OAuth (`accessToken`) authentication via environment variables and Windows DPAPI local profiles.
- Hardened `@tapd/tapd-node-sdk` adapter with timeout, `AbortSignal`, single-dispatch writes (`{ retry: false }`), envelope checking, and `WRITE_OUTCOME_UNKNOWN` (exit `7`) recovery.
- Full core verbs: `workspaces`, `explain`, `transitions`, `get`, `find`, `count`, `comments`, `create`, `update` (with live `--dry-run --diff` and semicolon multi-user RMW notice), `delete`, `comment`, `file upload`, and `file download`.
- TLA+ and Lean 4 formal verification of `planPolicy`, pagination bounds, and write outcome classification.
