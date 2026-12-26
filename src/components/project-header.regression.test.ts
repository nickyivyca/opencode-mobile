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
const flow = readFileSync(new URL("../../.maestro/flows/project-header.yaml", import.meta.url), "utf8")
const runner = readFileSync(new URL("../../scripts/run-e2e-flows.sh", import.meta.url), "utf8")
const connections = readFileSync(new URL("../stores/connections.ts", import.meta.url), "utf8")

function betweenIn(text: string, start: string, end: string): string {
  const from = text.indexOf(start)
  const to = text.indexOf(end, from)
  assert.ok(from >= 0 && to > from, `could not extract block from ${start} to ${end}`)
  return text.slice(from, to)
}

function between(start: string, end: string): string {
  return betweenIn(source, start, end)
}

const groupHeader = between("function GroupHeader(", "// Get short directory name")
const activateHandler = between("const activateGroupDirectory = useCallback(", "\n  useFocusEffect(")
const renderRow = between("const renderRow = useCallback(", "const onCreateSession = async")
const connectionBar = between("Connection indicator", "UpdateBanner")
const refreshProject = betweenIn(connections, "refreshProject: async () =>", "clientForDirectory:")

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
    /const state = useConnections\.getState\(\)/,
    "handler must read live store state, not a stale render closure",
  )
  assert.match(
    activateHandler,
    /if \(!state\.activeConnection\) return/,
    "handler must require an active connection",
  )
  assert.match(
    activateHandler,
    /isActiveDirectory\(directory, state\.activeConnection\.directory, state\.currentProject\?\.path\?\.absolute\)/,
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

test("connection bar exposes a scoped current-project testID for the E2E flow", () => {
  assert.match(connectionBar, /testID="connection-project-path"/)
  assert.match(connectionBar, /\{shortPath\}/)
})

test("Maestro flow: generic appId override and assertion on the current-project control", () => {
  assert.match(flow, /^appId: \$\{APP_ID \|\| "cc\.agentlabs\.opencode"\}$/m)
  assert.match(flow, /id: "connection-project-path"\n\s+text: "mock-project"/)
  assert.match(flow, /id: "connection-project-path"\n\s+text: "other-dir"/)
  assert.match(runner, /require\('\.\/app\.json'\)\.expo\.android\.package/)
  assert.match(runner, /maestro test -e "APP_ID=\$APP_ID"/)
  assert.doesNotMatch(runner, /cc\.agentlabs\.opencode/, "runner must use the app.json package, not a hardcoded fork/upstream id")
})

test("refreshProject ignores a stale response after the active client changed", () => {
  assert.match(
    refreshProject,
    /const project = await client\.project\.current\(\)\n\s+if \(get\(\)\.client !== client\) return\n\s+set\(\{ currentProject: project \}\)/,
  )
  assert.match(
    refreshProject,
    /catch \{\n\s+if \(get\(\)\.client !== client\) return\n\s+set\(\{ currentProject: null \}\)/,
  )
})
