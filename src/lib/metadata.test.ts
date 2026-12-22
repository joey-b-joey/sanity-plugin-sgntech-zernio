import {describe, expect, it} from 'vitest'

import {postPayload} from './client'

describe('payload metadata', () => {
  it('carries the published document id, for webhook receivers', () => {
    expect(postPayload({_id: 'drafts.post-1', content: 'x'}).metadata).toEqual({
      sanityDocumentId: 'post-1',
    })
  })

  it('has no metadata for an unsaved post', () => {
    expect(postPayload({content: 'x'}).metadata).toBeUndefined()
  })
})
