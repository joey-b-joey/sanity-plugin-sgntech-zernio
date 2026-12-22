import {ZernioClient} from './client'

/**
 * How the Studio reaches Zernio.
 *
 * Without a `proxyUrl` the plugin calls Zernio directly with the key stored in
 * the dataset. With one, every call goes to that URL instead, authenticated with
 * the signed-in Studio user's Sanity token, and the server behind it adds the
 * Zernio key — so no key is ever stored in the dataset or sent to the browser.
 *
 * @public
 */
export interface ZernioConnection {
  /**
   * Base URL of a server that forwards `/{path}` to `https://api.zernio.com/v2/{path}`,
   * e.g. `https://example.com/api/zernio`. It receives the user's Sanity token as
   * `Authorization: Bearer …` and has to verify it before forwarding.
   *
   * The Studio has to keep its token where the plugin can read it:
   * `auth: {loginMethod: 'token'}` in the Studio config.
   */
  proxyUrl?: string
}

/**
 * A client for the given connection, or `undefined` while it cannot work yet —
 * no key stored, or no Sanity token to authenticate with the proxy.
 *
 * @public
 */
export function createZernioClient(
  connection: ZernioConnection,
  credentials: {apiKey?: string; sanityToken?: string},
): ZernioClient | undefined {
  if (connection.proxyUrl) {
    if (!credentials.sanityToken) return undefined
    return new ZernioClient({
      apiKey: credentials.sanityToken,
      baseUrl: connection.proxyUrl.replace(/\/+$/, ''),
    })
  }
  return credentials.apiKey ? new ZernioClient({apiKey: credentials.apiKey}) : undefined
}

/**
 * True when the plugin goes through a proxy and has no Zernio key of its own.
 *
 * @public
 */
export function usesProxy(connection: ZernioConnection): boolean {
  return Boolean(connection.proxyUrl)
}
