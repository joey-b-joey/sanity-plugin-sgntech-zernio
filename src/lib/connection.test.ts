import {describe, expect, it} from 'vitest'

import {createZernioClient} from './connection'

describe('connection', () => {
  it('uses the stored key without a proxy', () => {
    expect(createZernioClient({}, {apiKey: 'sk_1', sanityToken: 't'})).toBeDefined()
    expect(createZernioClient({}, {sanityToken: 't'})).toBeUndefined()
  })

  it('uses the Sanity token with a proxy and ignores any stored key', async () => {
    expect(
      createZernioClient({proxyUrl: 'https://x.test/api/zernio/'}, {apiKey: 'sk_1'}),
    ).toBeUndefined()

    const calls: {url: string; auth: string | null}[] = []
    const client = createZernioClient(
      {proxyUrl: 'https://x.test/api/zernio/'},
      {apiKey: 'sk_1', sanityToken: 'sanity-token'},
    )
    // Swap the network out for a recorder.
    Object.assign(client ?? {}, {
      doFetch: async (url: string, init: RequestInit) => {
        calls.push({url, auth: new Headers(init.headers).get('Authorization')})
        return new Response(JSON.stringify({data: [], pagination: {hasMore: false}}))
      },
    })
    await client?.listProfiles()
    expect(calls).toEqual([
      {url: 'https://x.test/api/zernio/profiles?limit=100', auth: 'Bearer sanity-token'},
    ])
  })
})
