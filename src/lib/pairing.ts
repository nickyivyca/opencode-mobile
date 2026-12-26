// opencode 2 pairing links: `opencode pair` prints a one-time link
//   http(s)://<host>:<port>[/<prefix>]/auth/connect/<code>
// valid for 5 minutes. Redeeming it with a non-HTML Accept header returns
// {"token": "<expiry>.<mac>"}. The server accepts that token anywhere it
// accepts the server password (Basic auth, username "opencode"), so the app
// stores it as the connection's password. Changing the server password
// revokes every token. v1 servers (<= 1.18.x) have no pairing.

export interface PairingLink {
  /** Server base URL: origin plus any path prefix before /auth/connect. */
  baseUrl: string
  code: string
}

export class PairingError extends Error {
  readonly kind: "expired" | "failed" | "unreachable"
  constructor(kind: "expired" | "failed" | "unreachable", message: string) {
    super(message)
    this.name = "PairingError"
    this.kind = kind
  }
}

const CONNECT_PATH = /^(.*)\/auth\/connect\/([A-Za-z0-9_-]+)\/?$/
const TOKEN_SHAPE = /^\d+\.[A-Za-z0-9_-]+$/
const REDEEM_TIMEOUT_MS = 10_000

/** Parse a pasted pairing link. Returns null for anything that is not one. */
export function parsePairingLink(raw: string): PairingLink | null {
  const text = raw.trim()
  if (!/^https?:\/\//i.test(text)) return null
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  const match = CONNECT_PATH.exec(url.pathname)
  if (!match) return null
  const prefix = match[1].replace(/\/+$/, "")
  return { baseUrl: `${url.protocol}//${url.host}${prefix}`, code: match[2] }
}

function qrBaseUrl(raw: string): string | null {
  if (raw.length > 2048) return null
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) return null
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}`
}

/**
 * Parse either a printed pairing link or the JSON encoded by the CLI's QR:
 * {"code":"…","urls":["http://host:port", …]}. URLs stay in payload order.
 */
export function parsePairingInput(raw: string): PairingLink[] | null {
  const link = parsePairingLink(raw)
  if (link) return [link]

  let body: unknown
  try {
    body = JSON.parse(raw.trim())
  } catch {
    return null
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return null
  const claim = body as { code?: unknown; urls?: unknown; username?: unknown; password?: unknown }
  if (claim.username !== undefined || claim.password !== undefined) return null
  if (typeof claim.code !== "string" || claim.code.length > 512 || !/^[A-Za-z0-9_-]+$/.test(claim.code)) return null
  if (!Array.isArray(claim.urls) || claim.urls.length === 0 || claim.urls.length > 16) return null

  const links: PairingLink[] = []
  const seen = new Set<string>()
  for (const candidate of claim.urls) {
    if (typeof candidate !== "string") return null
    const baseUrl = qrBaseUrl(candidate.trim())
    if (!baseUrl) return null
    if (seen.has(baseUrl)) continue
    seen.add(baseUrl)
    links.push({ baseUrl, code: claim.code })
  }
  return links.length > 0 ? links : null
}

/** Redeem a pairing link for a session token. The link works only once. */
export async function redeemPairingLink(
  link: PairingLink,
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = REDEEM_TIMEOUT_MS,
): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let response: Response
  try {
    response = await fetchImpl(`${link.baseUrl}/auth/connect/${encodeURIComponent(link.code)}`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    })
  } catch (err) {
    throw new PairingError("unreachable", `Could not reach the server: ${err instanceof Error ? err.message : String(err)}`)
  } finally {
    clearTimeout(timer)
  }
  if (response.status === 401) {
    throw new PairingError("expired", "The pairing link expired or was already used")
  }
  if (!response.ok) {
    throw new PairingError("failed", `The server answered ${response.status}`)
  }
  let body: unknown
  try {
    body = await response.json()
  } catch {
    throw new PairingError("failed", "The server did not answer with a token (is it opencode 2?)")
  }
  const token = (body as { token?: unknown } | null)?.token
  if (typeof token !== "string" || !TOKEN_SHAPE.test(token)) {
    throw new PairingError("failed", "The server did not answer with a token (is it opencode 2?)")
  }
  return token
}

/** Try alternate server URLs only when the preceding URL could not be reached. */
export async function redeemPairingInput(
  links: PairingLink[],
  fetchImpl: typeof fetch = fetch,
): Promise<{ link: PairingLink; token: string }> {
  let last: PairingError | null = null
  for (const link of links) {
    try {
      const token = await redeemPairingLink(link, fetchImpl)
      return { link, token }
    } catch (err) {
      if (!(err instanceof PairingError) || err.kind !== "unreachable") throw err
      last = err
    }
  }
  throw last ?? new PairingError("failed", "The QR code contains no server URLs")
}
