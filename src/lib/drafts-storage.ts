// Device wiring for drafts.ts. Split out so the draft logic stays importable
// by `node --test` (no react-native / AsyncStorage native module).
//
// AsyncStorage, not SecureStore: SecureStore warns above 2 KB per value, and
// a draft is no more private than the session it belongs to, which the app
// already shows from the server. AsyncStorage is app-private storage.

import AsyncStorage from "@react-native-async-storage/async-storage"
import { createDraftStore } from "./drafts"

export const drafts = createDraftStore({
  getItem: (key) => AsyncStorage.getItem(key),
  setItem: (key, value) => AsyncStorage.setItem(key, value),
  removeItem: (key) => AsyncStorage.removeItem(key),
})
