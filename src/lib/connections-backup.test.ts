import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { randomBytes as nodeRandomBytes } from "node:crypto"
import {
  BACKUP_PREFIX,
  BackupError,
  decryptBackup,
  encryptBackup,
  planImport,
  toExported,
  type ExportedConnection,
} from "./connections-backup.ts"
import type { ServerConnection } from "./types"

// Small scrypt cost keeps the suite fast; production uses DEFAULT_KDF.
const FAST = { N: 2 ** 10, r: 8, p: 1 }
const rnd = (n: number) => new Uint8Array(nodeRandomBytes(n))

const sample: ExportedConnection[] = [
  { name: "home cloud", type: "local", url: "http://192.168.1.20:4096", password: "1831440448.tokenmac" },
  { name: "work", type: "tailscale", url: "https://work.example.com/oc", directory: "/src/app", username: "me" },
]

const isKind = (kind: BackupError["kind"]) => (err: unknown) => err instanceof BackupError && err.kind === kind

describe("connections backup", () => {
  test("round trip keeps every field, including secrets", async () => {
    const text = await encryptBackup(sample, "correct horse", rnd, FAST)
    assert.ok(text.startsWith(BACKUP_PREFIX))
    assert.ok(!text.includes("tokenmac"), "secret must not appear in clear text")
    assert.deepEqual(await decryptBackup(text, "correct horse"), sample)
  })

  test("survives line breaks and spaces added by sharing", async () => {
    const text = await encryptBackup(sample, "correct horse", rnd, FAST)
    const mangled = ` ${text.slice(0, 40)}\n${text.slice(40, 90)} \r\n${text.slice(90)}\n`
    assert.deepEqual(await decryptBackup(mangled, "correct horse"), sample)
  })

  test("wrong password is refused", async () => {
    const text = await encryptBackup(sample, "correct horse", rnd, FAST)
    await assert.rejects(decryptBackup(text, "wrong horse!"), isKind("password"))
  })

  test("a changed byte in the ciphertext is refused", async () => {
    const text = await encryptBackup(sample, "correct horse", rnd, FAST)
    const envelope = JSON.parse(Buffer.from(text.slice(BACKUP_PREFIX.length), "base64url").toString())
    const data = Buffer.from(envelope.data, "base64url")
    data[3] ^= 1
    envelope.data = data.toString("base64url")
    const tampered = BACKUP_PREFIX + Buffer.from(JSON.stringify(envelope)).toString("base64url")
    await assert.rejects(decryptBackup(tampered, "correct horse"), isKind("password"))
  })

  test("same input encrypts differently each time (random salt and nonce)", async () => {
    const a = await encryptBackup(sample, "correct horse", rnd, FAST)
    const b = await encryptBackup(sample, "correct horse", rnd, FAST)
    assert.notEqual(a, b)
  })

  test("short password, empty list and foreign text are refused", async () => {
    await assert.rejects(encryptBackup(sample, "short", rnd, FAST), isKind("weak-password"))
    await assert.rejects(encryptBackup([], "correct horse", rnd, FAST), isKind("empty"))
    await assert.rejects(decryptBackup("hello", "correct horse"), isKind("format"))
    await assert.rejects(decryptBackup(BACKUP_PREFIX + "!!!", "correct horse"), isKind("format"))
    await assert.rejects(decryptBackup(BACKUP_PREFIX + "e30", "correct horse"), isKind("format"))
  })

  test("an absurd scrypt cost in a crafted backup is refused before deriving", async () => {
    const envelope = { kdf: "scrypt", N: 2 ** 30, r: 8, p: 1, salt: "AAAA", nonce: "AAAA", data: "AAAA" }
    const crafted = BACKUP_PREFIX + Buffer.from(JSON.stringify(envelope)).toString("base64url")
    await assert.rejects(decryptBackup(crafted, "correct horse"), isKind("format"))
  })

  test("toExported drops ids, probe results and empty fields", () => {
    const saved: ServerConnection = {
      id: "abc",
      name: "n",
      type: "local",
      url: "http://h:1",
      active: true,
      api: "v2",
      serverVersion: "2.5.1",
      lastConnected: 5,
    }
    assert.deepEqual(toExported(saved, null), { name: "n", type: "local", url: "http://h:1" })
    assert.deepEqual(toExported(saved, "pw"), { name: "n", type: "local", url: "http://h:1", password: "pw" })
  })

  test("planImport skips connections already saved and duplicates inside the backup", () => {
    const existing: ServerConnection[] = [{ id: "1", name: "old", type: "local", url: "http://192.168.1.20:4096/" }]
    const imported: ExportedConnection[] = [
      { name: "same server", type: "local", url: "HTTP://192.168.1.20:4096" },
      { name: "other folder", type: "local", url: "http://192.168.1.20:4096", directory: "/x" },
      { name: "dup", type: "local", url: "http://192.168.1.20:4096", directory: "/x" },
    ]
    const plan = planImport(existing, imported)
    assert.deepEqual(plan.add.map((c) => c.name), ["other folder"])
    assert.deepEqual(plan.skip.map((c) => c.name), ["same server", "dup"])
  })
})
