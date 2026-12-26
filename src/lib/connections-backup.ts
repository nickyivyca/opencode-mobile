// Password-protected backup of saved connections, so a reinstall (or a new
// phone) does not mean typing every server in again. The backup is one line
// of text, shared or pasted like any other text:
//
//   ocm-backup:1:<base64url(JSON envelope)>
//
// The envelope holds the scrypt parameters, a random salt and nonce, and the
// AES-256-GCM ciphertext of the connection list. Passwords and pairing tokens
// are inside the ciphertext. GCM authenticates the data, so a wrong password
// and a damaged backup both fail to decrypt rather than import garbage.
import { gcm } from "@noble/ciphers/aes.js"
import { scryptAsync } from "@noble/hashes/scrypt.js"
import type { ConnectionType, ServerConnection } from "./types"

export const BACKUP_PREFIX = "ocm-backup:1:"

export interface ExportedConnection {
  name: string
  type: ConnectionType
  url: string
  directory?: string
  username?: string
  password?: string
}

export interface KdfParams {
  N: number
  r: number
  p: number
}

// scrypt runs in plain JS on Hermes (no JIT), so N is a trade between
// guessing cost and how long the phone sits on "Encrypting". The parameters
// travel in the envelope, so they can change without breaking old backups.
export const DEFAULT_KDF: KdfParams = { N: 2 ** 15, r: 8, p: 1 }
const MAX_N = 2 ** 20
const MIN_PASSWORD_LENGTH = 8

interface Envelope {
  kdf: "scrypt"
  N: number
  r: number
  p: number
  salt: string
  nonce: string
  data: string
}

interface Payload {
  app: "opencode-mobile"
  exported: string
  connections: ExportedConnection[]
}

export class BackupError extends Error {
  readonly kind: "format" | "password" | "weak-password" | "empty"
  constructor(kind: BackupError["kind"], message: string) {
    super(message)
    this.name = "BackupError"
    this.kind = kind
  }
}

export type RandomBytes = (length: number) => Uint8Array

// Hermes builds differ in TextEncoder/TextDecoder support, so fall back to
// the URI-escape round trip, which every JS engine has.
const encoder = {
  encode(text: string): Uint8Array {
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(text)
    return Uint8Array.from(unescape(encodeURIComponent(text)), (ch) => ch.charCodeAt(0))
  },
}
const decoder = {
  decode(bytes: Uint8Array): string {
    if (typeof TextDecoder !== "undefined") return new TextDecoder().decode(bytes)
    let binary = ""
    for (const b of bytes) binary += String.fromCharCode(b)
    return decodeURIComponent(escape(binary))
  },
}
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

function toBase64Url(bytes: Uint8Array): string {
  let out = ""
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0)
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63]
    if (i + 1 < bytes.length) out += B64[(n >> 6) & 63]
    if (i + 2 < bytes.length) out += B64[n & 63]
  }
  return out
}

function fromBase64Url(text: string): Uint8Array {
  const clean = text.replace(/=+$/, "")
  if (!/^[A-Za-z0-9_-]*$/.test(clean) || clean.length % 4 === 1) {
    throw new BackupError("format", "This is not a connections backup")
  }
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4))
  let o = 0
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64.indexOf(clean[i])
    const b = B64.indexOf(clean[i + 1])
    const c = i + 2 < clean.length ? B64.indexOf(clean[i + 2]) : 0
    const d = i + 3 < clean.length ? B64.indexOf(clean[i + 3]) : 0
    const n = (a << 18) | (b << 12) | (c << 6) | d
    out[o++] = (n >> 16) & 255
    if (i + 2 < clean.length) out[o++] = (n >> 8) & 255
    if (i + 3 < clean.length) out[o++] = n & 255
  }
  return out
}

function deriveKey(password: string, salt: Uint8Array, kdf: KdfParams): Promise<Uint8Array> {
  return scryptAsync(encoder.encode(password.normalize("NFKC")), salt, { ...kdf, dkLen: 32 })
}

/** The fields of a saved connection that a backup carries (no ids or probe results). */
export function toExported(connection: ServerConnection, password?: string | null): ExportedConnection {
  return {
    name: connection.name,
    type: connection.type,
    url: connection.url,
    ...(connection.directory ? { directory: connection.directory } : {}),
    ...(connection.username ? { username: connection.username } : {}),
    ...(password ? { password } : {}),
  }
}

