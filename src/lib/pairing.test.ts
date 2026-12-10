import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { parsePairingLink, redeemPairingLink, PairingError } from "./pairing.ts"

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

  test("a network error is reported as failed", async () => {
    const failing = (async () => {
      throw new Error("ECONNREFUSED")
    }) as typeof fetch
    await assert.rejects(redeemPairingLink(link, failing), (err: unknown) => err instanceof PairingError && err.kind === "failed")
  })
})
