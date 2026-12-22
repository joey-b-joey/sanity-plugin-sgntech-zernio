import {describe, expect, it} from 'vitest'

import {ZERNIO_BASE_URL, ZernioClient, ZernioError} from './client'

interface Call {
  method: string
  url: string
  headers: Headers
  body?: unknown
}

/** A client whose network answers from a list of responses, recording every call. */
function recording(responses: {status?: number; body: unknown}[]) {
  const calls: Call[] = []
  const client = new ZernioClient({
    apiKey: 'sk_test_abcd1234',
    fetch: async (input, init) => {
      calls.push({
        method: init?.method ?? 'GET',
        url: typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
        headers: new Headers(init?.headers),
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      })
      const next = responses.shift() ?? {body: {}}
      return new Response(JSON.stringify(next.body), {status: next.status ?? 200})
    },
  })
  return {client, calls}
}

describe('ZernioClient (v2)', () => {
  it('talks to the v2 API', () => {
    expect(ZERNIO_BASE_URL).toBe('https://api.zernio.com/v2')
  })

  it('follows the cursor until the last page', async () => {
    const {client, calls} = recording([
      {
        body: {
          data: [{id: 'p1', name: 'One'}],
          pagination: {hasMore: true, nextCursor: 'c2'},
        },
      },
      {body: {data: [{id: 'p2', name: 'Two'}], pagination: {hasMore: false, nextCursor: null}}},
    ])
    expect(await client.listProfiles()).toEqual([
      {_id: 'p1', name: 'One', description: undefined},
      {_id: 'p2', name: 'Two', description: undefined},
    ])
    expect(new URL(calls[1]?.url ?? '').searchParams.get('cursor')).toBe('c2')
  })

  it('stops at the limit it was asked for', async () => {
    const page = (ids: string[], hasMore: boolean) => ({
      body: {
        data: ids.map((id) => ({id, status: 'published', platforms: [], mediaItems: []})),
        pagination: {hasMore, nextCursor: hasMore ? 'next' : null},
      },
    })
    const {client, calls} = recording([page(['a', 'b'], true), page(['c', 'd'], true)])
    const posts = await client.listPosts({limit: 3})
    expect(posts.map((post) => post.id)).toEqual(['a', 'b', 'c'])
    expect(new URL(calls[0]?.url ?? '').searchParams.get('limit')).toBe('3')
    expect(new URL(calls[0]?.url ?? '').searchParams.get('sort')).toBe('scheduled-desc')
  })

  it('maps accounts, disconnected ones included', async () => {
    const {client} = recording([
      {
        body: {
          data: [
            {
              id: 'acc1',
              platform: 'instagram',
              username: 'mbtrans',
              displayName: 'MB Trans',
              profileId: 'prof1',
              status: 'connected',
              needsReconnection: false,
            },
            {id: 'acc2', platform: 'facebook', status: 'disconnected'},
          ],
          pagination: {hasMore: false, nextCursor: null},
        },
      },
    ])
    expect(await client.listAccounts('prof1')).toEqual([
      {
        _id: 'acc1',
        platform: 'instagram',
        name: 'MB Trans',
        username: 'mbtrans',
        profileId: 'prof1',
        disconnected: false,
      },
      {
        _id: 'acc2',
        platform: 'facebook',
        name: undefined,
        username: undefined,
        profileId: undefined,
        disconnected: true,
      },
    ])
  })

  it('sends an idempotency key with every write', async () => {
    const {client, calls} = recording([
      {status: 201, body: {id: 'post1', status: 'scheduled'}},
      {status: 201, body: {id: 'prof9', name: 'New'}},
    ])
    expect(await client.createPost({content: 'x'})).toEqual({id: 'post1', status: 'scheduled'})
    expect(await client.createProfile('New')).toEqual({_id: 'prof9', name: 'New'})
    const keys = calls.map((call) => call.headers.get('Idempotency-Key'))
    expect(keys[0]).toBeTruthy()
    expect(keys[1]).toBeTruthy()
    expect(keys[0]).not.toBe(keys[1])
  })

  it('reads a post that is being published right away (202)', async () => {
    const {client} = recording([{status: 202, body: {id: 'post2', status: 'publishing'}}])
    expect(await client.createPost({content: 'x', publishNow: true})).toEqual({
      id: 'post2',
      status: 'publishing',
    })
  })

  it('connects through POST /connections and returns the login URL', async () => {
    const {client, calls} = recording([
      {status: 201, body: {id: 'conn1', status: 'awaiting_authorization', authUrl: 'https://auth'}},
    ])
    expect(await client.connectUrl('facebook', 'prof1')).toBe('https://auth')
    expect(calls[0]).toMatchObject({
      method: 'POST',
      url: 'https://api.zernio.com/v2/connections',
      body: {platform: 'facebook', profileId: 'prof1'},
    })
  })

  it('reads results with the platform URL and the error message', async () => {
    const {client} = recording([
      {
        body: {
          id: 'post1',
          status: 'partial',
          platforms: [
            {
              platform: 'instagram',
              accountId: 'acc1',
              status: 'published',
              platformPostUrl: 'https://instagram.com/p/x',
              error: null,
            },
            {
              platform: 'facebook',
              accountId: 'acc2',
              status: 'failed',
              platformPostUrl: null,
              error: {message: 'Token expired', category: 'auth_expired', source: 'user'},
            },
          ],
        },
      },
    ])
    expect(await client.getPost('post1')).toEqual({
      status: 'partial',
      results: [
        {
          accountId: 'acc1',
          platform: 'instagram',
          status: 'published',
          url: 'https://instagram.com/p/x',
          error: undefined,
        },
        {
          accountId: 'acc2',
          platform: 'facebook',
          status: 'failed',
          url: undefined,
          error: 'Token expired',
        },
      ],
    })
  })

  it("shows v2's error message", async () => {
    const {client} = recording([
      {
        status: 400,
        body: {error: {code: 'unknown_field', type: 'invalid_request', message: 'Unknown field x'}},
      },
    ])
    const error = await client.createPost({x: 1}).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ZernioError)
    expect(error).toMatchObject({status: 400, message: 'Unknown field x'})
  })

  it('reports the scope of the key in use', async () => {
    const {client} = recording([
      {
        body: {
          data: [
            {id: 'k1', keyPreview: 'sk_…zzzz', scope: 'full', permission: 'read-write'},
            {id: 'k2', keyPreview: 'sk_…1234', scope: 'profiles', permission: 'read-write'},
          ],
          pagination: {hasMore: false, nextCursor: null},
        },
      },
    ])
    expect(await client.checkKey()).toEqual({ok: true, scope: 'profiles', permission: 'read-write'})
  })

  it('rejects a key Zernio does not know', async () => {
    const {client} = recording([{status: 401, body: {error: {message: 'Unauthorized'}}}])
    expect(await client.checkKey()).toEqual({ok: false})
  })
})