export async function encryptBackup(
  connections: ExportedConnection[],
  password: string,
  randomBytes: RandomBytes,
  kdf: KdfParams = DEFAULT_KDF,
): Promise<string> {
  if (connections.length === 0) throw new BackupError("empty", "There are no connections to export")
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new BackupError("weak-password", `The password must have at least ${MIN_PASSWORD_LENGTH} characters`)
  }
  const salt = randomBytes(16)
  const nonce = randomBytes(12)
  const key = await deriveKey(password, salt, kdf)
  const payload: Payload = { app: "opencode-mobile", exported: new Date().toISOString(), connections }
  const data = gcm(key, nonce).encrypt(encoder.encode(JSON.stringify(payload)))
  const envelope: Envelope = {
    kdf: "scrypt",
    ...kdf,
    salt: toBase64Url(salt),
    nonce: toBase64Url(nonce),
    data: toBase64Url(data),
  }
  return BACKUP_PREFIX + toBase64Url(encoder.encode(JSON.stringify(envelope)))
}

function isPowerOfTwo(n: number): boolean {
  return Number.isInteger(n) && n > 1 && (n & (n - 1)) === 0
}

function parseEnvelope(text: string): Envelope {
  const trimmed = text.replace(/\s+/g, "")
  if (!trimmed.startsWith(BACKUP_PREFIX)) throw new BackupError("format", "This is not a connections backup")
  let envelope: Envelope
  try {
    envelope = JSON.parse(decoder.decode(fromBase64Url(trimmed.slice(BACKUP_PREFIX.length))))
  } catch (err) {
    if (err instanceof BackupError) throw err
    throw new BackupError("format", "The backup is damaged")
  }
  const ok =
    envelope &&
    envelope.kdf === "scrypt" &&
    isPowerOfTwo(envelope.N) &&
    envelope.N <= MAX_N &&
    Number.isInteger(envelope.r) &&
    envelope.r >= 1 &&
    envelope.r <= 32 &&
    Number.isInteger(envelope.p) &&
    envelope.p >= 1 &&
    envelope.p <= 16 &&
    typeof envelope.salt === "string" &&
    typeof envelope.nonce === "string" &&
    typeof envelope.data === "string"
  if (!ok) throw new BackupError("format", "The backup is damaged")
  return envelope
}

function validConnection(value: unknown): value is ExportedConnection {
  const c = value as Record<string, unknown> | null
  if (!c || typeof c !== "object") return false
  if (typeof c.name !== "string" || typeof c.url !== "string" || typeof c.type !== "string") return false
  if (!/^https?:\/\//i.test(c.url)) return false
  for (const key of ["directory", "username", "password"]) {
    if (c[key] !== undefined && typeof c[key] !== "string") return false
  }
  return true
}

export async function decryptBackup(text: string, password: string): Promise<ExportedConnection[]> {
  const envelope = parseEnvelope(text)
  const salt = fromBase64Url(envelope.salt)
  const nonce = fromBase64Url(envelope.nonce)
  const data = fromBase64Url(envelope.data)
  const key = await deriveKey(password, salt, { N: envelope.N, r: envelope.r, p: envelope.p })
  let plain: Uint8Array
  try {
    plain = gcm(key, nonce).decrypt(data)
  } catch {
    throw new BackupError("password", "Wrong password, or the backup is damaged")
  }
  let payload: Payload
  try {
    payload = JSON.parse(decoder.decode(plain))
  } catch {
    throw new BackupError("format", "The backup is damaged")
  }
  if (payload?.app !== "opencode-mobile" || !Array.isArray(payload.connections)) {
    throw new BackupError("format", "The backup is damaged")
  }
  return payload.connections.filter(validConnection).map((c) => toExported({ ...c, id: "" }, c.password))
}

/** Same server, same folder, same user: importing it again would only add a duplicate. */
export function sameConnection(a: Pick<ExportedConnection, "url" | "directory" | "username">, b: typeof a): boolean {
  const url = (u: string) => u.trim().replace(/\/+$/, "").toLowerCase()
  return url(a.url) === url(b.url) && (a.directory || "") === (b.directory || "") && (a.username || "") === (b.username || "")
}

/** Split a backup into connections to add and connections already saved. */
export function planImport(
  existing: ServerConnection[],
  imported: ExportedConnection[],
): { add: ExportedConnection[]; skip: ExportedConnection[] } {
  const add: ExportedConnection[] = []
  const skip: ExportedConnection[] = []
  for (const c of imported) {
    if (existing.some((e) => sameConnection(e, c)) || add.some((a) => sameConnection(a, c))) skip.push(c)
    else add.push(c)
  }
  return { add, skip }
}
