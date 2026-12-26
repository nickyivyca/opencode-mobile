import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { parsePairingLink, parsePairingInput, redeemPairingLink, redeemPairingInput, PairingError } from "./pairing.ts"

describe("parsePairingLink", () => {
  test("plain link", () => {
    assert.deepEqual(parsePairingLink("http://192.168.1.20:4096/auth/connect/AbC-12_x"), {
      baseUrl: "http://192.168.1.20:4096",
      code: "AbC-12_x",
    })
  })

  test("keeps a path prefix and https, trims spaces, drops query and slash", () => {
    assert.deepEqual(parsePairingLink("  https://work.example.com/oc/auth/connect/code1/?x=1#y "), {
      baseUrl: "https://work.example.com/oc",
      code: "code1",
    })
  })

  test("hostname without port", () => {
    assert.deepEqual(parsePairingLink("http://devbox/auth/connect/z"), {
      baseUrl: "http://devbox",
      code: "z",
    })
  })

  test("rejects anything else", () => {
    for (const raw of [
      "",
      "192.168.1.20",
      "192.168.1.20:4096/auth/connect/abc",
      "http://192.168.1.20:4096",
      "http://192.168.1.20:4096/auth/connect/",
      "http://192.168.1.20:4096/auth/connect/a/b",
      "ftp://192.168.1.20/auth/connect/abc",
      "http://192.168.1.20:4096/auth/connect/a%20b",
    ]) {
      assert.equal(parsePairingLink(raw), null, raw)
    }
  })
})

describe("parsePairingInput", () => {
  test("accepts the CLI QR JSON and preserves URL order", () => {
    const raw = JSON.stringify({
      code: "AbC-12_x",
      urls: ["http://192.168.1.20:4095", "https://devbox.example.com/oc/"],
    })
    assert.deepEqual(parsePairingInput(raw), [
      { baseUrl: "http://192.168.1.20:4095", code: "AbC-12_x" },
      { baseUrl: "https://devbox.example.com/oc", code: "AbC-12_x" },
    ])
  })

  test("accepts a plain pairing link and deduplicates QR URLs", () => {
    const link = "http://192.168.1.20:4096/auth/connect/AbC-12_x"
    assert.deepEqual(parsePairingInput(link), [{ baseUrl: "http://192.168.1.20:4096", code: "AbC-12_x" }])
    const raw = JSON.stringify({ code: "abc", urls: ["http://192.168.1.20:4096/", "http://192.168.1.20:4096"] })
    assert.deepEqual(parsePairingInput(raw), [{ baseUrl: "http://192.168.1.20:4096", code: "abc" }])
  })

  test("rejects malformed or unsafe pairing claims", () => {
    const invalid = [
      "",
      "null",
      "[]",
      "not json",
      JSON.stringify({ code: "abc" }),
      JSON.stringify({ code: "bad code", urls: ["http://192.168.1.20"] }),
      JSON.stringify({ code: "abc", urls: [] }),
      JSON.stringify({ code: "abc", urls: ["https://user:pass@example.com"] }),
      JSON.stringify({ code: "abc", urls: ["https://example.com/?token=secret"] }),
      JSON.stringify({ code: "abc", urls: ["ftp://example.com"] }),
      JSON.stringify({ code: "abc", urls: ["http://192.168.1.20"], password: "secret" }),
      JSON.stringify({ code: "abc", urls: ["http://192.168.1.20"], username: "opencode" }),
    ]
    for (const raw of invalid) assert.equal(parsePairingInput(raw), null, raw)
  })
})

function fakeFetch(status: number, body: string, seen: { url?: string; accept?: string }[] = []) {
  return (async (input: unknown, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>
    seen.push({ url: String(input), accept: headers.Accept })
    return new Response(body, { status })
  }) as typeof fetch
}

describe("redeemPairingLink", () => {
  const link = { baseUrl: "http://192.168.1.20:4096", code: "abc" }

  test("returns the token and asks for JSON", async () => {
    const seen: { url?: string; accept?: string }[] = []
    const token = await redeemPairingLink(link, fakeFetch(200, '{"token":"1831440448.mac_-Z9"}', seen))
    assert.equal(token, "1831440448.mac_-Z9")
    assert.deepEqual(seen, [{ url: "http://192.168.1.20:4096/auth/connect/abc", accept: "application/json" }])
  })

  test("401 means expired or used", async () => {
    await assert.rejects(
      redeemPairingLink(link, fakeFetch(401, '{"_tag":"UnauthorizedError"}')),
      (err: unknown) => err instanceof PairingError && err.kind === "expired",
    )
  })

  test("an HTML answer (v1 server or web app) is not a token", async () => {
    await assert.rejects(
      redeemPairingLink(link, fakeFetch(200, "<!doctype html><html></html>")),
      (err: unknown) => err instanceof PairingError && err.kind === "failed",
    )
  })

  test("a malformed token is refused", async () => {
    await assert.rejects(
      redeemPairingLink(link, fakeFetch(200, '{"token":"not a token"}')),
      (err: unknown) => err instanceof PairingError && err.kind === "failed",
    )
  })

  test("a network error is reported as unreachable", async () => {
    const failing = (async () => {
      throw new Error("ECONNREFUSED")
    }) as typeof fetch
    await assert.rejects(redeemPairingLink(link, failing), (err: unknown) => err instanceof PairingError && err.kind === "unreachable")
  })
})

describe("redeemPairingInput", () => {
  const links = [
    { baseUrl: "http://192.168.1.20:4095", code: "abc" },
    { baseUrl: "http://192.168.1.21:4095", code: "abc" },
  ]

  test("falls back after a network failure and returns the successful URL", async () => {
    const seen: string[] = []
    const fetchImpl = (async (input: unknown) => {
      const url = String(input)
      seen.push(url)
      if (url.includes("192.168.1.20")) throw new Error("ECONNREFUSED")
      return new Response('{"token":"1831440448.mac_-Z9"}', { status: 200 })
    }) as typeof fetch
    assert.deepEqual(await redeemPairingInput(links, fetchImpl), {
      link: links[1],
      token: "1831440448.mac_-Z9",
    })
    assert.equal(seen.length, 2)
  })

  test("does not try another URL after expiry", async () => {
    let calls = 0
    const fetchImpl = (async () => {
      calls++
      return new Response("{}", { status: 401 })
    }) as typeof fetch
    await assert.rejects(
      redeemPairingInput(links, fetchImpl),
      (err: unknown) => err instanceof PairingError && err.kind === "expired",
    )
    assert.equal(calls, 1)
  })

  test("does not try another URL after a protocol failure", async () => {
    let calls = 0
    const fetchImpl = (async () => {
      calls++
      return new Response("<html></html>", { status: 200 })
    }) as typeof fetch
    await assert.rejects(
      redeemPairingInput(links, fetchImpl),
      (err: unknown) => err instanceof PairingError && err.kind === "failed",
    )
    assert.equal(calls, 1)
  })
})
