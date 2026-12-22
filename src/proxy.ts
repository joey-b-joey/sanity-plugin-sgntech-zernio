/**
 * The server side of `proxyUrl`: forwards the plugin's calls to Zernio with an
 * API key that never leaves the server.
 *
 * Built on the Fetch API's `Request` and `Response`, so it runs wherever those
 * exist — Astro and Next.js routes, Vercel and Netlify functions, Cloudflare
 * Workers, Node 18+. It imports neither `sanity` nor `@sanity/ui`.
 *
 * ```ts
 * // e.g. src/pages/api/zernio/[...path].ts in Astro
 * import {createZernioProxy} from 'sanity-plugin-sgntech-zernio/proxy'
 *
 * const proxy = createZernioProxy({
 *   apiKey: process.env.ZERNIO_API_KEY,
 *   projectId: 'abc123',
 *   basePath: '/api/zernio',
 *   allowedOrigins: ['https://my-studio.sanity.studio', 'http://localhost:3333'],
 * })
 *
 * export const ALL = ({request}) => proxy(request)
 * ```
 *
 * @packageDocumentation
 */

/**
 * Options for {@link createZernioProxy}.
 *
 * @public
 */
export interface ZernioProxyOptions {
  /** The Zernio API key. Use one limited to the profile the Studio posts to. */
  apiKey: string
  /** Sanity project whose users may use the proxy. */
  projectId: string
  /** Origins of the Studio, e.g. `https://my-studio.sanity.studio` and `http://localhost:3333`. */
  allowedOrigins: string[]
  /** Path the proxy is mounted at, stripped before forwarding. Defaults to `''`. */
  basePath?: string
  /** Sanity project roles that may use the proxy. Defaults to `administrator` and `editor`. */
  allowedRoles?: string[]
  /** Platforms accounts may be connected for. Defaults to `instagram` and `facebook`. */
  platforms?: string[]
  /** How long a verified Sanity login is trusted, in milliseconds. Defaults to 60 seconds. */
  sessionCacheMs?: number
  /** Defaults to `https://api.zernio.com/v2`. */
  zernioBaseUrl?: string
  /** Defaults to `https://{projectId}.api.sanity.io`. */
  sanityApiHost?: string
  /** Swapped out in tests. */
  fetch?: typeof globalThis.fetch
}

/**
 * A Fetch API handler: takes the incoming request, answers with Zernio's response.
 *
 * @public
 */
export type ZernioProxyHandler = (request: Request) => Promise<Response>

/**
 * Exactly the calls the plugin makes. Everything else the key could do —
 * deleting, ads, messages, other platforms — stays closed.
 *
 * @public
 */
export const ZERNIO_PROXY_ROUTES: readonly {method: string; path: RegExp}[] = [
  {method: 'GET', path: /^api-keys$/},
  {method: 'GET', path: /^profiles$/},
  {method: 'POST', path: /^profiles$/},
  {method: 'GET', path: /^accounts$/},
  {method: 'POST', path: /^connections$/},
  {method: 'GET', path: /^posts$/},
  {method: 'POST', path: /^posts$/},
  {method: 'GET', path: /^posts\/[A-Za-z0-9]+$/},
]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function json(status: number, message: string): Response {
  return new Response(JSON.stringify({error: {message}}), {
    status,
    headers: {'Content-Type': 'application/json'},
  })
}

/**
 * Creates the proxy handler.
 *
 * Every request needs `Authorization: Bearer <Sanity token>` of a user with one
 * of `allowedRoles` in the project, an `Origin` out of `allowedOrigins` (or none,
 * for server-to-server calls), and one of {@link ZERNIO_PROXY_ROUTES}.
 *
 * @public
 */
