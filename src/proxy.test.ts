import {describe, expect, it} from 'vitest'

import {createZernioProxy, type ZernioProxyOptions} from './proxy'

const STUDIO = 'https://studio.example'

interface Seen {
  url: string
  headers: Headers
  body?: string
}

/** A proxy whose network answers Sanity's `users/me` with `roles` and Zernio with a fixed body. */
function setup(
  roles: string[] | 'invalid' = ['editor'],
  overrides: Partial<ZernioProxyOptions> = {},
) {
  const seen: Seen[] = []
  const proxy = createZernioProxy({
    apiKey: 'sk_server',
    projectId: 'proj',
    basePath: '/api/zernio',
    allowedOrigins: [STUDIO],
    ...overrides,
    fetch: async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      seen.push({
        url,
        headers: new Headers(init?.headers),
        body: typeof init?.body === 'string' ? init.body : undefined,
      })
      if (url.includes('/users/me')) {
        return roles === 'invalid'
          ? new Response('{}', {status: 401})
          : new Response(JSON.stringify({id: 'u1', roles: roles.map((name) => ({name}))}))
      }
      return new Response(JSON.stringify({data: [], pagination: {hasMore: false}}), {
        status: 200,
        headers: {'content-type': 'application/json'},
      })
    },
  })
  return {proxy, seen}
}

function call(
  path: string,
  init: {
    method?: string
    body?: string
    token?: string | null
    origin?: string | null
    headers?: Record<string, string>
  } = {},
) {
  const headers = new Headers(init.headers)
  if (init.token !== null) headers.set('Authorization', `Bearer ${init.token ?? 'user-token'}`)
  if (init.origin !== null) headers.set('Origin', init.origin ?? STUDIO)
  return new Request(`https://site.example/api/zernio/${path}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.body,
  })
}

describe('createZernioProxy', () => {
  it('forwards an allowed call with the server key and the query', async () => {
    const {proxy, seen} = setup()
    const response = await proxy(call('posts?limit=5'))
    expect(response.status).toBe(200)
    const forwarded = seen.find((entry) => entry.url.startsWith('https://api.zernio.com'))
    expect(forwarded?.url).toBe('https://api.zernio.com/v2/posts?limit=5')
    expect(forwarded?.headers.get('Authorization')).toBe('Bearer sk_server')
  })

  it('answers the Studio with CORS headers, preflight included', async () => {
    const {proxy, seen} = setup()
    const preflight = await proxy(call('posts', {method: 'OPTIONS', token: null}))
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe(STUDIO)
    expect(preflight.headers.get('Access-Control-Allow-Headers')).toContain('Idempotency-Key')
    expect(seen).toEqual([])

    const response = await proxy(call('posts'))
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(STUDIO)
  })

  it('refuses other origins before anything else', async () => {
    const {proxy, seen} = setup()
    const response = await proxy(call('posts', {origin: 'https://evil.example'}))
    expect(response.status).toBe(403)
    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull()
    expect(seen).toEqual([])
  })

  it('needs a Sanity login', async () => {
    const {proxy} = setup()
    expect((await proxy(call('posts', {token: null}))).status).toBe(401)
  })

  it('refuses a token Sanity does not know', async () => {
    const {proxy, seen} = setup('invalid')
    expect((await proxy(call('posts'))).status).toBe(403)
    expect(seen.some((entry) => entry.url.startsWith('https://api.zernio.com'))).toBe(false)
  })

  it('refuses roles that may not post', async () => {
    const {proxy} = setup(['viewer'])
    expect((await proxy(call('posts'))).status).toBe(403)
  })

  it('takes other roles when configured', async () => {
    const {proxy} = setup(['social-media'], {allowedRoles: ['social-media']})
    expect((await proxy(call('posts'))).status).toBe(200)
  })

  it('keeps everything but the plugin calls closed', async () => {
    const {proxy, seen} = setup()
    const closed = [
      ['DELETE', 'posts/abc'],
      ['GET', 'ads/campaigns'],
      ['POST', 'webhooks'],
      ['POST', 'connections/abc/complete'],
      ['GET', 'connect/facebook'],
    ] as const
    const responses = await Promise.all(closed.map(([method, path]) => proxy(call(path, {method}))))
    expect(responses.map((response) => response.status)).toEqual(closed.map(() => 404))
    expect(seen).toEqual([])
  })

  it('connects only the allowed platforms, with nothing else in the body', async () => {
    const {proxy} = setup()
    const connect = (body: unknown) =>
      proxy(call('connections', {method: 'POST', body: JSON.stringify(body)}))
    expect((await connect({platform: 'facebook', profileId: 'p1'})).status).toBe(200)
    expect((await connect({platform: 'whatsapp', profileId: 'p1'})).status).toBe(400)
    expect(
      (await connect({platform: 'facebook', profileId: 'p1', redirectUrl: 'https://x'})).status,
    ).toBe(400)
  })

  it('passes the idempotency key of a write through', async () => {
    const {proxy, seen} = setup()
    await proxy(
      call('posts', {method: 'POST', body: '{"content":"x"}', headers: {'Idempotency-Key': 'k-1'}}),
    )
    const forwarded = seen.find((entry) => entry.url === 'https://api.zernio.com/v2/posts')
    expect(forwarded?.headers.get('Idempotency-Key')).toBe('k-1')
    expect(forwarded?.body).toBe('{"content":"x"}')
  })

  it('asks Sanity once per token while the login is cached', async () => {
    const {proxy, seen} = setup()
    await proxy(call('posts'))
    await proxy(call('accounts'))
    expect(seen.filter((entry) => entry.url.includes('/users/me'))).toHaveLength(1)
  })

  it('works without an Origin header, for calls from a server', async () => {
    const {proxy} = setup()
    expect((await proxy(call('posts', {origin: null}))).status).toBe(200)
  })

  it('answers 503 without a key', async () => {
    const {proxy} = setup(['editor'], {apiKey: ''})
    expect((await proxy(call('posts'))).status).toBe(503)
  })
})
