// Guards Android's expo-image-picker ActivityResultLauncher after an Activity
// recreation (font scale/density change, locale change, singleTask replacement).
//
// expo-modules-core 3.0.30 unregisters a launcher on its Activity's ON_DESTROY
// but leaves the module's launcher object alive. Later launches on that object
// throw IllegalStateException: "Attempting to launch an unregistered
// ActivityResultLauncher" until the process restarts. The patch backports
// expo/expo#49634: launch() re-registers the launcher against the live Activity.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

const PATCH = new URL("../../patches/expo-modules-core+3.0.30.patch", import.meta.url)
const REGISTRY = new URL(
  "../../node_modules/expo-modules-core/android/src/main/java/expo/modules/kotlin/activityresult/AppContextActivityResultRegistry.kt",
  import.meta.url,
)

test("expo-modules-core patch re-registers an activity result launcher on launch", () => {
  const patch = readFileSync(PATCH, "utf8")
  assert.match(patch, /AppContextActivityResultRegistry\.kt/, "patch must target the activity result registry")
  assert.match(
    patch,
    /\+\s*\?: reregister\(key, contract, fallbackCallback\)/,
    "launch() must recover a dropped registration instead of throwing",
  )
  assert.match(patch, /private fun <I : Serializable, O> reregister\(/, "patch must define reregister")
  assert.match(
    patch,
    /Handler\(Looper\.getMainLooper\(\)\)\.post/,
    "re-registration must reach the main thread for the lifecycle observer",
  )
})

test("installed registry self-heals an unregistered launcher", () => {
  const source = readFileSync(REGISTRY, "utf8")
  assert.match(
    source,
    /val requestCode = keyToRequestCode\[key\]\s*\n\s*\?: reregister\(key, contract, fallbackCallback\)/,
    "patched registry must try reregister before its unregistered-launcher exception",
  )
  assert.match(source, /private fun <I : Serializable, O> reregister\(/, "patched registry must define reregister")
})
