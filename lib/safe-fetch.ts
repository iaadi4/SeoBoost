import { Agent, fetch as undiciFetch } from 'undici'
import { createPublicOnlyLookup } from '@/lib/url-safety'

let agent: Agent | undefined

/**
 * `fetch` for URLs that come from a scanned site.
 *
 * The connection itself refuses private and internal addresses: the name is
 * resolved once, at connect time, and the address that was checked is the
 * address that is dialled. A hostname therefore cannot answer the guard with
 * a public address and the request with an internal one.
 *
 * This is undici's own `fetch` with its own agent rather than the global
 * one, so the two always come from the same version. Callers still follow
 * redirects by hand and run `assertPublicUrl` on every hop, which is what
 * rejects literal IP addresses and blocked host names.
 */
export const publicFetch: typeof fetch = (input, init) => {
  agent ??= new Agent({ connect: { lookup: createPublicOnlyLookup() } })
  return undiciFetch(input as Parameters<typeof undiciFetch>[0], {
    ...(init as Parameters<typeof undiciFetch>[1]),
    dispatcher: agent,
  }) as unknown as Promise<Response>
}
