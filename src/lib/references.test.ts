import {describe, expect, it} from 'vitest'

import {resolveMedia, toStoredMedia} from './media'

describe('stored media', () => {
  it('turns the asset copies of the composer into references', () => {
    expect(
      toStoredMedia([
        {
          _key: 'p1',
          _type: 'photo',
          alt: 'A cart',
          hotspot: {x: 0.5, y: 0.4},
          asset: {_id: 'image-abc-10x10-jpg', url: 'https://cdn.sanity.io/x.jpg', size: 10},
        },
      ]),
    ).toEqual([
      {
        _key: 'p1',
        _type: 'photo',
        alt: 'A cart',
        hotspot: {x: 0.5, y: 0.4},
        asset: {_type: 'reference', _ref: 'image-abc-10x10-jpg'},
      },
    ])
  })

  it('keeps references that already are references', () => {
    const [item] = toStoredMedia([{_key: 'v1', _type: 'video', asset: {_ref: 'file-def-mp4'}}])
    expect(item?.asset).toEqual({_type: 'reference', _ref: 'file-def-mp4'})
  })

  it('resolves references to the URLs the payload needs', () => {
    const [item] = resolveMedia([{_key: 'v1', _type: 'video', asset: {_ref: 'file-def-mp4'}}], {
      projectId: 'p',
      dataset: 'd',
    })
    expect(item?.asset?.url).toBe('https://cdn.sanity.io/files/p/d/def.mp4')
  })
})