export function createZernioProxy(options: ZernioProxyOptions): ZernioProxyHandler {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis)
  const origins = new Set(options.allowedOrigins)
  const roles = new Set(options.allowedRoles ?? ['administrator', 'editor'])
  const platforms = new Set(options.platforms ?? ['instagram', 'facebook'])
  const basePath = (options.basePath ?? '').replace(/\/+$/, '')
  const zernio = (options.zernioBaseUrl ?? 'https://api.zernio.com/v2').replace(/\/+$/, '')
  const sanity = (options.sanityApiHost ?? `https://${options.projectId}.api.sanity.io`).replace(
    /\/+$/,
    '',
  )
  const cacheMs = options.sessionCacheMs ?? 60_000
  const sessions = new Map<string, {allowed: boolean; until: number}>()

  function cors(origin: string | null): Record<string, string> {
    if (!origin || !origins.has(origin)) return {}
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, Idempotency-Key',
      'Access-Control-Max-Age': '600',
      'Vary': 'Origin',
    }
  }

  async function isAllowedUser(token: string): Promise<boolean> {
    const now = Date.now()
    const cached = sessions.get(token)
    if (cached && cached.until > now) return cached.allowed

    const response = await doFetch(`${sanity}/v2025-02-19/users/me`, {
      headers: {Authorization: `Bearer ${token}`},
    })
    let allowed = false
    if (response.ok) {
      const user: unknown = await response.json()
      const userRoles = isRecord(user) && Array.isArray(user.roles) ? user.roles : []
      allowed = userRoles.some(
        (role) => isRecord(role) && typeof role.name === 'string' && roles.has(role.name),
      )
    } else if (response.status !== 401 && response.status !== 403) {
      throw new Error(`Sanity could not confirm the login (${response.status})`)
    }

    if (sessions.size > 500) sessions.clear()
    sessions.set(token, {allowed, until: now + cacheMs})
    return allowed
  }

  // Connecting takes the platform in the body; only the allowed ones, with nothing else attached.
  function isAllowedBody(path: string, body: string | undefined): boolean {
    if (path !== 'connections') return true
    try {
      const parsed: unknown = JSON.parse(body ?? '')
      return (
        isRecord(parsed) &&
        typeof parsed.platform === 'string' &&
        platforms.has(parsed.platform) &&
        typeof parsed.profileId === 'string' &&
        Object.keys(parsed).every((key) => key === 'platform' || key === 'profileId')
      )
    } catch {
      return false
    }
  }

  async function handle(request: Request): Promise<Response> {
    const origin = request.headers.get('origin')
    if (origin && !origins.has(origin)) return json(403, 'Origin not allowed')
    if (request.method === 'OPTIONS') return new Response(null, {status: 204})
    if (!options.apiKey) return json(503, 'The proxy has no Zernio API key')

    const url = new URL(request.url)
    const path = url.pathname.startsWith(basePath)
      ? url.pathname.slice(basePath.length).replace(/^\/+/, '')
      : ''
    const allowed = ZERNIO_PROXY_ROUTES.some(
      (route) => route.method === request.method && route.path.test(path),
    )
    if (!allowed) return json(404, `${request.method} /${path} is not available through this proxy`)

    const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1]
    if (!token) return json(401, 'Sign in to the Studio')
    try {
      if (!(await isAllowedUser(token))) {
        return json(403, 'Only some roles of this Sanity project can use Zernio')
      }
    } catch (error) {
      return json(
        502,
        error instanceof Error ? error.message : 'Sanity could not confirm the login',
      )
    }

    const body = request.method === 'POST' ? await request.text() : undefined
    if (!isAllowedBody(path, body)) {
      return json(400, `Only ${[...platforms].join(' and ')} accounts can be connected here`)
    }

    const idempotencyKey = request.headers.get('idempotency-key')
    const response = await doFetch(`${zernio}/${path}${url.search}`, {
      method: request.method,
      headers: {
        Authorization: `Bearer ${options.apiKey}`,
        ...(body ? {'Content-Type': 'application/json'} : {}),
        // v2 refuses writes without one and answers a retry with the first result.
        ...(idempotencyKey ? {'Idempotency-Key': idempotencyKey} : {}),
      },
      body,
    })
    return new Response(await response.text(), {
      status: response.status,
      headers: {'Content-Type': response.headers.get('content-type') ?? 'application/json'},
    })
  }

  return async (request) => {
    const response = await handle(request)
    for (const [key, value] of Object.entries(cors(request.headers.get('origin')))) {
      response.headers.set(key, value)
    }
    return response
  }
}
