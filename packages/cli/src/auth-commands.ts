import { randomUUID } from 'node:crypto'
import {
  createAuthStore,
  DEFAULT_TAPD_BASE_URL,
  type Profile,
  profileName,
  type Session,
} from './auth-store.js'
import { CliErrors } from './errors.js'
import { parseWorkspaceId } from './input.js'
import type { AuthContext } from './types.js'

const weekMs = 7 * 24 * 60 * 60 * 1000
const envNames = ['TAPD_BASE_URL', 'TAPD_CLIENT', 'TAPD_SECRET', 'TAPD_ACCESS_TOKEN'] as const

export type ResolvedCredentials =
  | {
      source: 'environment' | 'profile'
      name?: string
      baseUrl: string
      method: 'basic'
      client: string
      secret: string
      defaultWorkspaceId?: string
      expiresAt?: number
    }
  | {
      source: 'environment' | 'profile'
      name?: string
      baseUrl: string
      method: 'oauth'
      accessToken: string
      defaultWorkspaceId?: string
      expiresAt?: number
    }

function invalid(message: string, path?: string): never {
  throw CliErrors.configInvalid(message, path)
}

export function validateBaseUrl(value: string, path = 'baseUrl'): string {
  try {
    const parsed = new URL(value.trim())
    const isLoopback =
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '[::1]'
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new Error('unexpected url parts')
    }
    if (parsed.pathname !== '/' && parsed.pathname !== '') {
      throw new Error('unexpected path')
    }
    if (parsed.protocol !== 'https:' && !(isLoopback && parsed.protocol === 'http:')) {
      throw new Error('https required')
    }
    return parsed.origin
  } catch {
    return invalid(
      'Expected an HTTPS base URL root without credentials, path, query, or fragment (HTTP allowed only for localhost/127.0.0.1).',
      path,
    )
  }
}

export function readEnvironmentCredentials(
  env: NodeJS.ProcessEnv = process.env,
): ResolvedCredentials | undefined {
  if (!envNames.some((name) => env[name] !== undefined)) return undefined
  const present = (name: (typeof envNames)[number]) => env[name] !== undefined
  const required = (name: (typeof envNames)[number]) => {
    const value = env[name]
    if (!value?.trim()) return invalid(`Set ${name}.`, name)
    return value.trim()
  }

  const baseUrl = present('TAPD_BASE_URL')
    ? validateBaseUrl(required('TAPD_BASE_URL'), 'TAPD_BASE_URL')
    : DEFAULT_TAPD_BASE_URL
  const hasBasic = present('TAPD_CLIENT') || present('TAPD_SECRET')
  const hasOauth = present('TAPD_ACCESS_TOKEN')

  if (Number(hasBasic) + Number(hasOauth) !== 1) {
    return invalid(
      'Provide exactly one credential group in the environment: TAPD_CLIENT + TAPD_SECRET (Basic) OR TAPD_ACCESS_TOKEN (OAuth).',
    )
  }

  const defaultWorkspaceId = env.TAPD_WORKSPACE_ID?.trim()
    ? parseWorkspaceId(env.TAPD_WORKSPACE_ID, 'TAPD_WORKSPACE_ID')
    : undefined

  if (hasBasic) {
    return {
      source: 'environment',
      baseUrl,
      method: 'basic',
      client: required('TAPD_CLIENT'),
      secret: required('TAPD_SECRET'),
      defaultWorkspaceId,
    }
  }
  return {
    source: 'environment',
    baseUrl,
    method: 'oauth',
    accessToken: required('TAPD_ACCESS_TOKEN'),
    defaultWorkspaceId,
  }
}

export async function resolveCredentials(context: AuthContext): Promise<ResolvedCredentials> {
  const fromEnv = readEnvironmentCredentials(process.env)
  if (fromEnv) return fromEnv

  const store = createAuthStore(context.signal)
  const config = await store.read()
  const item = config.profiles.find((entry) => entry.name === config.current)
  if (!item) {
    throw CliErrors.authRequired(
      'Not authenticated. Run tapd auth login or set TAPD_CLIENT + TAPD_SECRET (or TAPD_ACCESS_TOKEN).',
    )
  }
  if (item.expiresAt <= Date.now()) {
    throw CliErrors.authRequired('The local session has expired. Run tapd auth login.')
  }
  const session = await store.load(item)
  if (session.method === 'basic') {
    if (!session.client || !session.secret) {
      throw CliErrors.authRequired('Stored Basic credentials are incomplete. Run tapd auth login.')
    }
    return {
      source: 'profile',
      name: session.name,
      baseUrl: session.baseUrl,
      method: 'basic',
      client: session.client,
      secret: session.secret,
      defaultWorkspaceId: session.defaultWorkspaceId,
      expiresAt: session.expiresAt,
    }
  }
  if (!session.accessToken) {
    throw CliErrors.authRequired('Stored OAuth token is missing. Run tapd auth login.')
  }
  return {
    source: 'profile',
    name: session.name,
    baseUrl: session.baseUrl,
    method: 'oauth',
    accessToken: session.accessToken,
    defaultWorkspaceId: session.defaultWorkspaceId,
    expiresAt: session.expiresAt,
  }
}

const summarize = ({ id: _id, ...item }: Profile) => item

