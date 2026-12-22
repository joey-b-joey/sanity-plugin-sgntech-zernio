import {describe, expect, it} from 'vitest'

import {postPayload} from './client'
import {coverUrl, mediaItemsFor, resolveMedia, toStoredMedia} from './media'
import type {SocialMediaItem} from './types'

const video: SocialMediaItem = {
  _key: 'v1',
  _type: 'video',
  asset: {
    _id: 'file-def-mp4',
    url: 'https://cdn.sanity.io/files/p/d/def.mp4',
    mimeType: 'video/mp4',
  },
}

const cover: SocialMediaItem = {
  _type: 'image',
  asset: {
    _id: 'image-cov-1080x1920-png',
    url: 'https://cdn.sanity.io/images/p/d/cov-1080x1920.png',
    metadata: {dimensions: {width: 1080, height: 1920, aspectRatio: 0.5625}},
  },
}

const jpeg = 'https://cdn.sanity.io/images/p/d/cov-1080x1920.png?w=1080&fm=jpg&q=85'

describe('video cover', () => {
  it('sends the cover as the thumbnail of the video, as JPEG', () => {
    expect(mediaItemsFor([{...video, cover}], 'reel')).toEqual([
      {url: 'https://cdn.sanity.io/files/p/d/def.mp4', type: 'video', thumbnail: jpeg},
    ])
  })

  it('sends the cover to Instagram as the reel cover', () => {
    const payload = postPayload({
      kind: 'reel',
      media: [{...video, cover}],
      targets: [
        {accountId: 'a1', platform: 'instagram'},
        {accountId: 'a2', platform: 'facebook'},
      ],
    })
    expect(payload.platforms).toEqual([
      {platform: 'instagram', accountId: 'a1', platformOptions: {thumbnailUrl: jpeg}},
      {platform: 'facebook', accountId: 'a2', platformOptions: {contentType: 'reel'}},
    ])
  })

  it('sends a video without cover as before', () => {
    expect(mediaItemsFor([video], 'reel')).toEqual([
      {url: 'https://cdn.sanity.io/files/p/d/def.mp4', type: 'video'},
    ])
  })

  it('has no cover URL for media without one', () => {
    expect(coverUrl(video)).toBeUndefined()
    expect(coverUrl(undefined)).toBeUndefined()
  })

  it('stores the cover as a reference and resolves it again', () => {
    const [stored] = toStoredMedia([{...video, cover}])
    expect(stored?.cover).toEqual({
      _type: 'image',
      asset: {_type: 'reference', _ref: 'image-cov-1080x1920-png'},
    })
    const [resolved] = resolveMedia([stored ?? {}], {projectId: 'p', dataset: 'd'})
    expect(resolved?.cover?.asset?.url).toBe('https://cdn.sanity.io/images/p/d/cov-1080x1920.png')
  })
})
