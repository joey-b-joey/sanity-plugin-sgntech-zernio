import {coverUrl, mediaItemsFor} from './media'
import type {
  PublishResult,
  RemotePost,
  SocialPostValue,
  ZernioAccount,
  ZernioProfile,
} from './types'

/**
 * Base URL of the Zernio API (v2).
 *
 * @public
 */
export const ZERNIO_BASE_URL = 'https://api.zernio.com/v2'

/**
 * An error carrying what the API actually said, so the Studio can show it
 * instead of a generic failure.
 *
 * @public
 */
export class ZernioError extends Error {
  readonly status: number
  readonly body: unknown

  constructor(message: string, status: number, body: unknown) {
    super(message)
    this.name = 'ZernioError'
    this.status = status
    this.body = body
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  return Object.fromEntries(Object.entries(value))
}

function readString(source: unknown, key: string): string | undefined {
  const record = asRecord(source)
  const value = record?.[key]
  return typeof value === 'string' && value.trim() ? value : undefined
}

function readBoolean(source: unknown, key: string): boolean | undefined {
  const record = asRecord(source)
  const value = record?.[key]
  return typeof value === 'boolean' ? value : undefined
}

function readArray(source: unknown, key: string): unknown[] {
  const record = asRecord(source)
  const value = record?.[key]
  return Array.isArray(value) ? value : []
}

function messageFrom(body: unknown, fallback: string): string {
  // v2 answers `{error: {code, message, …}}`; proxies and older answers put the message on top.
  const nested = asRecord(asRecord(body)?.error)
  for (const source of [nested, body]) {
    for (const key of ['message', 'error', 'detail']) {
      const value = readString(source, key)
      if (value) return value
    }
  }
  return fallback
}

/** A key that makes a retried write return the first result instead of creating a second one. */
function idempotencyKey(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

/**
 * Options for {@link ZernioClient}.
 *
 * @public
 */
export interface ZernioClientOptions {
  apiKey: string
  baseUrl?: string
  /** Swapped out in tests. */
  fetch?: typeof globalThis.fetch
}

/** Most v2 lists take at most 100 rows per page. */
const PAGE_SIZE = 100

/**
 * A thin client over the parts of the Zernio API (v2) this plugin uses.
 *
 * Every response is read field by field instead of being trusted wholesale —
 * an API that changes shape should make a field disappear, not crash a Studio.
 *
 * @public
 */
export class ZernioClient {
  private readonly apiKey: string
  private readonly baseUrl: string
  private readonly doFetch: typeof globalThis.fetch

  constructor(options: ZernioClientOptions) {
    this.apiKey = options.apiKey
    this.baseUrl = options.baseUrl ?? ZERNIO_BASE_URL
    this.doFetch = options.fetch ?? globalThis.fetch.bind(globalThis)
  }

  private async request(
    path: string,
    init: {
      method?: string
      body?: unknown
      query?: Record<string, string | undefined>
      idempotent?: boolean
    } = {},
  ): Promise<unknown> {
    const url = new URL(`${this.baseUrl}${path}`)
    for (const [key, value] of Object.entries(init.query ?? {})) {
      if (value) url.searchParams.set(key, value)
    }

    const headers: Record<string, string> = {
      'Authorization': `Bearer ${this.apiKey}`,
      'Content-Type': 'application/json',
    }
    if (init.idempotent) headers['Idempotency-Key'] = idempotencyKey()

    const response = await this.doFetch(url.toString(), {
      method: init.method ?? 'GET',
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    })

    const text = await response.text()
    let body: unknown
    if (text) {
      try {
        body = JSON.parse(text)
      } catch {
        body = text
      }
    }

    if (!response.ok) {
      throw new ZernioError(
        messageFrom(body, `Zernio responded with ${response.status}`),
        response.status,
        body,
      )
    }

    return body
  }

  /** Reads a cursor-paginated v2 list until `limit` rows or the last page. */
  private async list(
    path: string,
    query: Record<string, string | undefined>,
    limit: number,
  ): Promise<unknown[]> {
    const rows: unknown[] = []
    let cursor: string | undefined

    do {
      // Each page needs the cursor of the one before, so they cannot be fetched in parallel.
      // oxlint-disable-next-line no-await-in-loop
      const body = await this.request(path, {
        query: {...query, limit: String(Math.min(PAGE_SIZE, limit - rows.length)), cursor},
      })
      rows.push(...readArray(body, 'data'))
      const pagination = asRecord(asRecord(body)?.pagination)
      cursor = pagination?.hasMore === true ? readString(pagination, 'nextCursor') : undefined
    } while (cursor && rows.length < limit)

    return rows.slice(0, limit)
  }

  /** Verifies the key and reports what it is allowed to do. */
  async checkKey(): Promise<{ok: boolean; scope?: string; permission?: string}> {
    try {
      const keys = await this.list('/api-keys', {}, PAGE_SIZE)
      // The list holds every key of the account; the preview ends with the same characters as this one.
      const own =
        keys.find((entry) => {
          const preview = readString(entry, 'keyPreview')?.replace(/[^A-Za-z0-9]/g, '')
          return preview ? this.apiKey.endsWith(preview.slice(-4)) : false
        }) ?? keys[0]
      return {
        ok: true,
        scope: readString(own, 'scope'),
        permission: readString(own, 'permission'),
      }
    } catch (error) {
      if (error instanceof ZernioError && error.status === 401) return {ok: false}
      // A key without permission to list keys is still a working key.
      if (error instanceof ZernioError && error.status === 403) return {ok: true}
      throw error
    }
  }

  async listProfiles(): Promise<ZernioProfile[]> {
    const rows = await this.list('/profiles', {}, 500)
    return rows.flatMap((entry) => {
      const id = readString(entry, 'id')
      return id
        ? [
            {
              _id: id,
              name: readString(entry, 'name'),
              description: readString(entry, 'description'),
            },
          ]
        : []
    })
  }

  async createProfile(name: string, description?: string): Promise<ZernioProfile | undefined> {
    const body = await this.request('/profiles', {
      method: 'POST',
      body: description ? {name, description} : {name},
      idempotent: true,
    })
    const id = readString(body, 'id')
    return id ? {_id: id, name: readString(body, 'name')} : undefined
  }

  async listAccounts(profileId?: string): Promise<ZernioAccount[]> {
    const rows = await this.list('/accounts', {profileId}, 500)
    return rows.flatMap((entry) => {
      const id = readString(entry, 'id')
      if (!id) return []
      const status = readString(entry, 'status')
      return [
        {
          _id: id,
          platform: readString(entry, 'platform') ?? '',
          name: readString(entry, 'displayName'),
          username: readString(entry, 'username'),
          profileId: readString(entry, 'profileId'),
          disconnected:
            status === 'disconnected' || readBoolean(entry, 'needsReconnection') === true,
        },
      ]
    })
  }

  /**
   * The OAuth URL a user opens to connect an account. Without a redirect URL,
   * Zernio ends the login on its own page and lets the user pick the Page or
   * profile there.
   */
  async connectUrl(platform: string, profileId: string): Promise<string | undefined> {
    const body = await this.request('/connections', {method: 'POST', body: {platform, profileId}})
    return readString(body, 'authUrl')
  }

  async createPost(body: Record<string, unknown>): Promise<{id?: string; status?: string}> {
    const post = await this.request('/posts', {method: 'POST', body, idempotent: true})
    return {id: readString(post, 'id'), status: readString(post, 'status')}
  }

  /**
   * Everything Zernio has, not only what this Studio sent — the dashboard, a
   * second tool or a colleague's phone all end up here too.
   */
  async listPosts(
    options: {limit?: number; dateFrom?: string; dateTo?: string; profileId?: string} = {},
  ): Promise<RemotePost[]> {
    const rows = await this.list(
      '/posts',
      {
        sort: 'scheduled-desc',
        fromDate: options.dateFrom,
        toDate: options.dateTo,
        profileId: options.profileId,
      },
      options.limit ?? 200,
    )

    return rows.flatMap((entry) => {
      const id = readString(entry, 'id')
      if (!id) return []

      const media = readArray(entry, 'mediaItems').flatMap((item) => {
        const url = readString(item, 'thumbnail') ?? readString(item, 'url')
        if (!url) return []
        const kind = readString(item, 'type') ?? ''
        return [{url, type: kind.startsWith('video') ? ('video' as const) : ('image' as const)}]
      })

      return [
        {
          id,
          content: readString(entry, 'content') ?? readString(entry, 'title'),
          status: readString(entry, 'status'),
          scheduledFor: readString(entry, 'scheduledFor'),
          platforms: readArray(entry, 'platforms').map((platform) => ({
            platform: readString(platform, 'platform'),
            account: readString(platform, 'username') ?? readString(platform, 'accountId'),
            status: readString(platform, 'status'),
            url: readString(platform, 'platformPostUrl'),
          })),
          media,
        },
      ]
    })
  }

  async getPost(postId: string): Promise<{status?: string; results: PublishResult[]}> {
    const post = await this.request(`/posts/${encodeURIComponent(postId)}`)

    return {
      status: readString(post, 'status'),
      results: readArray(post, 'platforms').map((entry) => ({
        accountId: readString(entry, 'accountId'),
        platform: readString(entry, 'platform'),
        status: readString(entry, 'status'),
        url: readString(entry, 'platformPostUrl'),
        error: readString(asRecord(entry)?.error, 'message'),
      })),
    }
  }
}

/**
 * The options v2 takes per platform, under `platformOptions`. v2 refuses
 * fields it does not know, so each platform gets only its own.
 */
function platformOptionsFor(
  value: SocialPostValue,
  platform: string,
): Record<string, unknown> | undefined {
  const options: Record<string, unknown> = {}
  const kind = value.kind
  const firstComment = value.firstComment?.trim()

  if (platform === 'instagram') {
    if (kind === 'story') options.contentType = 'story'
    if (kind === 'reel' && typeof value.shareToFeed === 'boolean') {
      options.shareToFeed = value.shareToFeed
    }
    const collaborators = (value.collaborators ?? []).map((name) => name.trim()).filter(Boolean)
    if (collaborators.length > 0) options.collaborators = collaborators
    // Instagram reads a reel's cover here, not from the media item.
    const cover = kind === 'reel' ? coverUrl(value.media?.[0]) : undefined
    if (cover) options.thumbnailUrl = cover
  } else if (platform === 'facebook') {
    if (kind === 'story' || kind === 'reel') options.contentType = kind
  } else {
    return undefined
  }

  if (firstComment && (kind === 'feed' || kind === 'carousel')) options.firstComment = firstComment
  if (value.isAiGenerated) options.isAiGenerated = true
  return Object.keys(options).length > 0 ? options : undefined
}

/**
 * Turns a `socialPost` document into the body Zernio expects.
 *
 * Kept separate from the client so it can be tested without a network, and so
 * the exact payload is visible in one place.
 *
 * @public
 */
export function postPayload(value: SocialPostValue): Record<string, unknown> {
  const platforms = (value.targets ?? [])
    .filter((target) => target?.accountId && target?.platform)
    .map((target) => {
      const platform = target.platform ?? ''
      const entry: Record<string, unknown> = {platform, accountId: target.accountId}
      const options = platformOptionsFor(value, platform)
      if (options) entry.platformOptions = options
      return entry
    })

  const body: Record<string, unknown> = {
    content: (value.content ?? '').trim(),
    mediaItems: mediaItemsFor(value.media, value.kind),
    platforms,
  }

  // Echoed back on every post webhook, so a receiver can find the document before
  // the Studio has written the Zernio id onto it.
  const documentId = (value._id ?? '').replace(/^drafts\./, '')
  if (documentId) body.metadata = {sanityDocumentId: documentId}

  if (value.publishNow) {
    body.publishNow = true
  } else if (value.scheduledFor) {
    // The stored time is an instant (UTC) and v2 takes it as one; the zone is kept with the post.
    body.scheduledFor = value.scheduledFor
    body.timezone = value.timezone || 'UTC'
  }

  return body
}