export async function login(_: unknown, context: AuthContext) {
  if (!context.prompt) {
    throw CliErrors.interactionRequired(
      'Run tapd auth login in an interactive terminal, or supply credentials via environment variables.',
    )
  }
  if (process.platform !== 'win32') {
    throw CliErrors.storageUnavailable(
      'Local profile storage is currently supported on Windows (DPAPI). Use environment variables on this platform.',
    )
  }
  const ask = context.prompt
  const store = createAuthStore(context.signal)
  const name = profileName.safeParse((await ask('Profile name [default]: ')).trim() || 'default')
  if (!name.success) {
    throw CliErrors.invalidInput(
      'Use 1–64 letters, digits, hyphens or underscores for the profile name.',
      'name',
    )
  }
  const previous = (await store.read()).profiles.find((item) => item.name === name.data)
  if (previous) {
    const answer = (await ask(`Replace profile ${name.data}? [y/N]: `)).trim().toLowerCase()
    if (answer !== 'y' && answer !== 'yes') {
      throw CliErrors.invalidInput('The existing profile was not changed.', 'name')
    }
  }

  const rawBaseUrl = (await ask(`TAPD base URL [${DEFAULT_TAPD_BASE_URL}]: `)).trim()
  const baseUrl = validateBaseUrl(rawBaseUrl || DEFAULT_TAPD_BASE_URL, 'baseUrl')
  const rawWs = (await ask('Default workspace ID (Enter to skip): ')).trim()
  const defaultWorkspaceId = rawWs ? parseWorkspaceId(rawWs, 'defaultWorkspaceId') : undefined

  const choice = (await ask('Method: [1] Basic (client/secret), [2] OAuth access token: ')).trim()

  const required = async (label: string, secret = false) => {
    const value = await ask(`${label}: `, secret)
    if (!value.trim()) invalid(`${label} is required.`)
    return value.trim()
  }

  let session: Session
  const baseProfile: Profile = {
    name: name.data,
    baseUrl,
    method: choice === '2' ? 'oauth' : 'basic',
    id: randomUUID(),
    ...(defaultWorkspaceId ? { defaultWorkspaceId } : {}),
    expiresAt: Date.now() + weekMs,
  }

  if (choice === '1') {
    session = {
      ...baseProfile,
      method: 'basic',
      client: await required('Client ID'),
      secret: await required('Client Secret', true),
    }
  } else if (choice === '2') {
    session = {
      ...baseProfile,
      method: 'oauth',
      accessToken: await required('OAuth access token', true),
    }
  } else {
    throw CliErrors.invalidInput('Choose method 1 or 2.', 'method')
  }

  return await store.locked(async () => {
    const config = await store.read()
    if (config.profiles.find((entry) => entry.name === baseProfile.name)?.id !== previous?.id) {
      throw CliErrors.invalidInput(
        'This profile changed in another terminal. Run login again.',
        'name',
      )
    }
    await store.save(session)
    try {
      await store.write({
        version: 1,
        current: baseProfile.name,
        profiles: [
          ...config.profiles.filter((entry) => entry.name !== baseProfile.name),
          baseProfile,
        ],
      })
    } catch (error) {
      await store.remove(baseProfile.id).catch(() => {})
      throw error
    }
    if (previous) await store.remove(previous.id).catch(() => {})
    return {
      data: summarize(baseProfile),
      text: `Saved ${baseProfile.method} profile '${baseProfile.name}' for ${baseProfile.baseUrl}. Local session expires ${new Date(baseProfile.expiresAt).toISOString()}.`,
    }
  })
}

export async function list(_: unknown, context: AuthContext) {
  const { current, profiles } = await createAuthStore(context.signal).read()
  return {
    data: { current, profiles: profiles.map(summarize) },
    text:
      profiles
        .map(
          (item) =>
            `${item.name}${item.name === current ? ' (current)' : ''}${item.expiresAt <= Date.now() ? ' (expired)' : ''} [${item.method}] ${item.baseUrl}`,
        )
        .join('\n') || 'No local profiles. Run tapd auth login.',
  }
}

export async function use({ name }: { name: string }, context: AuthContext) {
  const store = createAuthStore(context.signal)
  return await store.locked(async () => {
    const config = await store.read()
    const item = config.profiles.find((entry) => entry.name === name)
    if (!item) {
      throw CliErrors.invalidInput('Unknown authentication profile. Run tapd auth list.', 'name')
    }
    await store.write({ ...config, current: name })
    return { data: summarize(item), text: `Selected profile '${name}'. No connection was made.` }
  })
}

export async function logout(_: unknown, context: AuthContext) {
  const store = createAuthStore(context.signal)
  return await store.locked(async () => {
    const config = await store.read()
    const item = config.profiles.find((entry) => entry.name === config.current)
    if (!item) return { data: { removed: null }, text: 'No current local profile.' }
    await store.remove(item.id)
    await store.write({
      ...config,
      current: null,
      profiles: config.profiles.filter((entry) => entry.id !== item.id),
    })
    return { data: { removed: item.name }, text: `Removed local profile '${item.name}'.` }
  })
}

export async function status(_: unknown, context: AuthContext) {
  const creds = await resolveCredentials(context)
  return {
    data: {
      source: creds.source,
      baseUrl: creds.baseUrl,
      method: creds.method,
      ...(creds.name ? { name: creds.name } : {}),
      ...(creds.defaultWorkspaceId ? { defaultWorkspaceId: creds.defaultWorkspaceId } : {}),
      ...(creds.expiresAt ? { expiresAt: creds.expiresAt } : {}),
      verified: false,
    },
    text: `Active ${creds.source} credentials (${creds.method}) for ${creds.baseUrl}. No remote verification request was made.`,
  }
}
