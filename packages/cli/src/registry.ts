import { z } from 'zod'
import { ENTITIES, requireEntity, requireEntityCapability } from './entities.js'
import { CliErrors, guardPreWrite } from './errors.js'
import {
  asStringArray,
  parseCsvValues,
  parseFieldName,
  parseTarget,
  parseWorkspaceId,
  resolveRequestSource,
} from './input.js'
import { applyMultiUserUpdate, buildDiffChanges, compileMutationFlags } from './mutation-flags.js'
import { formatCollection, renderCard, renderDiff } from './output.js'
import { authorizeExecution } from './policy.js'
import { compileWhereFlags, parseSortFlag } from './query-flags.js'
import {
  commentCreateRequestSchema,
  commentListRequestSchema,
  countRequestSchema,
  createRequestSchema,
  decimalIdSchema,
  deleteRequestSchema,
  findRequestSchema,
  getRequestSchema,
  TAPD_DEFAULT_LIMIT,
  TAPD_MAX_LIMIT,
  updateRequestSchema,
} from './schemas.js'
import { createTapdAdapter } from './sdk-adapter.js'
import type {
  CommandContext,
  CommandResult,
  Descriptor,
  FieldSchema,
  OptionDefinition,
} from './types.js'

export type { CommandResult, Descriptor, OptionDefinition }

export function parseSchema<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input)
  if (result.success) return result.data
  const issue = result.error.issues[0]
  const field = issue.path.join('.') || 'input'
  const message =
    issue.code === 'unrecognized_keys' ? 'Unexpected property in input.' : issue.message
  throw CliErrors.invalidInput(message, field)
}

export const resourceDescriptions = new Map([
  ['auth', 'Sign in and select a TAPD authentication profile (Basic or OAuth).'],
  ['file', 'Upload images/attachments or download attachments from TAPD.'],
])

export const globalOptions = [
  ['--json', 'Return one JSON document; errors go to stderr.'],
  ['-o, --output <format>', 'Output format: table, card, tsv, name or json.'],
  ['--no-headers', 'Omit header line in table and tsv output.'],
  ['--color <mode>', 'Color output: auto, always or never.'],
  ['-q, --quiet', 'Suppress non-essential text; print type/ID on record actions.'],
  ['--verbose', 'Print redacted phase diagnostics to stderr.'],
  ['--no-input', 'Never prompt interactively.'],
  ['--read-only', 'Do not permit remote record writes.'],
  ['--timeout-ms <ms>', 'Input or operation deadline in milliseconds (default 30000).'],
] as const

export const catalogInput = z.strictObject({
  resource: z.string().min(1).optional(),
  search: z.string().min(1).optional(),
  effect: z.enum(['read', 'write', 'destructive']).optional(),
  offset: z.int().nonnegative().default(0),
  limit: z.int().min(1).max(100).default(25),
})

export const describeInput = z.strictObject({
  path: z.array(z.string().min(1)).min(1).max(2),
})

const summary = z.strictObject({
  name: z.string(),
  description: z.string(),
  effect: z.enum(['read', 'write', 'destructive']).optional(),
  mode: z.enum(['discover', 'validate', 'execute']).optional(),
})

const descriptorOutput = z
  .object({
    path: z.array(z.string()),
    description: z.string(),
    effect: z.enum(['read', 'write', 'destructive']),
    mode: z.enum(['discover', 'validate', 'execute']),
    requiresAuth: z.boolean(),
    inputSchema: z.record(z.string(), z.unknown()),
    outputSchema: z.record(z.string(), z.unknown()),
  })
  .loose()

function operation<T>(
  input: z.ZodType<T>,
  handler: (value: T, context: CommandContext) => ReturnType<Descriptor['run']>,
) {
  return {
    input,
    run: (value: Record<string, unknown>, context: CommandContext) =>
      handler(parseSchema(input, value), context),
  }
}

function resolveWorkspaceId(raw: unknown, fallback?: string): string {
  const candidate =
    (typeof raw === 'string' && raw.trim() ? raw : undefined) ??
    fallback ??
    process.env.TAPD_WORKSPACE_ID
  if (!candidate?.trim()) {
    throw CliErrors.invalidInput(
      'Missing workspace ID. Pass -w <workspace_id> or set TAPD_WORKSPACE_ID.',
      'workspace',
    )
  }
  return parseWorkspaceId(candidate, 'workspace')
}

function validationResult(
  command: string,
  request: Record<string, unknown>,
  unchecked: string[],
  extraMeta: Record<string, unknown> = {},
): CommandResult {
  return {
    data: { valid: true, command, request, unchecked },
    meta: { mode: 'validate', ...extraMeta },
    text: `Validated '${command}' request locally (0 network calls).`,
  }
}

function formatSingleRecord(
  record: Record<string, unknown>,
  entity: string,
  context: CommandContext,
): string {
  const id = typeof record.id === 'string' ? record.id : ''
  const ref = id ? `${entity}/${id}` : entity
  if (context.quiet || context.outputFormat === 'name') return ref
  if (context.outputFormat === 'tsv') {
    return formatCollection([record], Object.keys(record), context)
  }
  if (context.outputFormat === 'table') {
    return formatCollection([record], Object.keys(record), context)
  }
  return renderCard(record, { title: ref, color: context.colorStdout })
}

const empty = z.strictObject({})
const profileName = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/)
const profileSummary = z.strictObject({
  name: profileName,
  baseUrl: z.string(),
  method: z.enum(['basic', 'oauth']),
  defaultWorkspaceId: decimalIdSchema.optional(),
  expiresAt: z.int().positive().optional(),
})
const authErrors = ['AUTH_STORAGE_UNAVAILABLE', 'AUTH_REQUIRED', 'CONFIG_INVALID', 'REQUEST_FAILED']
const onlineReadErrors = [...authErrors, 'FORBIDDEN', 'NOT_FOUND', 'INVALID_FIELD_VALUE']
const onlineWriteErrors = [
  ...onlineReadErrors,
  'READ_ONLY',
  'CONFIRMATION_REQUIRED',
  'WRITE_OUTCOME_UNKNOWN',
]

const offlineJsonOption: OptionDefinition = {
  flag: '-f, --input <source>',
  description: 'Read strict UTF-8 JSON request from a file path or - for stdin.',
}
const validateOption: OptionDefinition = {
  flag: '--validate',
  description: 'Validate request shape locally without network calls.',
}
const dryRunOption: OptionDefinition = {
  flag: '-n, --dry-run',
  description: 'Preview intended write operation without sending it.',
}
const diffOption: OptionDefinition = {
  flag: '--diff',
  description: 'Fetch current values during --dry-run to show observed vs proposed changes.',
}
const yesOption: OptionDefinition = {
  flag: '-y, --yes',
  description: 'Confirm remote write execution in non-interactive mode.',
}
const workspaceOption: OptionDefinition = {
  flag: '-w, --workspace <id>',
  description: 'TAPD workspace ID (or set TAPD_WORKSPACE_ID).',
}

