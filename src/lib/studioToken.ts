import type {SanityClient} from 'sanity'

/**
 * The signed-in user's Sanity token, for authenticating with a proxy.
 *
 * The Studio client does not always carry it in its config, even with
 * `auth.loginMethod: 'token'`; the Studio keeps it in localStorage under a
 * per-project key, so that is read as the fallback.
 *
 * @public
 */
export function studioToken(client: SanityClient): string | undefined {
  const {token, projectId} = client.config()
  if (token) return token
  if (!projectId || typeof localStorage === 'undefined') return undefined

  try {
    const stored: unknown = JSON.parse(
      localStorage.getItem(`__studio_auth_token_${projectId}`) ?? 'null',
    )
    const value =
      typeof stored === 'object' && stored !== null && 'token' in stored ? stored.token : undefined
    return typeof value === 'string' && value ? value : undefined
  } catch {
    return undefined
  }
}
