import { test } from "node:test"
import assert from "node:assert/strict"
import {
  DRAFTS_KEY,
  MAX_DRAFTS,
  MAX_DRAFT_AGE_MS,
  MAX_TOTAL_CHARS,
  createDraftStore,
  draftKey,
  parseDrafts,
  putDraft,
  type DraftStorage,
} from "./drafts.ts"

const NOW = 1_800_000_000_000

function memoryStorage(initial?: string): DraftStorage & { data: Map<string, string>; writes: number } {
  const data = new Map<string, string>()
  if (initial !== undefined) data.set(DRAFTS_KEY, initial)
  const store = {
    data,
    writes: 0,
    async getItem(key: string) {
      return data.get(key) ?? null
    },
    async setItem(key: string, value: string) {
      store.writes++
      data.set(key, value)
    },
    async removeItem(key: string) {
      store.writes++
      data.delete(key)
    },
  }
  return store
}

test("draftKey needs both a connection and a session", () => {
  assert.equal(draftKey(null, "ses_1"), null)
  assert.equal(draftKey("conn", undefined), null)
  assert.equal(draftKey("", "ses_1"), null)
  assert.notEqual(draftKey("conn-a", "ses_1"), draftKey("conn-b", "ses_1"))
})

test("parseDrafts drops malformed, blank and expired entries", () => {
  const raw = JSON.stringify({
    ok: { text: "keep me", at: NOW - 1000 },
    blank: { text: "   ", at: NOW },
    old: { text: "too old", at: NOW - MAX_DRAFT_AGE_MS - 1 },
    noText: { at: NOW },
    badAt: { text: "x", at: "yesterday" },
    notObject: "x",
  })
  assert.deepEqual(parseDrafts(raw, NOW), { ok: { text: "keep me", at: NOW - 1000 } })
  assert.deepEqual(parseDrafts("{not json", NOW), {})
  assert.deepEqual(parseDrafts("[1,2]", NOW), {})
  assert.deepEqual(parseDrafts(null, NOW), {})
})

test("putDraft stores text and keeps it verbatim", () => {
  const map = putDraft({}, "k", "  line 1\nline 2  ", NOW)
  assert.deepEqual(map, { k: { text: "  line 1\nline 2  ", at: NOW } })
})

test("putDraft with blank text removes the draft", () => {
  const map = putDraft({ k: { text: "x", at: NOW }, other: { text: "y", at: NOW } }, "k", " \n", NOW)
  assert.deepEqual(Object.keys(map), ["other"])
})

test("putDraft drops the oldest drafts past the count bound, never the new one", () => {
  let map = {}
  for (let i = 0; i < MAX_DRAFTS; i++) map = putDraft(map, `k${i}`, "text", NOW + i)
  map = putDraft(map, "new", "text", NOW - 10)
  assert.equal(Object.keys(map).length, MAX_DRAFTS)
  assert.ok("new" in map)
  assert.ok(!("k0" in map))
  assert.ok("k1" in map)
})

test("putDraft drops the oldest drafts past the size bound", () => {
  const big = "x".repeat(Math.floor(MAX_TOTAL_CHARS / 3))
  let map = putDraft({}, "a", big, NOW)
  map = putDraft(map, "b", big, NOW + 1)
  map = putDraft(map, "c", big, NOW + 2)
  map = putDraft(map, "d", big, NOW + 3)
  assert.ok(JSON.stringify(map).length <= MAX_TOTAL_CHARS)
  assert.ok("d" in map)
  assert.ok(!("a" in map))
})

test("putDraft drops a single draft that alone is over the size bound", () => {
  const map = putDraft({}, "huge", "x".repeat(MAX_TOTAL_CHARS + 1), NOW)
  assert.deepEqual(map, {})
})

test("store restores a draft written by an earlier app run", async () => {
  const storage = memoryStorage()
  await createDraftStore(storage, () => NOW).set("k", "half a thought")
  const reopened = createDraftStore(storage, () => NOW + 60_000)
  assert.equal(await reopened.get("k"), "half a thought")
  assert.equal(await reopened.get("missing"), undefined)
})

test("store clears storage when the last draft is sent", async () => {
  const storage = memoryStorage()
  const store = createDraftStore(storage, () => NOW)
  await store.set("k", "hello")
  await store.set("k", "")
  assert.equal(storage.data.has(DRAFTS_KEY), false)
  assert.equal(await store.get("k"), undefined)
})

test("store applies writes in call order: the last one wins", async () => {
  const storage = memoryStorage()
  const store = createDraftStore(storage, () => NOW)
  const writes = [store.set("k", "a"), store.set("k", "ab"), store.set("k", "abc"), store.set("j", "other")]
  await Promise.all(writes)
  const reopened = createDraftStore(storage, () => NOW)
  assert.equal(await reopened.get("k"), "abc")
  assert.equal(await reopened.get("j"), "other")
})

test("store survives storage that throws", async () => {
  const broken: DraftStorage = {
    getItem: async () => {
      throw new Error("read failed")
    },
    setItem: async () => {
      throw new Error("write failed")
    },
    removeItem: async () => {
      throw new Error("remove failed")
    },
  }
  const store = createDraftStore(broken, () => NOW)
  assert.equal(await store.get("k"), undefined)
  await store.set("k", "kept in memory")
  assert.equal(await store.get("k"), "kept in memory")
})

test("store ignores a corrupt stored value and overwrites it", async () => {
  const storage = memoryStorage("{corrupt")
  const store = createDraftStore(storage, () => NOW)
  assert.equal(await store.get("k"), undefined)
  await store.set("k", "fresh")
  assert.deepEqual(JSON.parse(storage.data.get(DRAFTS_KEY)!), { k: { text: "fresh", at: NOW } })
})
