import {createContext, useCallback, useContext, useEffect, useMemo, useState} from 'react'
import {useClient} from 'sanity'

import type {ZernioClient} from '../lib/client'
import {createZernioClient, type ZernioConnection} from '../lib/connection'
import {studioToken} from '../lib/studioToken'
import {readSettings, writeSettings} from '../lib/settings'
import type {ZernioSettings} from '../lib/types'

/** API version pinned so a Studio upgrade cannot change how documents are read. */
const API_VERSION = '2024-10-01'

/**
 * The settings document, with a way to write parts of it back.
 *
 * @public
 */
export function useZernioSettings(): {
  settings: ZernioSettings
  loading: boolean
  save: (patch: Partial<ZernioSettings>) => Promise<void>
  reload: () => void
} {
  const client = useClient({apiVersion: API_VERSION})
  const [settings, setSettings] = useState<ZernioSettings>({})
  const [loading, setLoading] = useState(true)
  const [generation, setGeneration] = useState(0)

  /** Reads the settings again — after saving, or when the tool asks for it. */
  const reload = useCallback(() => setGeneration((current) => current + 1), [])

  useEffect(() => {
    let cancelled = false

    readSettings(client)
      .then((document) => {
        if (!cancelled) {
          setSettings(document)
          setLoading(false)
        }
        return undefined
      })
      .catch(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [client, generation])

  const save = useCallback(
    async (patch: Partial<ZernioSettings>) => {
      await writeSettings(client, patch)
      setSettings((current) => ({...current, ...patch}))
    },
    [client],
  )

  return {settings, loading, save, reload}
}

/**
 * The connection the tool was configured with. The tool provides it; anything
 * rendered outside the tool sees a direct connection.
 *
 * @public
 */
export const ZernioConnectionContext = createContext<ZernioConnection>({})

/**
 * The connection the plugin was configured with.
 *
 * @public
 */
export function useZernioConnection(): ZernioConnection {
  return useContext(ZernioConnectionContext)
}

/**
 * A Zernio client for the configured connection — the stored key, or the proxy
 * with the user's Sanity token — or `undefined` while it cannot work yet.
 *
 * @public
 */
export function useZernioClient(apiKey: string | undefined): ZernioClient | undefined {
  const connection = useZernioConnection()
  const sanityToken = studioToken(useClient({apiVersion: API_VERSION}))
  return useMemo(
    () => createZernioClient(connection, {apiKey, sanityToken}),
    [apiKey, connection, sanityToken],
  )
}
