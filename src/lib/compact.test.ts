// /compact: the app calls the server's compaction endpoint itself, because
// neither server generation lists "compact" in its command catalog.
// v1 (<= 1.18.x): POST /session/:id/summarize {providerID, modelID, auto}
// v2:             POST /api/session/:id/compact {}

import { test, describe, before, after } from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"

register(
  "data:text/javascript,export async function resolve(specifier, context, nextResolve) { if (specifier === 'expo/fetch') { return { url: 'data:text/javascript,export const fetch = globalThis.fetch;', shortCircuit: true }; } try { return await nextResolve(specifier, context); } catch (e) { if ((specifier.startsWith('./') || specifier.startsWith('../')) && !/\\.[a-z]+$/i.test(specifier)) { return nextResolve(specifier + '.ts', context); } throw e; } }",
)

type Captured = { url: string; method?: string; body?: string; auth?: string }

describe("session.compact", () => {
  const calls: Captured[] = []
  const realFetch = globalThis.fetch
  let status = 200
  let responseBody = "true"

  before(() => {
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>
      calls.push({
        url: String(input),
        method: init?.method,
        body: typeof init?.body === "string" ? init.body : undefined,
        auth: headers.Authorization ?? headers.authorization,
      })
      return new Response(responseBody, { status, headers: { "content-type": "application/json" } })
    }) as typeof fetch
  })

  after(() => {
    globalThis.fetch = realFetch
  })

  const model = { providerID: "deepseek", modelID: "deepseek-flash" }
  const auth = { username: "opencode", password: "secret" }

  test("v2 posts an empty body to /api/session/:id/compact", async () => {
    calls.length = 0
    status = 200
    responseBody = '{"data":{}}'
    const { createClient } = await import("./sdk.ts")
    const client = createClient({ baseUrl: "http://host:4096", api: "v2", auth })
    await client.session.compact("ses_1", model)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, "http://host:4096/api/session/ses_1/compact")
    assert.equal(calls[0].method, "POST")
    assert.deepEqual(JSON.parse(calls[0].body ?? "null"), {})
    assert.ok(calls[0].auth?.startsWith("Basic "))
  })

  test("v1 posts the model to /session/:id/summarize", async () => {
    calls.length = 0
    status = 200
    responseBody = "true"
    const { createClient } = await import("./sdk.ts")
    const client = createClient({ baseUrl: "http://host:4096", api: "v1", auth })
    await client.session.compact("ses_1", model)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, "http://host:4096/session/ses_1/summarize")
    assert.equal(calls[0].method, "POST")
    assert.deepEqual(JSON.parse(calls[0].body ?? "null"), { ...model, auto: false })
  })

  test("v1 without a model fails before any request", async () => {
    calls.length = 0
    const { createClient } = await import("./sdk.ts")
    const client = createClient({ baseUrl: "http://host:4096", api: "v1", auth })
    await assert.rejects(client.session.compact("ses_1"), /needs a model/)
    assert.equal(calls.length, 0)
  })

  test("a server error rejects", async () => {
    calls.length = 0
    status = 409
    responseBody = '{"_tag":"ConflictError"}'
    const { createClient } = await import("./sdk.ts")
    const client = createClient({ baseUrl: "http://host:4096", api: "v2", auth })
    await assert.rejects(client.session.compact("ses_1"))
  })
})