export const commands: Descriptor[] = [
  {
    path: ['auth', 'login'],
    description: 'Sign in interactively and save a local profile (Basic or OAuth).',
    effect: 'read',
    mode: 'execute',
    requiresAuth: false,
    localWrite: true,
    errors: [...authErrors, 'INTERACTION_REQUIRED'],
    arguments: [],
    options: [],
    ...operation(empty, async (input, context) =>
      (await import('./auth-commands.js')).login(input, context),
    ),
    output: profileSummary,
    constraints: [
      'Requires an interactive Windows terminal (DPAPI). Supports Basic (client + secret) and OAuth access token. Default endpoint: https://apiv2.tapd.tencent.com.',
    ],
    examples: [['auth', 'login']],
    relatedCommands: [
      ['auth', 'status'],
      ['auth', 'logout'],
    ],
  },
  {
    path: ['auth', 'list'],
    description: 'List local authentication profiles without contacting TAPD.',
    effect: 'read',
    mode: 'execute',
    requiresAuth: false,
    errors: ['AUTH_STORAGE_UNAVAILABLE'],
    arguments: [],
    options: [],
    ...operation(empty, async (input, context) =>
      (await import('./auth-commands.js')).list(input, context),
    ),
    output: z.strictObject({ current: profileName.nullable(), profiles: z.array(profileSummary) }),
    constraints: [],
    examples: [['auth', 'list', '--json']],
    relatedCommands: [['auth', 'use']],
  },
  {
    path: ['auth', 'use'],
    description: 'Select a local authentication profile without contacting TAPD.',
    effect: 'read',
    mode: 'execute',
    requiresAuth: false,
    localWrite: true,
    errors: ['AUTH_STORAGE_UNAVAILABLE'],
    arguments: [{ name: 'name', description: 'Existing profile name.' }],
    options: [],
    ...operation(z.strictObject({ name: profileName }), async (input, context) =>
      (await import('./auth-commands.js')).use(input, context),
    ),
    output: profileSummary,
    constraints: ['Explicit TAPD environment variables take precedence over profiles.'],
    examples: [['auth', 'use', 'work']],
    relatedCommands: [['auth', 'list']],
  },
  {
    path: ['auth', 'status'],
    description: 'Check active authentication configuration (Basic or OAuth).',
    effect: 'read',
    mode: 'execute',
    requiresAuth: true,
    errors: authErrors,
    arguments: [],
    options: [],
    ...operation(empty, async (input, context) =>
      (await import('./auth-commands.js')).status(input, context),
    ),
    output: z.strictObject({
      source: z.enum(['environment', 'profile']),
      baseUrl: z.string(),
      method: profileSummary.shape.method,
      name: profileName.optional(),
      defaultWorkspaceId: decimalIdSchema.optional(),
      expiresAt: z.int().positive().optional(),
      verified: z.boolean(),
    }),
    constraints: [
      'Set TAPD_CLIENT + TAPD_SECRET (Basic) or TAPD_ACCESS_TOKEN (OAuth). Optional: TAPD_BASE_URL (default https://apiv2.tapd.tencent.com).',
    ],
    examples: [['auth', 'status', '--json']],
    relatedCommands: [['auth', 'login']],
  },
  {
    path: ['auth', 'logout'],
    description: 'Remove the current local authentication profile.',
    effect: 'read',
    mode: 'execute',
    requiresAuth: false,
    localWrite: true,
    errors: ['AUTH_STORAGE_UNAVAILABLE'],
    arguments: [],
    options: [],
    ...operation(empty, async (input, context) =>
      (await import('./auth-commands.js')).logout(input, context),
    ),
    output: z.strictObject({ removed: profileName.nullable() }),
    constraints: ['Does not revoke server-side OAuth tokens.'],
    examples: [['auth', 'logout']],
    relatedCommands: [['auth', 'list']],
  },
  {
    path: ['commands'],
    description: 'List CLI commands offline without contacting TAPD.',
    effect: 'read',
    mode: 'discover',
    requiresAuth: false,
    errors: ['INVALID_INPUT'],
    arguments: [{ name: 'resource', description: 'Optional command group filter (e.g. auth).' }],
    options: [
      { flag: '--search <text>', description: 'Filter commands by name or description.' },
      { flag: '--effect <effect>', description: 'Filter by effect: read, write or destructive.' },
      { flag: '--offset <n>', description: 'Pagination offset.', encoding: 'integer' },
      { flag: '--limit <n>', description: 'Page size (1–100, default 25).', encoding: 'integer' },
    ],
    ...operation(catalogInput, (input, context) => {
      const needle = input.search?.toLowerCase()
      const filtered = commands.filter((def) => {
        if (input.resource && def.path[0] !== input.resource) return false
        if (input.effect && def.effect !== input.effect) return false
        if (!needle) return true
        const hay = `${def.path.join(' ')} ${def.description}`.toLowerCase()
        return hay.includes(needle)
      })
      const page = filtered.slice(input.offset, input.offset + input.limit)
      const nextOffset =
        input.offset + page.length < filtered.length ? input.offset + page.length : null
      const rows = page.map((def) => ({
        name: def.path.join(' '),
        effect: def.effect,
        mode: def.mode,
        description: def.description,
      }))
      return {
        data: rows,
        meta: {
          count: rows.length,
          total: filtered.length,
          offset: input.offset,
          limit: input.limit,
          nextOffset,
        },
        text: formatCollection(rows, ['name', 'effect', 'mode', 'description'], context),
      }
    }),
    output: z.array(summary),
    constraints: ['Offline only: never reads credentials or touches the network.'],
    examples: [
      ['commands', '--json'],
      ['commands', '--effect', 'write', '--json'],
      ['commands', 'auth', '--json'],
    ],
    relatedCommands: [['inspect'], ['entities']],
  },
  {
    path: ['inspect'],
    description: 'Export JSON Schema and contract metadata for a command offline.',
    aliases: ['describe'],
    effect: 'read',
    mode: 'discover',
    requiresAuth: false,
    errors: ['INVALID_INPUT', 'UNKNOWN_COMMAND'],
    arguments: [
      { name: 'path', description: 'Command path (e.g. find or auth status).', variadic: true },
    ],
    options: [],
    ...operation(describeInput, ({ path }) => {
      const match = commands.find(
        (def) => def.path.length === path.length && def.path.every((seg, idx) => seg === path[idx]),
      )
      if (!match) {
        throw CliErrors.unknownCommand(
          `Unknown command '${path.join(' ')}'.`,
          'path',
          unknownCommandHint(path.join(' ')),
        )
      }
      return {
        data: {
          path: match.path,
          description: match.description,
          effect: match.effect,
          mode: match.mode,
          requiresAuth: match.requiresAuth,
          capabilities: {
            validate: Boolean(match.supportsValidate),
            dryRun: Boolean(match.supportsDryRun),
            diff: Boolean(match.supportsDiff),
          },
          errors: match.errors ?? [],
          arguments: match.arguments,
          options: match.options.map((opt) => ({ flag: opt.flag, description: opt.description })),
          inputSchema: z.toJSONSchema(match.input, { io: 'input' }) as Record<string, unknown>,
          outputSchema: z.toJSONSchema(match.output, { io: 'output' }) as Record<string, unknown>,
          constraints: match.constraints,
          examples: match.examples.map((ex) => `tapd ${ex.join(' ')}`),
          relatedCommands: match.relatedCommands.map((rel) => rel.join(' ')),
        },
      }
    }),
    output: descriptorOutput,
    constraints: ['Offline only: never reads credentials or touches the network.'],
    examples: [
      ['inspect', 'find', '--json'],
      ['inspect', 'update', '--json'],
    ],
    relatedCommands: [['commands']],
  },
  {
    path: ['entities'],
    description: 'List supported TAPD core entities and their CLI capabilities offline.',
    effect: 'read',
    mode: 'discover',
    requiresAuth: false,
    errors: ['INVALID_INPUT'],
    arguments: [],
    options: [{ flag: '--search <text>', description: 'Filter entities by name or description.' }],
    ...operation(
      z.strictObject({ search: z.string().min(1).optional() }),
      ({ search }, context) => {
        const needle = search?.toLowerCase()
        const rows = ENTITIES.filter(
          (e) =>
            !needle ||
            e.name.includes(needle) ||
            e.description.toLowerCase().includes(needle) ||
            e.aliases.some((a) => a.includes(needle)),
        ).map((e) => ({
          name: e.name,
          wrapperKey: e.wrapperKey,
          aliases: [...e.aliases],
          multiUserFields: [...e.multiUserFields],
          capabilities: e.capabilities,
          description: e.description,
        }))
        return {
          data: rows,
          meta: { count: rows.length },
          text: formatCollection(rows, ['name', 'wrapperKey', 'description'], context),
        }
      },
    ),
    output: z.array(
      z.strictObject({
        name: z.string(),
        wrapperKey: z.string(),
        aliases: z.array(z.string()),
        multiUserFields: z.array(z.string()),
        capabilities: z.record(z.string(), z.boolean()),
        description: z.string(),
      }),
    ),
    constraints: ['Core verbs cover these curated entities only (no dynamic api call proxy).'],
    examples: [['entities'], ['entities', '--json']],
    relatedCommands: [['explain'], ['find']],
  },
  {
    path: ['workspaces'],
    description: 'List TAPD workspaces accessible to the authenticated identity.',
    effect: 'read',
    mode: 'execute',
    requiresAuth: true,
    supportsValidate: true,
    errors: onlineReadErrors,
    arguments: [],
    options: [validateOption],
    ...operation(
      z.strictObject({ validate: z.boolean().optional() }),
      async ({ validate }, ctx) => {
        if (validate) {
          return validationResult('workspaces', {}, ['workspace_access'])
        }
        const adapter = await createTapdAdapter(ctx)
        const rows = await adapter.listWorkspaces()
        return {
          data: rows,
          meta: { count: rows.length },
          text: formatCollection(rows, ['id', 'name', 'status'], ctx),
        }
      },
    ),
    output: z.unknown(),
    constraints: ['Requires TAPD authentication.'],
    examples: [['workspaces', '--json']],
    relatedCommands: [['entities'], ['explain']],
  },
  {
    path: ['explain'],
    description: 'Inspect TAPD field metadata, custom fields, and workflow status names.',
    effect: 'read',
    mode: 'execute',
    requiresAuth: true,
    supportsValidate: true,
    errors: onlineReadErrors,
    arguments: [
      { name: 'target', description: 'Entity or entity.field (e.g. story or story.status).' },
    ],
    options: [workspaceOption, validateOption],
    ...operation(
      z.strictObject({
        target: z.string().min(1),
        workspace: z.string().optional(),
        validate: z.boolean().optional(),
      }),
      async ({ target, workspace, validate }, ctx) => {
        const parts = target.split('.')
        if (parts.length > 2 || !parts[0]) {
          throw CliErrors.invalidInput('Expected <entity> or <entity>.<field>.', 'target')
        }
        const entity = requireEntity(parts[0], 'target')
        const field = parts[1] ? parseFieldName(parts[1], 'field') : undefined
        const workspaceId = resolveWorkspaceId(workspace)
        const request = {
          entity: entity.name,
          ...(field ? { field } : {}),
          workspace_id: workspaceId,
        }
        if (validate) {
          return validationResult('explain', request, [
            'remote_field_schema',
            'custom_field_settings',
            'workflow_status_map',
          ])
        }
        const adapter = await createTapdAdapter(ctx)
        const schemas: Record<string, FieldSchema> = await adapter.getFieldsSchema(
          entity.name,
          workspaceId,
        )
        if (field) {
          const info = schemas[field]
          if (!info) {
            throw CliErrors.notFound(
              `Field '${field}' was not found on entity '${entity.name}'.`,
              'field',
            )
          }
          return {
            data: info,
            meta: { entity: entity.name, workspaceId },
            text: renderCard(info as unknown as Record<string, unknown>, {
              title: `${entity.name}.${field}`,
              color: ctx.colorStdout,
            }),
          }
        }
        const rows = Object.values(schemas)
        return {
          data: rows,
          meta: { entity: entity.name, workspaceId, count: rows.length },
          text: formatCollection(
            rows as unknown as Record<string, unknown>[],
            ['name', 'type', 'label', 'custom'],
            ctx,
          ),
        }
      },
    ),
    output: z.unknown(),
    constraints: ['Aggregates get*FieldsInfo, get*CustomFieldsSettings, and workflow status_map.'],
    examples: [
      ['explain', 'story', '-w', '123456', '--json'],
      ['explain', 'story.status', '-w', '123456', '--json'],
    ],
    relatedCommands: [['entities'], ['transitions']],
  },
  {
    path: ['transitions'],
    description: 'Inspect allowed workflow status transitions for a story or bug.',
    effect: 'read',
    mode: 'execute',
    requiresAuth: true,
    supportsValidate: true,
    errors: onlineReadErrors,
    arguments: [
      { name: 'target', description: 'Record target (e.g. story/1156789012001001234).' },
      { name: 'id', description: 'Optional separate decimal ID string.' },
    ],
    options: [workspaceOption, validateOption],
    ...operation(
      z.strictObject({
        target: z.string().min(1),
        id: z.string().optional(),
        workspace: z.string().optional(),
        validate: z.boolean().optional(),
      }),
      async ({ target, id, workspace, validate }, ctx) => {
        const ref = parseTarget(target, id, true)
        requireEntityCapability(ref.type, 'transitions', 'entity')
        const workspaceId = resolveWorkspaceId(workspace)
        const request = { entity: ref.type, id: ref.id, workspace_id: workspaceId }
        if (validate) {
          return validationResult('transitions', request, [
            'current_status',
            'workflow_transitions',
          ])
        }
        const adapter = await createTapdAdapter(ctx)
        const [record, transitions] = await Promise.all([
          adapter.getRecord(ref.type, ref.id, workspaceId, ['id', 'status']),
          adapter.getWorkflowTransitions(ref.type, workspaceId),
        ])
        return {
          data: {
            entity: ref.type,
            id: ref.id,
            currentStatus: record.status ?? null,
            transitions,
          },
          meta: { workspaceId },
        }
      },
    ),
    output: z.unknown(),
    constraints: ['Supported on story and bug entities.'],
    examples: [['transitions', 'story/1156789012001001234', '-w', '123456', '--json']],
    relatedCommands: [['explain'], ['update']],
  },
  {
    path: ['get'],
    description: 'Fetch a single TAPD record by type/ID.',
    effect: 'read',
    mode: 'execute',
    requiresAuth: true,
    supportsValidate: true,
    errors: onlineReadErrors,
    arguments: [
      { name: 'target', description: 'Record target (e.g. story/1156789012001001234).' },
      { name: 'id', description: 'Optional separate decimal ID string.' },
    ],
    options: [
      workspaceOption,
      {
        flag: '--fields <csv>',
        description: 'Comma-separated field names to retrieve.',
        repeatable: true,
      },
      offlineJsonOption,
      validateOption,
    ],
    ...operation(
      z.strictObject({
        target: z.string().optional(),
        id: z.string().optional(),
        workspace: z.string().optional(),
        fields: z.union([z.string(), z.array(z.string())]).optional(),
        input: z.string().optional(),
        validate: z.boolean().optional(),
      }),
      async (raw, context) => {
        const src = await resolveRequestSource(raw, ['target', 'id', 'workspace', 'fields'], {
          allowDryRun: false,
          timeoutMs: context.timeoutMs,
          signal: context.signal,
        })
        const request = src.fromJson
          ? parseSchema(getRequestSchema, src.raw)
          : (() => {
              const ref = parseTarget(raw.target, raw.id, true)
              requireEntityCapability(ref.type, 'get', 'entity')
              const fields = parseCsvValues(asStringArray(raw.fields), 'fields').map((f) =>
                parseFieldName(f, 'fields'),
              )
              return parseSchema(getRequestSchema, {
                entity: ref.type,
                id: ref.id,
                workspace_id: resolveWorkspaceId(raw.workspace),
                ...(fields.length ? { fields } : {}),
              })
            })()
        requireEntityCapability(request.entity, 'get', 'entity')
        if (src.mode === 'validate') {
          return validationResult('get', request, ['record_exists', 'field_visibility'])
        }
        const adapter = await createTapdAdapter(context)
        const record = await adapter.getRecord(
          request.entity,
          request.id,
          request.workspace_id,
          request.fields,
        )
        return {
          data: record,
          meta: { entity: request.entity, id: request.id, workspaceId: request.workspace_id },
          text: formatSingleRecord(record, request.entity, context),
        }
      },
    ),
    output: z.unknown(),
    constraints: [
      'IDs are validated and preserved as decimal strings (never coerced to JS number).',
    ],
    examples: [['get', 'story/1156789012001001234', '-w', '123456', '--json']],
    relatedCommands: [['find'], ['update']],
  },
  {
    path: ['find'],
    description: 'Search TAPD records with bounded pagination and inline filters.',
    effect: 'read',
    mode: 'execute',
    requiresAuth: true,
    supportsValidate: true,
    errors: onlineReadErrors,
    arguments: [{ name: 'entity', description: 'Entity name (story, bug, task, iteration, ...).' }],
    options: [
      workspaceOption,
      {
        flag: '--where <expr>',
        description: 'Filter expression (repeatable, ANDed).',
        repeatable: true,
      },
      { flag: '--fields <csv>', description: 'Comma-separated field names.', repeatable: true },
      { flag: '--sort <field[:asc|desc]>', description: 'Sort order (e.g. modified:desc).' },
      { flag: '--removed', description: 'Query removed / recycle-bin records when supported.' },
      {
        flag: '--limit <n>',
        description: `Page size (1–${TAPD_MAX_LIMIT}, default ${TAPD_DEFAULT_LIMIT}).`,
        encoding: 'integer',
      },
      { flag: '--page <n>', description: '1-based page number (default 1).', encoding: 'integer' },
      offlineJsonOption,
      validateOption,
    ],
    ...operation(
      z.strictObject({
        entity: z.string().optional(),
        workspace: z.string().optional(),
        where: z.array(z.string()).optional(),
        fields: z.union([z.string(), z.array(z.string())]).optional(),
        sort: z.string().optional(),
        removed: z.boolean().optional(),
        limit: z.int().optional(),
        page: z.int().optional(),
        input: z.string().optional(),
        validate: z.boolean().optional(),
      }),
      async (raw, context) => {
        const src = await resolveRequestSource(
          raw,
          ['entity', 'workspace', 'where', 'fields', 'sort', 'removed', 'limit', 'page'],
          { allowDryRun: false, timeoutMs: context.timeoutMs, signal: context.signal },
        )
        const request = src.fromJson
          ? parseSchema(findRequestSchema, src.raw)
          : (() => {
              if (!raw.entity) throw CliErrors.invalidInput('Expected an entity name.', 'entity')
              const entity = requireEntityCapability(raw.entity, 'find', 'entity')
              const fields = parseCsvValues(asStringArray(raw.fields), 'fields').map((f) =>
                parseFieldName(f, 'fields'),
              )
              return parseSchema(findRequestSchema, {
                entity: entity.name,
                workspace_id: resolveWorkspaceId(raw.workspace),
                filters: compileWhereFlags(raw.where),
                ...(fields.length ? { fields } : {}),
                ...(raw.sort ? { order: parseSortFlag(raw.sort) } : {}),
                removed: Boolean(raw.removed),
                limit: raw.limit ?? TAPD_DEFAULT_LIMIT,
                page: raw.page ?? 1,
              })
            })()
        requireEntityCapability(request.entity, request.removed ? 'removed' : 'find', 'entity')
        if (src.mode === 'validate') {
          return validationResult('find', request, [
            'remote_filter_fields',
            'workflow_status_values',
          ])
        }
        const adapter = await createTapdAdapter(context)
        const rows = await adapter.findRecords(request)
        const hasMore = rows.length < request.limit ? false : null
        const columns =
          request.fields && request.fields.length > 0
            ? request.fields
            : Array.from(new Set(rows.flatMap((r) => Object.keys(r)))).slice(0, 6)
        return {
          data: rows,
          meta: {
            entity: request.entity,
            workspaceId: request.workspace_id,
            count: rows.length,
            page: request.page,
            limit: request.limit,
            hasMore,
          },
          text: formatCollection(rows, columns, context, {
            footer:
              hasMore === null
                ? `Showing ${rows.length} row(s) on page ${request.page}; use 'tapd count' for exact totals.`
                : undefined,
          }),
        }
      },
    ),
    output: z.unknown(),
    constraints: [
      `limit must be 1–${TAPD_MAX_LIMIT} (default ${TAPD_DEFAULT_LIMIT}); page is 1-based.`,
      'Do not combine -f/--input with inline business flags.',
    ],
    examples: [
      ['find', 'story', '-w', '123456', '--where', 'status in open,in_progress', '--json'],
      ['find', 'bug', '-w', '123456', '--where', 'title~login', '--limit', '10', '--json'],
    ],
    relatedCommands: [['count'], ['get']],
  },
  {
    path: ['count'],
    description: 'Count matching TAPD records via the server /count endpoint.',
    effect: 'read',
    mode: 'execute',
    requiresAuth: true,
    supportsValidate: true,
    errors: onlineReadErrors,
    arguments: [{ name: 'entity', description: 'Entity name (story, bug, task, iteration, ...).' }],
    options: [
      workspaceOption,
      { flag: '--where <expr>', description: 'Filter expression (repeatable).', repeatable: true },
      offlineJsonOption,
      validateOption,
    ],
    ...operation(
      z.strictObject({
        entity: z.string().optional(),
        workspace: z.string().optional(),
        where: z.array(z.string()).optional(),
        input: z.string().optional(),
        validate: z.boolean().optional(),
      }),
      async (raw, context) => {
        const src = await resolveRequestSource(raw, ['entity', 'workspace', 'where'], {
          allowDryRun: false,
          timeoutMs: context.timeoutMs,
          signal: context.signal,
        })
        const request = src.fromJson
          ? parseSchema(countRequestSchema, src.raw)
          : (() => {
              if (!raw.entity) throw CliErrors.invalidInput('Expected an entity name.', 'entity')
              const entity = requireEntityCapability(raw.entity, 'count', 'entity')
              return parseSchema(countRequestSchema, {
                entity: entity.name,
                workspace_id: resolveWorkspaceId(raw.workspace),
                filters: compileWhereFlags(raw.where),
              })
            })()
        requireEntityCapability(request.entity, 'count', 'entity')
        if (src.mode === 'validate') {
          return validationResult('count', request, ['remote_filter_fields'])
        }
        const adapter = await createTapdAdapter(context)
        const count = await adapter.countRecords(request)
        return {
          data: { entity: request.entity, workspace_id: request.workspace_id, count },
          meta: { entity: request.entity, workspaceId: request.workspace_id },
          text: String(count),
        }
      },
    ),
    output: z.unknown(),
    constraints: ['Use count instead of inferring totals from paginated find results.'],
    examples: [['count', 'story', '-w', '123456', '--where', 'status=open', '--json']],
    relatedCommands: [['find']],
  },
  {
    path: ['comments'],
    description: 'List comments attached to a story, bug, or task.',
    effect: 'read',
    mode: 'execute',
    requiresAuth: true,
    supportsValidate: true,
    errors: onlineReadErrors,
    arguments: [
      { name: 'target', description: 'Parent target (e.g. story/1156789012001001234).' },
      { name: 'id', description: 'Optional separate decimal ID string.' },
    ],
    options: [
      workspaceOption,
      { flag: '--limit <n>', description: `Page size (1–${TAPD_MAX_LIMIT}).`, encoding: 'integer' },
      { flag: '--page <n>', description: '1-based page number.', encoding: 'integer' },
      validateOption,
    ],
    ...operation(
      z.strictObject({
        target: z.string().min(1),
        id: z.string().optional(),
        workspace: z.string().optional(),
        limit: z.int().optional(),
        page: z.int().optional(),
        validate: z.boolean().optional(),
      }),
      async (raw, context) => {
        const ref = parseTarget(raw.target, raw.id, true)
        const def = requireEntityCapability(ref.type, 'comments', 'entity')
        const request = parseSchema(commentListRequestSchema, {
          entity: ref.type,
          id: ref.id,
          workspace_id: resolveWorkspaceId(raw.workspace),
          limit: raw.limit ?? TAPD_DEFAULT_LIMIT,
          page: raw.page ?? 1,
        })
        if (raw.validate) {
          return validationResult('comments', { ...request, entry_type: def.commentEntryType }, [
            'record_exists',
          ])
        }
        const adapter = await createTapdAdapter(context)
        const rows = await adapter.listComments(
          request.entity,
          request.id,
          request.workspace_id,
          request.limit,
          request.page,
        )
        return {
          data: rows,
          meta: {
            entity: request.entity,
            id: request.id,
            workspaceId: request.workspace_id,
            count: rows.length,
            page: request.page,
            limit: request.limit,
            hasMore: rows.length < request.limit ? false : null,
          },
          text: formatCollection(rows, ['id', 'author', 'created', 'description'], context),
        }
      },
    ),
    output: z.unknown(),
    constraints: ['Automatically normalizes entry_type (story->stories, task->tasks, bug->bug).'],
    examples: [['comments', 'story/1156789012001001234', '-w', '123456', '--json']],
    relatedCommands: [['comment']],
  },
  {
    path: ['create'],
    description: 'Create a new TAPD record.',
    effect: 'write',
    mode: 'execute',
    requiresAuth: true,
    supportsValidate: true,
    supportsDryRun: true,
    errors: onlineWriteErrors,
    arguments: [{ name: 'entity', description: 'Entity name (story, bug, task, iteration, ...).' }],
    options: [
      workspaceOption,
      {
        flag: '--set <field=value>',
        description: 'Set field value (repeatable).',
        repeatable: true,
      },
      {
        flag: '--clear <fields>',
        description: 'Clear field(s) to empty string.',
        repeatable: true,
      },
      offlineJsonOption,
      validateOption,
      dryRunOption,
      yesOption,
    ],
    ...operation(
      z.strictObject({
        entity: z.string().optional(),
        workspace: z.string().optional(),
        set: z.array(z.string()).optional(),
        clear: z.array(z.string()).optional(),
        input: z.string().optional(),
        validate: z.boolean().optional(),
        dryRun: z.boolean().optional(),
        yes: z.boolean().optional(),
      }),
      async (raw, context) => {
        const { request, atomicity, src } = await guardPreWrite(async () => {
          const loaded = await resolveRequestSource(raw, ['entity', 'workspace', 'set', 'clear'], {
            allowDryRun: true,
            timeoutMs: context.timeoutMs,
            signal: context.signal,
          })
          const built = loaded.fromJson
            ? {
                request: parseSchema(createRequestSchema, loaded.raw),
                atomicity: 'native' as const,
              }
            : (() => {
                if (!raw.entity) throw CliErrors.invalidInput('Expected an entity name.', 'entity')
                const entity = requireEntityCapability(raw.entity, 'create', 'entity')
                const compiled = compileMutationFlags(
                  entity.name,
                  { set: raw.set, clear: raw.clear },
                  undefined,
                  false,
                )
                return {
                  request: parseSchema(createRequestSchema, {
                    entity: entity.name,
                    workspace_id: resolveWorkspaceId(raw.workspace),
                    data: compiled.data,
                  }),
                  atomicity: compiled.atomicity,
                }
              })()
          requireEntityCapability(built.request.entity, 'create', 'entity')
          return { ...built, src: loaded }
        })
        const decision = await authorizeExecution({
          effect: 'write',
          mode: src.mode,
          supportsDiff: false,
          readOnly: context.readOnly,
          confirmed: context.yes,
          interactive: context.interactive,
          signal: context.signal,
          targetLabel: request.entity,
          prompt: context.prompt,
        })
        if (src.mode === 'validate') {
          return validationResult(
            'create',
            request,
            ['required_fields', 'workflow_status_values'],
            { outcome: 'not_attempted', atomicity },
          )
        }
        if (decision === 'localOnly') {
          const changes = buildDiffChanges(request.data)
          return {
            data: {
              dryRun: true,
              entity: request.entity,
              workspace_id: request.workspace_id,
              changes,
            },
            meta: { mode: 'dryRun', outcome: 'not_attempted', atomicity },
            text: renderDiff({ type: request.entity }, changes, {
              hasObserved: false,
              color: context.colorStdout,
            }),
          }
        }
        const adapter = await guardPreWrite(() => createTapdAdapter(context))
        const created = await adapter.createRecord(
          request.entity,
          request.workspace_id,
          request.data,
        )
        return {
          data: created,
          meta: {
            mode: 'execute',
            outcome: 'confirmed',
            atomicity,
            entity: request.entity,
            workspaceId: request.workspace_id,
          },
          text: formatSingleRecord(created, request.entity, context),
        }
      },
    ),
    output: z.unknown(),
    constraints: [
      'Non-interactive execution requires -y/--yes. Never auto-replayed on network error.',
    ],
    examples: [['create', 'story', '-w', '123456', '--set', 'name=Add CLI', '-n', '--json']],
    relatedCommands: [['update'], ['explain']],
  },
  {
    path: ['update'],
    description: 'Update an existing TAPD record with single-dispatch safety.',
    effect: 'write',
    mode: 'execute',
    requiresAuth: true,
    supportsValidate: true,
    supportsDryRun: true,
    supportsDiff: true,
    errors: onlineWriteErrors,
    arguments: [
      { name: 'target', description: 'Record target (e.g. story/1156789012001001234).' },
      { name: 'id', description: 'Optional separate decimal ID string.' },
    ],
    options: [
      workspaceOption,
      {
        flag: '--set <field=value>',
        description: 'Set field value (repeatable).',
        repeatable: true,
      },
      {
        flag: '--add <field=users>',
        description: 'Add user(s) to semicolon multi-user field (read-modify-write).',
        repeatable: true,
      },
      {
        flag: '--remove <field=users>',
        description: 'Remove user(s) from semicolon multi-user field (read-modify-write).',
        repeatable: true,
      },
      {
        flag: '--clear <fields>',
        description: 'Clear field(s) to empty string.',
        repeatable: true,
      },
      offlineJsonOption,
      validateOption,
      dryRunOption,
      diffOption,
      yesOption,
    ],
    ...operation(
      z.strictObject({
        target: z.string().optional(),
        id: z.string().optional(),
        workspace: z.string().optional(),
        set: z.array(z.string()).optional(),
        add: z.array(z.string()).optional(),
        remove: z.array(z.string()).optional(),
        clear: z.array(z.string()).optional(),
        input: z.string().optional(),
        validate: z.boolean().optional(),
        dryRun: z.boolean().optional(),
        diff: z.boolean().optional(),
        yes: z.boolean().optional(),
      }),
      async (raw, context) => {
        const { request, atomicity, src } = await guardPreWrite(async () => {
          const loaded = await resolveRequestSource(
            raw,
            ['target', 'id', 'workspace', 'set', 'add', 'remove', 'clear'],
            { allowDryRun: true, timeoutMs: context.timeoutMs, signal: context.signal },
          )
          const built = loaded.fromJson
            ? (() => {
                const parsed = parseSchema(updateRequestSchema, loaded.raw)
                const hasRmw = Object.values(parsed.multiUserModes ?? {}).some(
                  (m) => m === 'add' || m === 'remove',
                )
                return {
                  request: parsed,
                  atomicity: (hasRmw ? 'read_modify_write' : 'native') as
                    | 'read_modify_write'
                    | 'native',
                }
              })()
            : (() => {
                const ref = parseTarget(raw.target, raw.id, true)
                requireEntityCapability(ref.type, 'update', 'entity')
                const compiled = compileMutationFlags(ref.type, {
                  set: raw.set,
                  add: raw.add,
                  remove: raw.remove,
                  clear: raw.clear,
                })
                return {
                  request: parseSchema(updateRequestSchema, {
                    entity: ref.type,
                    id: ref.id,
                    workspace_id: resolveWorkspaceId(raw.workspace),
                    data: compiled.data,
                    ...(compiled.multiUserModes ? { multiUserModes: compiled.multiUserModes } : {}),
                  }),
                  atomicity: compiled.atomicity,
                }
              })()
          requireEntityCapability(built.request.entity, 'update', 'entity')
          return { ...built, src: loaded }
        })
        const targetLabel = `${request.entity}/${request.id}`
        const decision = await authorizeExecution({
          effect: 'write',
          mode: src.mode,
          supportsDiff: true,
          readOnly: context.readOnly,
          confirmed: context.yes,
          interactive: context.interactive,
          signal: context.signal,
          targetLabel,
          prompt: context.prompt,
        })
        if (src.mode === 'validate') {
          return validationResult('update', request, ['record_exists', 'workflow_transitions'], {
            outcome: 'not_attempted',
            atomicity,
          })
        }
        if (decision === 'localOnly') {
          const changes = buildDiffChanges(request.data, request.multiUserModes)
          return {
            data: {
              dryRun: true,
              entity: request.entity,
              id: request.id,
              workspace_id: request.workspace_id,
              atomicity,
              changes,
            },
            meta: { mode: 'dryRun', outcome: 'not_attempted', atomicity },
            text: renderDiff({ type: request.entity, id: request.id }, changes, {
              hasObserved: false,
              color: context.colorStdout,
            }),
          }
        }

        const adapter = await guardPreWrite(() => createTapdAdapter(context))
        const resolvePayload = async (observed: Record<string, unknown>) => {
          const payload: Record<string, unknown> = { ...request.data }
          for (const [field, mode] of Object.entries(request.multiUserModes ?? {})) {
            if (!Object.hasOwn(payload, field)) continue
            const rawVal = payload[field]
            const list = Array.isArray(rawVal) ? rawVal.map(String) : [String(rawVal)]
            payload[field] = applyMultiUserUpdate(observed[field], mode, list)
          }
          return payload
        }

        if (src.mode === 'diff') {
          const observed = await adapter.getRecord(
            request.entity,
            request.id,
            request.workspace_id,
            ['id', ...Object.keys(request.data)],
          )
          const resolved = await resolvePayload(observed)
          const changes = buildDiffChanges(resolved, request.multiUserModes, observed)
          return {
            data: {
              dryRun: true,
              diff: true,
              entity: request.entity,
              id: request.id,
              workspace_id: request.workspace_id,
              atomicity,
              changes,
            },
            meta: { mode: 'diff', outcome: 'not_attempted', atomicity },
            text: renderDiff({ type: request.entity, id: request.id }, changes, {
              hasObserved: true,
              color: context.colorStdout,
            }),
          }
        }

        let payload = request.data
        if (atomicity === 'read_modify_write') {
          const observed = await guardPreWrite(() =>
            adapter.getRecord(request.entity, request.id, request.workspace_id, [
              'id',
              ...Object.keys(request.data),
            ]),
          )
          payload = await resolvePayload(observed)
        }
        const updated = await adapter.updateRecord(
          request.entity,
          request.id,
          request.workspace_id,
          payload,
        )
        return {
          data: updated,
          meta: {
            mode: 'execute',
            outcome: 'confirmed',
            atomicity,
            entity: request.entity,
            id: request.id,
            workspaceId: request.workspace_id,
          },
          text: formatSingleRecord(updated, request.entity, context),
        }
      },
    ),
    output: z.unknown(),
    constraints: [
      'One operation per field; --add/--remove on semicolon multi-user fields are non-atomic read-modify-write.',
      'Non-interactive execution requires -y/--yes. Uncertain outcomes exit 7.',
    ],
    examples: [
      [
        'update',
        'story/1156789012001001234',
        '-w',
        '123456',
        '--set',
        'status=in_progress',
        '--add',
        'owner=alice',
        '-n',
        '--diff',
        '--json',
      ],
    ],
    relatedCommands: [['get'], ['transitions'], ['explain']],
  },
  {
    path: ['delete'],
    description: 'Delete a TAPD record (only for entities with an official delete endpoint).',
    effect: 'destructive',
    mode: 'execute',
    requiresAuth: true,
    supportsValidate: true,
    supportsDryRun: true,
    errors: onlineWriteErrors,
    arguments: [
      { name: 'target', description: 'Record target (e.g. story/1156789012001001234).' },
      { name: 'id', description: 'Optional separate decimal ID string.' },
    ],
    options: [workspaceOption, offlineJsonOption, validateOption, dryRunOption, yesOption],
    ...operation(
      z.strictObject({
        target: z.string().optional(),
        id: z.string().optional(),
        workspace: z.string().optional(),
        input: z.string().optional(),
        validate: z.boolean().optional(),
        dryRun: z.boolean().optional(),
        yes: z.boolean().optional(),
      }),
      async (raw, context) => {
        const { request, src } = await guardPreWrite(async () => {
          const loaded = await resolveRequestSource(raw, ['target', 'id', 'workspace'], {
            allowDryRun: true,
            timeoutMs: context.timeoutMs,
            signal: context.signal,
          })
          const built = loaded.fromJson
            ? parseSchema(deleteRequestSchema, loaded.raw)
            : (() => {
                const ref = parseTarget(raw.target, raw.id, true)
                return parseSchema(deleteRequestSchema, {
                  entity: ref.type,
                  id: ref.id,
                  workspace_id: resolveWorkspaceId(raw.workspace),
                })
              })()
          requireEntityCapability(built.entity, 'delete', 'entity')
          return { request: built, src: loaded }
        })
        const targetLabel = `${request.entity}/${request.id}`
        const decision = await authorizeExecution({
          effect: 'destructive',
          mode: src.mode,
          supportsDiff: false,
          readOnly: context.readOnly,
          confirmed: context.yes,
          interactive: context.interactive,
          signal: context.signal,
          targetLabel,
          prompt: context.prompt,
        })
        if (src.mode === 'validate') {
          return validationResult('delete', request, ['record_exists'], {
            outcome: 'not_attempted',
          })
        }
        if (decision === 'localOnly') {
          return {
            data: { dryRun: true, action: 'delete', ...request },
            meta: { mode: 'dryRun', outcome: 'not_attempted' },
            text: `Dry-run plan: delete ${targetLabel} (workspace ${request.workspace_id})`,
          }
        }
        const adapter = await guardPreWrite(() => createTapdAdapter(context))
        const result = await adapter.deleteRecord(request.entity, request.id, request.workspace_id)
        return {
          data: result,
          meta: {
            mode: 'execute',
            outcome: 'confirmed',
            entity: request.entity,
            id: request.id,
            workspaceId: request.workspace_id,
          },
          text: context.quiet ? targetLabel : `Deleted ${targetLabel}.`,
        }
      },
    ),
    output: z.unknown(),
    constraints: ['Only supported for entities exposing a delete API (story, iteration).'],
    examples: [['delete', 'story/1156789012001001234', '-w', '123456', '-n', '--json']],
    relatedCommands: [['get'], ['find']],
  },
  {
    path: ['comment'],
    description: 'Add a comment to a story, bug, or task.',
    effect: 'write',
    mode: 'execute',
    requiresAuth: true,
    supportsValidate: true,
    supportsDryRun: true,
    errors: onlineWriteErrors,
    arguments: [
      { name: 'target', description: 'Parent target (e.g. story/1156789012001001234).' },
      { name: 'id', description: 'Optional separate decimal ID string.' },
    ],
    options: [
      workspaceOption,
      { flag: '--body <text>', description: 'Comment content.' },
      { flag: '--title <text>', description: 'Optional comment title.' },
      offlineJsonOption,
      validateOption,
      dryRunOption,
      yesOption,
    ],
    ...operation(
      z.strictObject({
        target: z.string().optional(),
        id: z.string().optional(),
        workspace: z.string().optional(),
        body: z.string().optional(),
        title: z.string().optional(),
        input: z.string().optional(),
        validate: z.boolean().optional(),
        dryRun: z.boolean().optional(),
        yes: z.boolean().optional(),
      }),
      async (raw, context) => {
        const { request, def, src } = await guardPreWrite(async () => {
          const loaded = await resolveRequestSource(
            raw,
            ['target', 'id', 'workspace', 'body', 'title'],
            {
              allowDryRun: true,
              timeoutMs: context.timeoutMs,
              signal: context.signal,
            },
          )
          const built = loaded.fromJson
            ? parseSchema(commentCreateRequestSchema, loaded.raw)
            : (() => {
                const ref = parseTarget(raw.target, raw.id, true)
                return parseSchema(commentCreateRequestSchema, {
                  entity: ref.type,
                  id: ref.id,
                  workspace_id: resolveWorkspaceId(raw.workspace),
                  body: raw.body,
                  ...(raw.title !== undefined ? { title: raw.title } : {}),
                })
              })()
          const entityDef = requireEntityCapability(built.entity, 'comments', 'entity')
          return { request: built, def: entityDef, src: loaded }
        })
        const targetLabel = `${request.entity}/${request.id}`
        const decision = await authorizeExecution({
          effect: 'write',
          mode: src.mode,
          supportsDiff: false,
          readOnly: context.readOnly,
          confirmed: context.yes,
          interactive: context.interactive,
          signal: context.signal,
          targetLabel: `comment on ${targetLabel}`,
          prompt: context.prompt,
        })
        if (src.mode === 'validate') {
          return validationResult(
            'comment',
            { ...request, entry_type: def.commentEntryType },
            ['record_exists'],
            { outcome: 'not_attempted' },
          )
        }
        if (decision === 'localOnly') {
          return {
            data: { dryRun: true, entry_type: def.commentEntryType, ...request },
            meta: { mode: 'dryRun', outcome: 'not_attempted' },
            text: `Dry-run plan: add comment on ${targetLabel} (${def.commentEntryType})`,
          }
        }
        const adapter = await guardPreWrite(() => createTapdAdapter(context))
        const created = await adapter.createComment(
          request.entity,
          request.id,
          request.workspace_id,
          request.body,
          request.title,
        )
        return {
          data: created,
          meta: {
            mode: 'execute',
            outcome: 'confirmed',
            entity: request.entity,
            id: request.id,
            workspaceId: request.workspace_id,
          },
          text: formatSingleRecord(created, 'comment', context),
        }
      },
    ),
    output: z.unknown(),
    constraints: ['Automatically normalizes entry_type (story->stories, task->tasks, bug->bug).'],
    examples: [
      ['comment', 'story/1156789012001001234', '-w', '123456', '--body', 'LGTM', '-n', '--json'],
    ],
    relatedCommands: [['comments']],
  },
  {
    path: ['file', 'upload'],
    description: 'Upload an image or attachment to a TAPD workspace.',
    effect: 'write',
    mode: 'execute',
    requiresAuth: true,
    supportsValidate: true,
    supportsDryRun: true,
    errors: onlineWriteErrors,
    arguments: [{ name: 'path', description: 'Local file path to upload (max 50 MiB).' }],
    options: [
      workspaceOption,
      {
        flag: '--kind <kind>',
        description: 'Upload kind: attachment (default) or image.',
      },
      {
        flag: '--target <type/id>',
        description: 'Optional parent record for attachments (e.g. story/1156789012001001234).',
      },
      validateOption,
      dryRunOption,
      yesOption,
    ],
    ...operation(
      z.strictObject({
        path: z.string().min(1),
        workspace: z.string().optional(),
        kind: z.enum(['attachment', 'image']).default('attachment'),
        target: z.string().optional(),
        validate: z.boolean().optional(),
        dryRun: z.boolean().optional(),
        yes: z.boolean().optional(),
      }),
      async (raw, context) => {
        const { workspaceId, parent, mode } = await guardPreWrite(async () => {
          const src = await resolveRequestSource(raw, ['path', 'workspace', 'kind', 'target'], {
            allowDryRun: true,
            timeoutMs: context.timeoutMs,
            signal: context.signal,
          })
          return {
            workspaceId: resolveWorkspaceId(raw.workspace),
            parent: raw.target ? parseTarget(raw.target, undefined, true) : undefined,
            mode: src.mode,
          }
        })
        const targetLabel = parent
          ? `${raw.kind} for ${parent.type}/${parent.id}`
          : `${raw.kind} to workspace ${workspaceId}`
        const decision = await authorizeExecution({
          effect: 'write',
          mode,
          supportsDiff: false,
          readOnly: context.readOnly,
          confirmed: context.yes,
          interactive: context.interactive,
          signal: context.signal,
          targetLabel,
          prompt: context.prompt,
        })
        const req = {
          path: raw.path,
          kind: raw.kind,
          workspace_id: workspaceId,
          ...(parent ? { entity: parent.type, entry_id: parent.id } : {}),
        }
        if (mode === 'validate') {
          return validationResult('file upload', req, ['file_exists', 'file_size'], {
            outcome: 'not_attempted',
          })
        }
        if (decision === 'localOnly') {
          return {
            data: { dryRun: true, ...req },
            meta: { mode: 'dryRun', outcome: 'not_attempted' },
            text: `Dry-run plan: upload ${raw.path} as ${targetLabel}`,
          }
        }
        const adapter = await guardPreWrite(() => createTapdAdapter(context))
        const uploaded = await adapter.uploadFile(raw.kind, workspaceId, raw.path, {
          entity: parent?.type,
          entryId: parent?.id,
        })
        return {
          data: uploaded,
          meta: { mode: 'execute', outcome: 'confirmed', workspaceId, kind: raw.kind },
          text: `Uploaded ${raw.path} (${raw.kind}).`,
        }
      },
    ),
    output: z.unknown(),
    constraints: ['Max 50 MiB file size. Single-dispatch; never auto-replayed.'],
    examples: [
      [
        'file',
        'upload',
        './spec.pdf',
        '-w',
        '123456',
        '--target',
        'story/1156789012001001234',
        '-n',
      ],
    ],
    relatedCommands: [['file', 'download']],
  },
  {
    path: ['file', 'download'],
    description: 'Download a TAPD attachment safely via atomic temporary file write.',
    effect: 'read',
    mode: 'execute',
    requiresAuth: true,
    supportsValidate: true,
    errors: onlineReadErrors,
    arguments: [
      { name: 'id', description: 'Attachment decimal ID string.' },
      { name: 'output', description: 'Destination file path.' },
    ],
    options: [workspaceOption, validateOption],
    ...operation(
      z.strictObject({
        id: decimalIdSchema,
        output: z.string().min(1),
        workspace: z.string().optional(),
        validate: z.boolean().optional(),
      }),
      async (raw, context) => {
        const workspaceId = resolveWorkspaceId(raw.workspace)
        const req = { id: raw.id, output: raw.output, workspace_id: workspaceId }
        if (raw.validate) {
          return validationResult('file download', req, ['attachment_exists', 'output_writable'])
        }
        const adapter = await createTapdAdapter(context)
        const result = await adapter.downloadAttachment(workspaceId, raw.id, raw.output)
        return {
          data: result,
          meta: { workspaceId, id: raw.id },
          text: `Downloaded attachment ${raw.id} to ${result.path} (${result.bytes} bytes).`,
        }
      },
    ),
    output: z.strictObject({ path: z.string(), bytes: z.int().nonnegative() }),
    constraints: ['Writes atomically via a temporary file before renaming into place.'],
    examples: [['file', 'download', '1156789012001009999', './out.pdf', '-w', '123456']],
    relatedCommands: [['file', 'upload']],
  },
]

export function unknownCommandHint(attempt: string): string {
  if (attempt === 'api' || attempt.startsWith('api ')) {
    return "tapd-cli intentionally exposes curated core commands only (no 'api' proxy). Run 'tapd commands --json'."
  }
  return "Run 'tapd commands --json' to list available commands."
}
