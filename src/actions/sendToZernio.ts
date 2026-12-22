import {useCallback, useState} from 'react'
import type {DocumentActionComponent, DocumentActionProps} from 'sanity'
import {useClient} from 'sanity'

import {createZernioClient, type ZernioConnection} from '../lib/connection'
import {canSend, validatePost} from '../lib/rules'
import {sendPost} from '../lib/send'
import {readSettings} from '../lib/settings'
import {studioToken} from '../lib/studioToken'
import type {SocialPostValue} from '../lib/types'

const API_VERSION = '2024-10-01'
const LIVE = new Set(['scheduled', 'publishing', 'published', 'partial'])

/**
 * Document action that hands the post to Zernio.
 *
 * Sends the published version, never the draft — what goes out has to be what
 * was reviewed, and Zernio has no notion of a Sanity draft.
 *
 * @public
 */
export function createSendAction(
  documentType: string,
  connection: ZernioConnection = {},
): DocumentActionComponent {
  const SendToZernio: DocumentActionComponent = (props: DocumentActionProps) => {
    const client = useClient({apiVersion: API_VERSION})
    const [busy, setBusy] = useState(false)
    const [dialog, setDialog] = useState<string | undefined>()

    const value = (props.published ?? props.draft) as SocialPostValue | null
    const errors = value ? validatePost(value).filter((issue) => issue.level === 'error') : []
    // Sending again would create a second post at Zernio; failed ones may go again.
    const alreadySent = Boolean(value?.zernioPostId) && LIVE.has(value?.status ?? '')
    const ready =
      Boolean(value) && canSend(value ?? undefined) && Boolean(props.published) && !alreadySent

    const handle = useCallback(async () => {
      if (!value) return
      setBusy(true)
      try {
        const settings = await readSettings(client)
        const zernio = createZernioClient(connection, {
          apiKey: settings.apiKey,
          sanityToken: studioToken(client),
        })
        if (!zernio) {
          setDialog(
            connection.proxyUrl
              ? "No Sanity login token to authenticate with the proxy. Set auth.loginMethod to 'token' in the Studio config."
              : 'No API key stored. Open the Zernio tool and add one under Settings.',
          )
          return
        }

        const outcome = await sendPost(client, zernio, value)
        setDialog(outcome.message)
      } finally {
        setBusy(false)
      }
    }, [client, value])

    if (props.type !== documentType) return null

    return {
      label: busy ? 'Sending…' : 'Send to Zernio',
      icon: undefined,
      disabled: !ready || busy,
      title: alreadySent
        ? 'Already handed to Zernio'
        : props.published
          ? errors.map((issue) => issue.message).join(' · ') || undefined
          : 'Publish the document first — Zernio gets the published version',
      onHandle: () => void handle(),
      dialog: dialog
        ? {
            type: 'dialog',
            header: 'Zernio',
            content: dialog,
            onClose: () => setDialog(undefined),
          }
        : undefined,
    }
  }

  return SendToZernio
}
