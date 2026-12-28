import { CliErrors } from './errors.js'

export interface EntityCapabilities {
  get: boolean
  find: boolean
  count: boolean
  create: boolean
  update: boolean
  delete: boolean
  removed: boolean
  fieldsInfo: boolean
  customFields: boolean
  transitions: boolean
  comments: boolean
}

export interface EntityDefinition {
  name: string
  aliases: readonly string[]
  description: string
  wrapperKey: string
  commentEntryType?: string
  multiUserFields: readonly string[]
  readOnlyFields: readonly string[]
  capabilities: EntityCapabilities
}

export const ENTITIES: readonly EntityDefinition[] = [
  {
    name: 'story',
    aliases: ['stories', 'requirement', 'requirements'],
    description: 'Stories / requirements (需求).',
    wrapperKey: 'Story',
    commentEntryType: 'stories',
    multiUserFields: ['owner', 'cc', 'developer'],
    readOnlyFields: ['id', 'workspace_id', 'created', 'modified'],
    capabilities: {
      get: true,
      find: true,
      count: true,
      create: true,
      update: true,
      delete: true,
      removed: true,
      fieldsInfo: true,
      customFields: true,
      transitions: true,
      comments: true,
    },
  },
  {
    name: 'bug',
    aliases: ['bugs', 'defect', 'defects'],
    description: 'Bugs / defects (缺陷).',
    wrapperKey: 'Bug',
    commentEntryType: 'bug',
    multiUserFields: ['current_owner', 'cc', 'participator', 'te', 'de', 'auditer', 'confirmer'],
    readOnlyFields: ['id', 'workspace_id', 'created', 'modified'],
    capabilities: {
      get: true,
      find: true,
      count: true,
      create: true,
      update: true,
      delete: false,
      removed: true,
      fieldsInfo: true,
      customFields: true,
      transitions: true,
      comments: true,
    },
  },
  {
    name: 'task',
    aliases: ['tasks'],
    description: 'Tasks (任务).',
    wrapperKey: 'Task',
    commentEntryType: 'tasks',
    multiUserFields: ['owner', 'cc'],
    readOnlyFields: ['id', 'workspace_id', 'created', 'modified'],
    capabilities: {
      get: true,
      find: true,
      count: true,
      create: true,
      update: true,
      delete: false,
      removed: true,
      fieldsInfo: true,
      customFields: true,
      transitions: false,
      comments: true,
    },
  },
  {
    name: 'iteration',
    aliases: ['iterations', 'sprint', 'sprints'],
    description: 'Iterations / sprints (迭代).',
    wrapperKey: 'Iteration',
    multiUserFields: [],
    readOnlyFields: ['id', 'workspace_id', 'created', 'modified'],
    capabilities: {
      get: true,
      find: true,
      count: true,
      create: true,
      update: true,
      delete: true,
      removed: false,
      fieldsInfo: false,
      customFields: true,
      transitions: false,
      comments: false,
    },
  },
  {
    name: 'comment',
    aliases: ['comments'],
    description: 'Comments attached to story, bug, or task (评论).',
    wrapperKey: 'Comment',
    multiUserFields: [],
    readOnlyFields: ['id', 'workspace_id', 'created', 'modified'],
    capabilities: {
      get: true,
      find: true,
      count: true,
      create: true,
      update: true,
      delete: false,
      removed: false,
      fieldsInfo: false,
      customFields: false,
      transitions: false,
      comments: false,
    },
  },
  {
    name: 'timesheet',
    aliases: ['timesheets'],
    description: 'Timesheet entries (工时花费).',
    wrapperKey: 'Timesheet',
    multiUserFields: [],
    readOnlyFields: ['id', 'workspace_id', 'created', 'modified'],
    capabilities: {
      get: true,
      find: true,
      count: true,
      create: true,
      update: true,
      delete: false,
      removed: false,
      fieldsInfo: false,
      customFields: false,
      transitions: false,
      comments: false,
    },
  },
  {
    name: 'release',
    aliases: ['releases'],
    description: 'Release plans (发布计划).',
    wrapperKey: 'Release',
    multiUserFields: [],
    readOnlyFields: ['id', 'workspace_id', 'created', 'modified'],
    capabilities: {
      get: true,
      find: true,
      count: true,
      create: true,
      update: true,
      delete: false,
      removed: false,
      fieldsInfo: false,
      customFields: false,
      transitions: false,
      comments: false,
    },
  },
] as const

const aliasMap = new Map<string, EntityDefinition>()
for (const def of ENTITIES) {
  aliasMap.set(def.name, def)
  for (const alias of def.aliases) aliasMap.set(alias, def)
}

export function lookupEntity(raw: string): EntityDefinition | undefined {
  return aliasMap.get(raw.trim().toLowerCase())
}

export function requireEntity(raw: string, path = 'entity'): EntityDefinition {
  const def = lookupEntity(raw)
  if (!def) {
    throw CliErrors.invalidInput(
      `Unknown TAPD entity '${raw}'. Run 'tapd entities' to list supported entities.`,
      path,
      {
        hint: `Supported entities: ${ENTITIES.map((e) => e.name).join(', ')}`,
        recovery: { action: 'inspect_schema', command: ['entities', '--json'] },
      },
    )
  }
  return def
}

export function requireEntityCapability(
  raw: string,
  capability: keyof EntityCapabilities,
  path = 'entity',
): EntityDefinition {
  const def = requireEntity(raw, path)
  if (!def.capabilities[capability]) {
    throw CliErrors.invalidInput(
      `Entity '${def.name}' does not support '${capability}' via @tapd/tapd-node-sdk.`,
      path,
      {
        hint: `Run 'tapd entities --json' to inspect capabilities per entity.`,
        recovery: { action: 'inspect_schema', command: ['entities', '--json'] },
      },
    )
  }
  return def
}

export function isMultiUserField(entityName: string, field: string): boolean {
  const def = lookupEntity(entityName)
  return Boolean(def?.multiUserFields.includes(field))
}

export function listEntityNames(): string[] {
  return ENTITIES.map((e) => e.name)
}

/** Splits TAPD's semicolon-delimited multi-user string (e.g. "alice;bob;") cleanly. */
export function parseMultiUserList(raw: unknown): string[] {
  if (raw === null || raw === undefined) return []
  if (Array.isArray(raw)) {
    return Array.from(new Set(raw.map((item) => String(item).trim()).filter(Boolean)))
  }
  if (typeof raw !== 'string') return []
  return Array.from(
    new Set(
      raw
        .split(';')
        .map((part) => part.trim())
        .filter(Boolean),
    ),
  )
}

/** Joins users back into TAPD's semicolon-delimited format. */
export function formatMultiUserList(users: readonly string[]): string {
  return Array.from(new Set(users.map((u) => u.trim()).filter(Boolean))).join(';')
}
