// Unsent composer text, saved per server connection and session, so a draft
// survives leaving the session screen and the app being killed in the
// background.
//
// Pure logic, importable by `node --test`. drafts-storage.ts wires it to
// AsyncStorage and use-session-draft.ts to the session screen.

export const DRAFTS_KEY = "opencode_drafts"
/** Most drafts kept. The oldest go first. */
export const MAX_DRAFTS = 100
/** A draft not touched for this long is dropped. */
export const MAX_DRAFT_AGE_MS = 30 * 24 * 60 * 60 * 1000
/** Upper bound on the stored JSON, well under Android's per-item limit. */
export const MAX_TOTAL_CHARS = 1_000_000

export interface DraftStorage {
  getItem(key: string): Promise<string | null>
  setItem(key: string, value: string): Promise<void>
  removeItem(key: string): Promise<void>
}

export interface Draft {
  text: string
  /** Last change, ms since the epoch. */
  at: number
}

export type DraftMap = Record<string, Draft>

/** The key for one session's draft, or null if either part is unknown. */
export function draftKey(connectionID: string | null | undefined, sessionID: string | null | undefined): string | null {
  if (!connectionID || !sessionID) return null
  return `${connectionID}\u0000${sessionID}`
}

/** Reads stored JSON. Anything malformed or expired is dropped, never thrown. */
export function parseDrafts(raw: string | null, now: number): DraftMap {
  if (!raw) return {}
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return {}
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  const out: DraftMap = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (!entry || typeof entry !== "object") continue
    const { text, at } = entry as { text?: unknown; at?: unknown }
    if (typeof text !== "string" || !text.trim()) continue
    if (typeof at !== "number" || !Number.isFinite(at)) continue
    if (now - at > MAX_DRAFT_AGE_MS) continue
    out[key] = { text, at }
  }
  return out
}

/**
 * Returns a new map with `text` stored under `key`. Blank text removes the
 * draft. Then the oldest drafts are dropped until the bounds hold; the draft
 * just written is dropped only if it alone is over the size bound.
 */
export function putDraft(map: DraftMap, key: string, text: string, now: number): DraftMap {
  const next: DraftMap = {}
  for (const [k, v] of Object.entries(map)) {
    if (k !== key && now - v.at <= MAX_DRAFT_AGE_MS) next[k] = v
  }
  if (text.trim()) next[key] = { text, at: now }
  const oldestFirst = Object.keys(next)
    .filter((k) => k !== key)
    .sort((a, b) => next[a].at - next[b].at)
  while (Object.keys(next).length > MAX_DRAFTS && oldestFirst.length) delete next[oldestFirst.shift()!]
  while (JSON.stringify(next).length > MAX_TOTAL_CHARS) {
    const victim = oldestFirst.shift() ?? (key in next ? key : undefined)
    if (victim === undefined) break
    delete next[victim]
  }
  return next
}

export interface DraftStore {
  get(key: string): Promise<string | undefined>
  set(key: string, text: string): Promise<void>
}

/**
 * Reads the stored map once, then keeps it in memory. Writes run one at a
 * time in call order, so the last call wins. Storage errors are swallowed:
 * a draft that cannot be saved must never break the composer.
 */
export function createDraftStore(storage: DraftStorage, now: () => number = Date.now): DraftStore {
  let loaded: Promise<DraftMap> | null = null
  let chain: Promise<void> = Promise.resolve()

  function load(): Promise<DraftMap> {
    if (!loaded) {
      loaded = storage.getItem(DRAFTS_KEY).then(
        (raw) => parseDrafts(raw, now()),
        () => ({}),
      )
    }
    return loaded
  }

  return {
    async get(key) {
      const map = await load()
      return map[key]?.text
    },
    set(key, text) {
      chain = chain.then(async () => {
        const map = putDraft(await load(), key, text, now())
        loaded = Promise.resolve(map)
        try {
          if (Object.keys(map).length) await storage.setItem(DRAFTS_KEY, JSON.stringify(map))
          else await storage.removeItem(DRAFTS_KEY)
        } catch {
          // Kept in memory; the next write tries storage again.
        }
      })
      return chain
    },
  }
}
