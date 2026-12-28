import { randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { type ResolvedCredentials, resolveCredentials } from './auth-commands.js'
import { type EntityDefinition, requireEntity } from './entities.js'
import { CliError, CliErrors } from './errors.js'
import { classifyWriteOutcome } from './policy.js'
import type { AuthContext, FieldSchema, Recovery } from './types.js'

const require = createRequire(import.meta.url)

interface TapdResponseEnvelope {
  status?: number
  data?: unknown
  info?: string
  message?: string
}

interface TapdRequestOptions {
  retry?: boolean
}

interface RawTapdSdk {
  axios: {
    defaults: { timeout: number }
    interceptors: {
      request: {
        use: (fn: (config: Record<string, unknown>) => Record<string, unknown>) => number
      }
    }
  }
  getUserParticipantProjects(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getWorkspaceInfo(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getWorkflowStatusMap(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getWorkflowAllTransitions(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getStories(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getStoriesCount(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getRemovedStories(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  addStory(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  updateStory(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  deleteStory(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getStoryFieldsInfo(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getStoryCustomFieldsSettings(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getBugs(params: Record<string, unknown>, opts?: TapdRequestOptions): Promise<TapdResponseEnvelope>
  getBugsCount(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getRemovedBugs(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  addBug(params: Record<string, unknown>, opts?: TapdRequestOptions): Promise<TapdResponseEnvelope>
  updateBug(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getBugFieldsInfo(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getBugCustomFieldsSettings(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getTasks(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getTasksCount(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getRemovedTasks(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  addTask(params: Record<string, unknown>, opts?: TapdRequestOptions): Promise<TapdResponseEnvelope>
  updateTask(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getTaskFieldsInfo(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getTaskCustomFieldsSettings(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getIterations(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getIterationsCount(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  addIteration(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  updateIteration(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  deleteIteration(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getIterationCustomFieldsSettings(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getComments(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getCommentsCount(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  addComment(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  updateComment(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getTimesheets(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getTimesheetsCount(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  addTimesheet(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  updateTimesheet(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getReleases(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getReleasesCount(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  addRelease(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  updateRelease(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  uploadImage(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  uploadAttachment(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  getImage(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  downloadAttachment(
    params: Record<string, unknown>,
    opts?: TapdRequestOptions,
  ): Promise<TapdResponseEnvelope>
  request(args: Record<string, unknown>): Promise<{ data: unknown }>
}

type TapdSdkCtor = new (opts: Record<string, unknown>) => RawTapdSdk

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Unwraps TAPD `{ Story: { ... } }` envelope while keeping already-flat records intact. */
export function unwrapRecord(raw: unknown, wrapperKey: string): Record<string, unknown> | null {
  if (!isRecord(raw)) return null
  const inner = raw[wrapperKey]
  if (isRecord(inner)) return inner
  return raw
}

export function unwrapList(raw: unknown, wrapperKey: string): Record<string, unknown>[] {
  if (!Array.isArray(raw)) {
    const single = unwrapRecord(raw, wrapperKey)
    return single ? [single] : []
  }
  const out: Record<string, unknown>[] = []
  for (const item of raw) {
    const unwrapped = unwrapRecord(item, wrapperKey)
    if (unwrapped) out.push(unwrapped)
  }
  return out
}

function getHttpStatus(error: unknown): number | undefined {
  if (!isRecord(error)) return undefined
  const response = error.response
  if (!isRecord(response)) return undefined
  return typeof response.status === 'number' ? response.status : undefined
}

function getErrorMessage(error: unknown, fallback: string): string {
  if (isRecord(error) && typeof error.message === 'string' && error.message.trim()) {
    return error.message
  }
  return fallback
}

export function assertTapdEnvelope(
  response: unknown,
  options: { isWrite: boolean; entity?: string; id?: string; verifyRecovery?: Recovery },
): unknown {
  if (!isRecord(response)) {
    if (options.isWrite && options.verifyRecovery) {
      const target = options.id ? `${options.entity}/${options.id}` : (options.entity ?? 'record')
      throw CliErrors.writeOutcomeUnknown(target, options.verifyRecovery)
    }
    throw CliErrors.requestFailed('Unexpected non-object response from TAPD.')
  }

  const status = response.status
  if (status === 1) return response.data

  const info =
    (typeof response.info === 'string' && response.info.trim()) ||
    (typeof response.message === 'string' && response.message.trim()) ||
    `TAPD returned business error status=${String(status)}.`

  const outcome = options.isWrite ? ('rejected' as const) : undefined
  if (status === 401 || status === 422) {
    throw CliErrors.authRequired(info, outcome ? { outcome } : undefined)
  }
  if (status === 403) {
    throw CliErrors.forbidden(info, outcome ? { outcome } : undefined)
  }
  if (status === 404) {
    throw CliErrors.notFound(info, options.id ? 'id' : 'entity', outcome ? { outcome } : undefined)
  }
  throw CliErrors.invalidField(info, undefined, outcome ? { outcome } : undefined)
}

export function mapReadError(error: unknown, signal: AbortSignal, entity?: string): CliError {
  if (error instanceof CliError) return error
  if (signal.aborted) {
    return signal.reason instanceof CliError ? signal.reason : CliErrors.cancelled()
  }
  const status = getHttpStatus(error)
  const msg = getErrorMessage(error, 'Failed to complete request to TAPD.')
  if (status === 401 || status === 422) {
    return CliErrors.authRequired(`TAPD rejected credentials or token (${status}): ${msg}`)
  }
  if (status === 403) return CliErrors.forbidden(`TAPD denied permission (403): ${msg}`)
  if (status === 404) {
    return CliErrors.notFound(
      entity ? `Entity '${entity}' or record was not found on TAPD.` : msg,
      entity ? 'entity' : undefined,
    )
  }
  if (status === 400) return CliErrors.invalidField(`TAPD rejected query parameters: ${msg}`)
  return CliErrors.requestFailed(msg, { retryable: true })
}

export function mapWriteError(
  error: unknown,
  signal: AbortSignal,
  options: { entity: string; id?: string; dispatched: boolean; verifyRecovery: Recovery },
): CliError {
  if (error instanceof CliError && error.outcome) return error
  const target = options.id ? `${options.entity}/${options.id}` : options.entity
  const status = getHttpStatus(error)
  const explicitRefusal =
    typeof status === 'number' && status >= 400 && status < 500 && status !== 408
  const outcome = classifyWriteOutcome(options.dispatched, false, explicitRefusal)

  if (outcome === 'not_attempted') {
    if (signal.aborted && signal.reason instanceof CliError) {
      return signal.reason.withOutcome('not_attempted')
    }
    return CliErrors.requestFailed(`Failed before sending write request for ${target}.`, {
      outcome,
    })
  }

  if (outcome === 'rejected') {
    const msg = getErrorMessage(error, 'Write rejected by TAPD.')
    if (status === 401 || status === 422) {
      return CliErrors.authRequired(
        `TAPD rejected credentials (${status}). Write was not replayed.`,
        {
          outcome,
        },
      )
    }
    if (status === 403) {
      return CliErrors.forbidden(`TAPD denied permission to modify ${target}.`, { outcome })
    }
    if (status === 404) {
      return CliErrors.notFound(`Target ${target} was not found on TAPD.`, 'id', { outcome })
    }
    if (status === 429) {
      return CliErrors.requestFailed(`TAPD rate-limited the write for ${target} (429).`, {
        outcome,
        retryable: true,
      })
    }
    return CliErrors.invalidField(`TAPD rejected changes for ${target}: ${msg}`, undefined, {
      outcome,
    })
  }

  if (
    signal.aborted &&
    signal.reason instanceof CliError &&
    signal.reason.code === 'OPERATION_CANCELLED'
  ) {
    return CliErrors.cancelled(
      `Cancelled after sending write request for ${target}; server outcome is unconfirmed.`,
      {
        outcome: 'unknown',
        retryable: false,
        hint: 'Do NOT re-run the write blindly. Verify current record state first.',
        recovery: options.verifyRecovery,
      },
    )
  }

  return CliErrors.writeOutcomeUnknown(target, options.verifyRecovery)
}

function buildFieldSchemaMap(
  def: EntityDefinition,
  fieldsInfo: unknown,
  customSettings: unknown,
  statusMap: unknown,
): Record<string, FieldSchema> {
  const result: Record<string, FieldSchema> = {}
  const multiSet = new Set(def.multiUserFields)
  const roSet = new Set(def.readOnlyFields)
  const statusOptions = isRecord(statusMap)
    ? Object.fromEntries(Object.entries(statusMap).map(([k, v]) => [k, String(v)]))
    : undefined

  if (isRecord(fieldsInfo)) {
    for (const [name, meta] of Object.entries(fieldsInfo)) {
      if (!isRecord(meta)) continue
      const htmlType = typeof meta.html_type === 'string' ? meta.html_type : ''
      const label = typeof meta.label === 'string' ? meta.label : undefined
      let options: Record<string, string> | undefined
      if (isRecord(meta.options)) {
        options = Object.fromEntries(Object.entries(meta.options).map(([k, v]) => [k, String(v)]))
      } else if (name === 'status' && statusOptions) {
        options = statusOptions
      }
      let type: FieldSchema['type'] = 'string'
      if (multiSet.has(name)) type = 'multi_user'
      else if (htmlType === 'textarea' || htmlType === 'editor') type = 'text'
      else if (htmlType === 'date') type = 'date'
      else if (htmlType === 'datetime') type = 'datetime'
      else if (options && Object.keys(options).length > 0) type = 'enum'
      result[name] = {
        name,
        ...(label ? { label } : {}),
        type,
        editable: roSet.has(name) ? false : null,
        required: null,
        ...(options ? { options } : {}),
        custom: name.startsWith('custom_'),
      }
    }
  }

  if (Array.isArray(customSettings)) {
    for (const item of customSettings) {
      const cfg = unwrapRecord(item, 'CustomFieldConfig')
      if (!cfg || typeof cfg.custom_field !== 'string') continue
      const name = cfg.custom_field
      const rawType = typeof cfg.type === 'string' ? cfg.type : 'text'
      const label = typeof cfg.name === 'string' ? cfg.name : undefined
      let options: Record<string, string> | undefined
      if (typeof cfg.options === 'string' && cfg.options.trim()) {
        options = Object.fromEntries(
          cfg.options
            .split('|')
            .map((v) => v.trim())
            .filter(Boolean)
            .map((v) => [v, v]),
        )
      }
      let type: FieldSchema['type'] = 'string'
      if (rawType === 'integer') type = 'integer'
      else if (rawType === 'float') type = 'float'
      else if (rawType === 'date') type = 'date'
      else if (rawType === 'datetime') type = 'datetime'
      else if (rawType === 'select' || rawType === 'radio' || rawType === 'checkbox') type = 'enum'
      result[name] = {
        name,
        ...(label ? { label } : {}),
        type,
        editable: true,
        required: null,
        ...(options ? { options } : {}),
        custom: true,
      }
    }
  }

  return result
}

function authHeaderFor(creds: ResolvedCredentials): string {
  if (creds.method === 'oauth') return `Bearer ${creds.accessToken}`
  return `Basic ${Buffer.from(`${creds.client}:${creds.secret}`, 'utf8').toString('base64')}`
}

export class TapdAdapter {
  private readonly sdk: RawTapdSdk
  private readonly creds: ResolvedCredentials
  private readonly context: AuthContext
  private dispatchCounter = 0

  constructor(creds: ResolvedCredentials, context: AuthContext) {
    const SDK = require('@tapd/tapd-node-sdk') as TapdSdkCtor
    const sdkOpts: Record<string, unknown> = { address: creds.baseUrl }
    if (creds.method === 'oauth') {
      sdkOpts.authType = 'oauth'
      sdkOpts.accessToken = creds.accessToken
    } else {
      sdkOpts.authType = 'basic'
      sdkOpts.client = creds.client
      sdkOpts.secret = creds.secret
    }
    this.sdk = new SDK(sdkOpts)
    this.sdk.axios.defaults.timeout = context.timeoutMs
    // Track actual HTTP dispatch cleanly for write-outcome classification.
    this.sdk.axios.interceptors.request.use((config) => {
      this.dispatchCounter++
      return { ...config, timeout: this.context.timeoutMs }
    })
    this.creds = creds
    this.context = context
  }

  get baseUrl(): string {
    return this.creds.baseUrl
  }

  get defaultWorkspaceId(): string | undefined {
    return this.creds.defaultWorkspaceId
  }

  private async raceSignal<T>(promise: Promise<T>): Promise<T> {
    if (this.context.signal.aborted) {
      throw this.context.signal.reason instanceof CliError
        ? this.context.signal.reason
        : CliErrors.cancelled()
    }
    return await new Promise<T>((resolve, reject) => {
      const onAbort = () => {
        reject(
          this.context.signal.reason instanceof CliError
            ? this.context.signal.reason
            : CliErrors.cancelled(),
        )
      }
      this.context.signal.addEventListener('abort', onAbort, { once: true })
      promise.then(
        (val) => {
          this.context.signal.removeEventListener('abort', onAbort)
          resolve(val)
        },
        (err) => {
          this.context.signal.removeEventListener('abort', onAbort)
          reject(err)
        },
      )
    })
  }

  private async callRead<T>(
    invoke: () => Promise<TapdResponseEnvelope>,
    entity?: string,
  ): Promise<T> {
    try {
      const raw = await this.raceSignal(invoke())
      return assertTapdEnvelope(raw, { isWrite: false, entity }) as T
    } catch (error) {
      throw mapReadError(error, this.context.signal, entity)
    }
  }

  private async callWrite<T>(
    invoke: () => Promise<TapdResponseEnvelope>,
    options: { entity: string; id?: string; verifyRecovery: Recovery },
  ): Promise<T> {
    const before = this.dispatchCounter
    try {
      const raw = await this.raceSignal(invoke())
      return assertTapdEnvelope(raw, { isWrite: true, ...options }) as T
    } catch (error) {
      throw mapWriteError(error, this.context.signal, {
        ...options,
        dispatched: this.dispatchCounter > before,
      })
    }
  }

  async listWorkspaces(): Promise<Record<string, unknown>[]> {
    const data = await this.callRead<unknown>(() => this.sdk.getUserParticipantProjects({}))
    return unwrapList(data, 'Workspace')
  }

  async getFieldsSchema(
    entityName: string,
    workspaceId: string,
  ): Promise<Record<string, FieldSchema>> {
    const def = requireEntity(entityName)
    let fieldsInfo: unknown = {}
    let customSettings: unknown = []
    let statusMap: unknown

    if (def.name === 'story') {
      fieldsInfo = await this.callRead(
        () => this.sdk.getStoryFieldsInfo({ workspace_id: workspaceId }),
        def.name,
      )
      customSettings = await this.callRead(
        () => this.sdk.getStoryCustomFieldsSettings({ workspace_id: workspaceId }),
        def.name,
      )
      statusMap = await this.callRead(
        () => this.sdk.getWorkflowStatusMap({ workspace_id: workspaceId, system: 'story' }),
        def.name,
      )
    } else if (def.name === 'bug') {
      fieldsInfo = await this.callRead(
        () => this.sdk.getBugFieldsInfo({ workspace_id: workspaceId }),
        def.name,
      )
      customSettings = await this.callRead(
        () => this.sdk.getBugCustomFieldsSettings({ workspace_id: workspaceId }),
        def.name,
      )
      statusMap = await this.callRead(
        () => this.sdk.getWorkflowStatusMap({ workspace_id: workspaceId, system: 'bug' }),
        def.name,
      )
    } else if (def.name === 'task') {
      fieldsInfo = await this.callRead(
        () => this.sdk.getTaskFieldsInfo({ workspace_id: workspaceId }),
        def.name,
      )
      customSettings = await this.callRead(
        () => this.sdk.getTaskCustomFieldsSettings({ workspace_id: workspaceId }),
        def.name,
      )
    } else if (def.name === 'iteration') {
      customSettings = await this.callRead(
        () => this.sdk.getIterationCustomFieldsSettings({ workspace_id: workspaceId }),
        def.name,
      )
    }

    return buildFieldSchemaMap(def, fieldsInfo, customSettings, statusMap)
  }

  async getWorkflowTransitions(entityName: string, workspaceId: string): Promise<unknown> {
    const def = requireEntity(entityName)
    if (def.name !== 'story' && def.name !== 'bug') {
      throw CliErrors.invalidInput(`Workflow transitions are only available for story and bug.`)
    }
    return await this.callRead(
      () => this.sdk.getWorkflowAllTransitions({ workspace_id: workspaceId, system: def.name }),
      def.name,
    )
  }

  async findRecords(req: {
    entity: string
    workspace_id: string
    filters: Record<string, string>
    fields?: string[]
    order?: string
    removed: boolean
    limit: number
    page: number
  }): Promise<Record<string, unknown>[]> {
    const def = requireEntity(req.entity)
    const params: Record<string, unknown> = {
      workspace_id: req.workspace_id,
      ...req.filters,
      limit: req.limit,
      page: req.page,
      ...(req.fields?.length ? { fields: req.fields.join(',') } : {}),
      ...(req.order ? { order: req.order } : {}),
    }

    let raw: unknown
    if (req.removed) {
      if (def.name === 'story')
        raw = await this.callRead(() => this.sdk.getRemovedStories(params), def.name)
      else if (def.name === 'bug')
        raw = await this.callRead(() => this.sdk.getRemovedBugs(params), def.name)
      else if (def.name === 'task')
        raw = await this.callRead(() => this.sdk.getRemovedTasks(params), def.name)
      else throw CliErrors.invalidInput(`Entity '${def.name}' does not support --removed.`)
    } else {
      switch (def.name) {
        case 'story':
          raw = await this.callRead(() => this.sdk.getStories(params), def.name)
          break
        case 'bug':
          raw = await this.callRead(() => this.sdk.getBugs(params), def.name)
          break
        case 'task':
          raw = await this.callRead(() => this.sdk.getTasks(params), def.name)
          break
        case 'iteration':
          raw = await this.callRead(() => this.sdk.getIterations(params), def.name)
          break
        case 'comment':
          raw = await this.callRead(() => this.sdk.getComments(params), def.name)
          break
        case 'timesheet':
          raw = await this.callRead(() => this.sdk.getTimesheets(params), def.name)
          break
        case 'release':
          raw = await this.callRead(() => this.sdk.getReleases(params), def.name)
          break
        default:
          throw CliErrors.invalidInput(`Unsupported entity '${def.name}'.`)
      }
    }
    return unwrapList(raw, def.wrapperKey)
  }

  async getRecord(
    entityName: string,
    id: string,
    workspaceId: string,
    fields?: string[],
  ): Promise<Record<string, unknown>> {
    const rows = await this.findRecords({
      entity: entityName,
      workspace_id: workspaceId,
      filters: { id },
      fields,
      removed: false,
      limit: 1,
      page: 1,
    })
    if (rows.length === 0) {
      throw CliErrors.notFound(
        `Record ${entityName}/${id} was not found in workspace ${workspaceId}.`,
        'id',
      )
    }
    return rows[0]
  }

  async countRecords(req: {
    entity: string
    workspace_id: string
    filters: Record<string, string>
  }): Promise<number> {
    const def = requireEntity(req.entity)
    const params: Record<string, unknown> = {
      workspace_id: req.workspace_id,
      ...req.filters,
    }
    let raw: unknown
    switch (def.name) {
      case 'story':
        raw = await this.callRead(() => this.sdk.getStoriesCount(params), def.name)
        break
      case 'bug':
        raw = await this.callRead(() => this.sdk.getBugsCount(params), def.name)
        break
      case 'task':
        raw = await this.callRead(() => this.sdk.getTasksCount(params), def.name)
        break
      case 'iteration':
        raw = await this.callRead(() => this.sdk.getIterationsCount(params), def.name)
        break
      case 'comment':
        raw = await this.callRead(() => this.sdk.getCommentsCount(params), def.name)
        break
      case 'timesheet':
        raw = await this.callRead(() => this.sdk.getTimesheetsCount(params), def.name)
        break
      case 'release':
        raw = await this.callRead(() => this.sdk.getReleasesCount(params), def.name)
        break
      default:
        throw CliErrors.invalidInput(`Unsupported entity '${def.name}'.`)
    }
    if (isRecord(raw) && raw.count !== undefined) {
      const n = Number(raw.count)
      if (Number.isFinite(n) && n >= 0) return n
    }
    throw CliErrors.requestFailed(`Unexpected count response from TAPD for '${def.name}'.`)
  }

  async createRecord(
    entityName: string,
    workspaceId: string,
    data: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const def = requireEntity(entityName)
    const params = { workspace_id: workspaceId, ...data }
    const verifyRecovery: Recovery = {
      action: 'verify_result',
      command: [
        'find',
        def.name,
        '-w',
        workspaceId,
        '--limit',
        '5',
        '--sort',
        'created:desc',
        '--json',
      ],
    }
    const opts: TapdRequestOptions = { retry: false }
    let raw: unknown
    switch (def.name) {
      case 'story':
        raw = await this.callWrite(() => this.sdk.addStory(params, opts), {
          entity: def.name,
          verifyRecovery,
        })
        break
      case 'bug':
        raw = await this.callWrite(() => this.sdk.addBug(params, opts), {
          entity: def.name,
          verifyRecovery,
        })
        break
      case 'task':
        raw = await this.callWrite(() => this.sdk.addTask(params, opts), {
          entity: def.name,
          verifyRecovery,
        })
        break
      case 'iteration':
        raw = await this.callWrite(() => this.sdk.addIteration(params, opts), {
          entity: def.name,
          verifyRecovery,
        })
        break
      case 'comment':
        raw = await this.callWrite(() => this.sdk.addComment(params, opts), {
          entity: def.name,
          verifyRecovery,
        })
        break
      case 'timesheet':
        raw = await this.callWrite(() => this.sdk.addTimesheet(params, opts), {
          entity: def.name,
          verifyRecovery,
        })
        break
      case 'release':
        raw = await this.callWrite(() => this.sdk.addRelease(params, opts), {
          entity: def.name,
          verifyRecovery,
        })
        break
      default:
        throw CliErrors.invalidInput(`Unsupported entity '${def.name}'.`)
    }
    return unwrapRecord(raw, def.wrapperKey) ?? {}
  }

  async updateRecord(
    entityName: string,
    id: string,
    workspaceId: string,
    data: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const def = requireEntity(entityName)
    const params = { workspace_id: workspaceId, id, ...data }
    const fields = Object.keys(data)
    const verifyRecovery: Recovery = {
      action: 'verify_result',
      command: [
        'get',
        `${def.name}/${id}`,
        '-w',
        workspaceId,
        ...(fields.length ? ['--fields', fields.join(',')] : []),
        '--json',
      ],
    }
    const opts: TapdRequestOptions = { retry: false }
    let raw: unknown
    switch (def.name) {
      case 'story':
        raw = await this.callWrite(() => this.sdk.updateStory(params, opts), {
          entity: def.name,
          id,
          verifyRecovery,
        })
        break
      case 'bug':
        raw = await this.callWrite(() => this.sdk.updateBug(params, opts), {
          entity: def.name,
          id,
          verifyRecovery,
        })
        break
      case 'task':
        raw = await this.callWrite(() => this.sdk.updateTask(params, opts), {
          entity: def.name,
          id,
          verifyRecovery,
        })
        break
      case 'iteration':
        raw = await this.callWrite(() => this.sdk.updateIteration(params, opts), {
          entity: def.name,
          id,
          verifyRecovery,
        })
        break
      case 'comment':
        raw = await this.callWrite(() => this.sdk.updateComment(params, opts), {
          entity: def.name,
          id,
          verifyRecovery,
        })
        break
      case 'timesheet':
        raw = await this.callWrite(() => this.sdk.updateTimesheet(params, opts), {
          entity: def.name,
          id,
          verifyRecovery,
        })
        break
      case 'release':
        raw = await this.callWrite(() => this.sdk.updateRelease(params, opts), {
          entity: def.name,
          id,
          verifyRecovery,
        })
        break
      default:
        throw CliErrors.invalidInput(`Unsupported entity '${def.name}'.`)
    }
    return unwrapRecord(raw, def.wrapperKey) ?? {}
  }

  async deleteRecord(
    entityName: string,
    id: string,
    workspaceId: string,
  ): Promise<Record<string, unknown>> {
    const def = requireEntity(entityName)
    const params = { workspace_id: workspaceId, id }
    const verifyRecovery: Recovery = {
      action: 'verify_result',
      command: ['get', `${def.name}/${id}`, '-w', workspaceId, '--json'],
    }
    const opts: TapdRequestOptions = { retry: false }
    let raw: unknown
    if (def.name === 'story') {
      raw = await this.callWrite(() => this.sdk.deleteStory(params, opts), {
        entity: def.name,
        id,
        verifyRecovery,
      })
    } else if (def.name === 'iteration') {
      raw = await this.callWrite(() => this.sdk.deleteIteration(params, opts), {
        entity: def.name,
        id,
        verifyRecovery,
      })
    } else {
      throw CliErrors.invalidInput(`Entity '${def.name}' does not support delete.`)
    }
    return unwrapRecord(raw, def.wrapperKey) ?? { id, deleted: true }
  }

  async listComments(
    entityName: string,
    id: string,
    workspaceId: string,
    limit: number,
    page: number,
  ): Promise<Record<string, unknown>[]> {
    const def = requireEntity(entityName)
    if (!def.commentEntryType) {
      throw CliErrors.invalidInput(`Entity '${def.name}' does not support comments.`)
    }
    return await this.findRecords({
      entity: 'comment',
      workspace_id: workspaceId,
      filters: { entry_type: def.commentEntryType, entry_id: id },
      removed: false,
      limit,
      page,
    })
  }

  async createComment(
    entityName: string,
    id: string,
    workspaceId: string,
    body: string,
    title?: string,
  ): Promise<Record<string, unknown>> {
    const def = requireEntity(entityName)
    if (!def.commentEntryType) {
      throw CliErrors.invalidInput(`Entity '${def.name}' does not support comments.`)
    }
    return await this.createRecord('comment', workspaceId, {
      entry_type: def.commentEntryType,
      entry_id: id,
      description: body,
      ...(title !== undefined ? { title } : {}),
    })
  }

  async uploadFile(
    kind: 'image' | 'attachment',
    workspaceId: string,
    filePath: string,
    options: { entity?: string; entryId?: string } = {},
  ): Promise<unknown> {
    const fileStats = await stat(filePath).catch(() => {
      throw CliErrors.invalidInput(`File not found or unreadable: '${filePath}'.`, 'file')
    })
    if (!fileStats.isFile()) {
      throw CliErrors.invalidInput(`Expected a regular file path: '${filePath}'.`, 'file')
    }
    const maxUploadBytes = 50 * 1024 * 1024
    if (fileStats.size > maxUploadBytes) {
      throw CliErrors.invalidInput('File exceeds 50 MiB CLI upload limit.', 'file')
    }

    const stream = createReadStream(filePath)
    const verifyRecovery: Recovery = {
      action: 'verify_result',
      command:
        options.entity && options.entryId
          ? ['get', `${options.entity}/${options.entryId}`, '-w', workspaceId, '--json']
          : ['workspaces', '--json'],
    }
    const opts: TapdRequestOptions = { retry: false }
    try {
      if (kind === 'image') {
        return await this.callWrite(
          () => this.sdk.uploadImage({ workspace_id: workspaceId, image: stream }, opts),
          { entity: 'image', verifyRecovery },
        )
      }
      const params: Record<string, unknown> = {
        workspace_id: workspaceId,
        file: stream,
        ...(options.entity ? { entity_type: options.entity } : {}),
        ...(options.entryId ? { entry_id: options.entryId } : {}),
      }
      return await this.callWrite(() => this.sdk.uploadAttachment(params, opts), {
        entity: 'attachment',
        verifyRecovery,
      })
    } finally {
      stream.destroy()
    }
  }

  async downloadAttachment(
    workspaceId: string,
    id: string,
    outputPath: string,
  ): Promise<{ path: string; bytes: number }> {
    const url = `${this.creds.baseUrl}/attachments/down?workspace_id=${encodeURIComponent(workspaceId)}&id=${encodeURIComponent(id)}`
    const response = await this.raceSignal(
      fetch(url, {
        headers: { Authorization: authHeaderFor(this.creds) },
        signal: this.context.signal,
      }),
    )
    if (!response.ok) {
      if (response.status === 401) throw CliErrors.authRequired('TAPD rejected credentials (401).')
      if (response.status === 403) throw CliErrors.forbidden('TAPD denied attachment download.')
      if (response.status === 404) throw CliErrors.notFound(`Attachment '${id}' not found.`, 'id')
      throw CliErrors.requestFailed(`Download failed with HTTP ${response.status}.`)
    }
    if (!response.body) {
      throw CliErrors.requestFailed('TAPD returned an empty attachment response.')
    }
    await mkdir(dirname(outputPath), { recursive: true })
    const tmpPath = `${outputPath}.${randomUUID()}.tmp`
    try {
      const dest = createWriteStream(tmpPath, { flags: 'wx' })
      await pipeline(response.body as unknown as NodeJS.ReadableStream, dest, {
        signal: this.context.signal,
      })
      const info = await stat(tmpPath)
      await rename(tmpPath, outputPath)
      return { path: outputPath, bytes: info.size }
    } catch (error) {
      await rm(tmpPath, { force: true }).catch(() => {})
      throw mapReadError(error, this.context.signal, 'attachment')
    }
  }
}

export async function createTapdAdapter(context: AuthContext): Promise<TapdAdapter> {
  const creds = await resolveCredentials(context)
  return new TapdAdapter(creds, context)
}
