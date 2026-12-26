import { test } from "node:test"
import assert from "node:assert/strict"
import { isActiveDirectory, normalizeDirectory, resolveActiveDirectory } from "./project-directory.ts"

test("normalizeDirectory: trims whitespace and removes trailing slashes", () => {
  assert.equal(normalizeDirectory(" /home/user/project/ "), "/home/user/project")
  assert.equal(normalizeDirectory("/home/user/project///"), "/home/user/project")
  assert.equal(normalizeDirectory("C:\\work\\project\\"), "C:\\work\\project")
  assert.equal(normalizeDirectory("D:/work/project/"), "D:/work/project")
})

test("normalizeDirectory: blank values normalize to null", () => {
  assert.equal(normalizeDirectory(""), null)
  assert.equal(normalizeDirectory("   "), null)
  assert.equal(normalizeDirectory(null), null)
  assert.equal(normalizeDirectory(undefined), null)
})

test("normalizeDirectory: root paths stay valid", () => {
  assert.equal(normalizeDirectory("/"), "/")
  assert.equal(normalizeDirectory("C:\\"), "C:")
})

test("resolveActiveDirectory: explicit connection directory wins", () => {
  assert.equal(
    resolveActiveDirectory("/home/user/project/", "/home/user/other"),
    "/home/user/project",
  )
})

test("resolveActiveDirectory: falls back to server currentProject path when connection directory is unset", () => {
  assert.equal(resolveActiveDirectory(undefined, "/home/user/server-default/"), "/home/user/server-default")
  assert.equal(resolveActiveDirectory("", "/home/user/server-default"), "/home/user/server-default")
  assert.equal(resolveActiveDirectory("   ", "/home/user/server-default"), "/home/user/server-default")
  assert.equal(resolveActiveDirectory(undefined, undefined), null)
})

test("isActiveDirectory: matches exact normalized paths across trailing slashes", () => {
  assert.equal(isActiveDirectory("/home/user/project/", "/home/user/project", null), true)
  assert.equal(isActiveDirectory("/home/user/project", undefined, "/home/user/project/"), true)
  assert.equal(isActiveDirectory(" /home/user/project ", "/home/user/project", null), true)
  assert.equal(isActiveDirectory("C:\\work\\project", undefined, "C:\\work\\project\\"), true)
})

test("isActiveDirectory: nested and sibling paths differ", () => {
  assert.equal(isActiveDirectory("/home/user/project/sub", "/home/user/project", null), false)
  assert.equal(isActiveDirectory("/home/user/project", "/home/user/project/sub", null), false)
  assert.equal(isActiveDirectory("/home/user/project-two", "/home/user/project", null), false)
  assert.equal(isActiveDirectory("/home/user/other", "/home/user/project", null), false)
  assert.equal(isActiveDirectory("/home/user/project", undefined, "/home/user/project-other"), false)
})

test("isActiveDirectory: blank target is never active", () => {
  assert.equal(isActiveDirectory("", "/home/user/project", null), false)
  assert.equal(isActiveDirectory(undefined, "/home/user/project", null), false)
})

test("isActiveDirectory: a server-default currentProject still disables a switch to the same row", () => {
  assert.equal(isActiveDirectory("/mock/project", undefined, "/mock/project"), true)
  assert.equal(isActiveDirectory("/mock/project/other-dir", undefined, "/mock/project"), false)
})
