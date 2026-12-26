// Source-level guard for the Sessions-screen project-header long-press
// feature. node:test cannot render the RN screen, so these checks pin the
// gesture wiring, the exact-directory switch path, the in-flight guard, the
// translated failure alert, and the locale keys in all five catalogs.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import en from "../lib/i18n/en.json" with { type: "json" }
import ar from "../lib/i18n/ar.json" with { type: "json" }
import ja from "../lib/i18n/ja.json" with { type: "json" }
import ru from "../lib/i18n/ru.json" with { type: "json" }
import zhHans from "../lib/i18n/zh-Hans.json" with { type: "json" }

const source = readFileSync(new URL("../../app/(tabs)/index.tsx", import.meta.url), "utf8")

function between(start: string, end: string): string {
  const from = source.indexOf(start)
  const to = source.indexOf(end, from)
  assert.ok(from >= 0 && to > from, `could not extract block from ${start} to ${end}`)
  return source.slice(from, to)
}

const groupHeader = between("function GroupHeader(", "// Get short directory name")
const activateHandler = between("const activateGroupDirectory = useCallback(", "const renderRow = useCallback(")
const renderRow = between("const renderRow = useCallback(", "const onCreateSession = async")

test("GroupHeader: tap toggles collapse only, long-press activates without toggling", () => {
  assert.match(groupHeader, /onPress=\{\(\) => \{\s*if \(longPressHandled\.current\) return\s*onToggle\(\)\s*\}\}/)
  assert.match(groupHeader, /onLongPress=\{\(\) => \{\s*longPressHandled\.current = true\s*onActivate\(\)\s*\}\}/)
  assert.match(groupHeader, /onPressIn=\{\(\) => \{\s*longPressHandled\.current = false\s*\}\}/)
  assert.doesNotMatch(groupHeader, /onPress=\{onToggle\}/, "tap must use the long-press-aware handler")
})

test("GroupHeader: stable testID and accessibility labels", () => {
  assert.match(groupHeader, /testID=\{`group-header-\$\{row\.directory\}`\}/)
  assert.match(groupHeader, /accessibilityRole="button"/)
  assert.match(groupHeader, /accessibilityLabel=\{row\.shortName\}/)
  assert.match(groupHeader, /accessibilityHint=\{t\("sessionsList\.groupHeaderHint"\)\}/)
  assert.match(groupHeader, /accessibilityState=\{\{ expanded: !row\.collapsed \}\}/)
})

test("renderRow wires header tap to collapse and long-press to the row's exact directory", () => {
  assert.match(renderRow, /<GroupHeader/)
  assert.match(renderRow, /onToggle=\{\(\) => toggleGroup\(row\.directory\)\}/)
  assert.match(renderRow, /onActivate=\{\(\) => activateGroupDirectory\(row\.directory\)\}/)
  assert.match(renderRow, /\[isDark, toggleGroup, activateGroupDirectory, handleRename, handleDelete\]/)
})

test("long-press handler reuses handleSwitchDirectory with the exact row directory", () => {
  assert.match(activateHandler, /await handleSwitchDirectory\(directory\)/)
  assert.doesNotMatch(activateHandler, /parentOf|canonical|client\.project|fetch\(/, "no parent lookup or new API call")
  assert.doesNotMatch(activateHandler, /toggleGroup/, "long-press must not toggle collapse")
})

test("long-press handler: in-flight guard, already-active no-op, and translated failure alert", () => {
  const guard = activateHandler.indexOf("switchInFlight.current) return")
  const current = activateHandler.indexOf("isActiveDirectory(")
  const setInFlight = activateHandler.indexOf("switchInFlight.current = true")
  const call = activateHandler.indexOf("await handleSwitchDirectory(directory)")
  assert.ok(guard >= 0 && current > guard && setInFlight > current && call > setInFlight)
  assert.match(
    activateHandler,
    /isActiveDirectory\(directory, activeConnection\.directory, currentProject\?\.path\?\.absolute\)/,
    "active base comparison must include server-default currentProject fallback",
  )
  assert.match(activateHandler, /catch \(err\)/)
  assert.match(activateHandler, /Alert\.alert\(\s*t\("sessionsList\.alerts\.switchDirectoryFailedTitle"\),\s*t\("sessionsList\.alerts\.switchDirectoryFailedMessage"\),?\s*\)/)
  assert.match(activateHandler, /finally \{\s*switchInFlight\.current = false\s*\}/)
})

test("all five locale catalogs define the new header and alert strings", () => {
  for (const [name, catalog] of [
    ["en", en],
    ["ar", ar],
    ["ja", ja],
    ["ru", ru],
    ["zh-Hans", zhHans],
  ] as const) {
    assert.equal(typeof catalog.sessionsList.groupHeaderHint, "string", `${name} groupHeaderHint`)
    assert.equal(typeof catalog.sessionsList.alerts.switchDirectoryFailedTitle, "string", `${name} title`)
    assert.equal(typeof catalog.sessionsList.alerts.switchDirectoryFailedMessage, "string", `${name} message`)
    assert.ok(catalog.sessionsList.groupHeaderHint.length > 0, `${name} groupHeaderHint non-empty`)
    assert.ok(catalog.sessionsList.alerts.switchDirectoryFailedTitle.length > 0, `${name} title non-empty`)
    assert.ok(catalog.sessionsList.alerts.switchDirectoryFailedMessage.length > 0, `${name} message non-empty`)
  }
})
