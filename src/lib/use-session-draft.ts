// Keeps the session composer's text in the draft store (drafts.ts).
//
// The composer text stays plain screen state. This hook mirrors it: it
// restores the saved draft when a session opens, and saves every change.
// Sending clears the composer, which deletes the draft; a failed send puts
// the text back, which saves it again. So no caller needs to touch the store.

import { useEffect, useRef, type Dispatch, type SetStateAction } from "react"
import { AppState } from "react-native"
import { drafts } from "./drafts-storage"

/** Typing is saved this long after the last keystroke. */
const SAVE_DELAY_MS = 500

export function useSessionDraft(key: string | null, input: string, setInput: Dispatch<SetStateAction<string>>) {
  // The key whose saved draft has been read. Until then nothing is saved,
  // so the empty composer of a fresh mount cannot delete the saved draft.
  const readyKey = useRef<string | null>(null)
  const previousKey = useRef<string | null>(null)
  const pending = useRef<{ key: string; text: string } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const flush = useRef(() => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
    const job = pending.current
    pending.current = null
    if (job) void drafts.set(job.key, job.text)
  }).current

  // Restore the draft when the session (or connection) changes.
  useEffect(() => {
    readyKey.current = null
    if (!key) return
    const switched = previousKey.current !== null && previousKey.current !== key
    previousKey.current = key
    let cancelled = false
    drafts
      .get(key)
      .catch(() => undefined)
      .then((text) => {
        if (cancelled) return
        if (switched) setInput(text ?? "")
        else if (text) setInput((prev) => (prev ? prev : text))
        readyKey.current = key
      })
    return () => {
      cancelled = true
      flush()
    }
  }, [key, setInput, flush])

  // Save each change. Blank text is saved at once, so a sent message's
  // draft is gone even if the app is killed right after sending.
  useEffect(() => {
    if (!key || readyKey.current !== key) return
    pending.current = { key, text: input }
    if (!input.trim()) {
      flush()
      return
    }
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(flush, SAVE_DELAY_MS)
  }, [key, input, flush])

  // Android may kill a backgrounded app without warning: save first.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") flush()
    })
    return () => sub.remove()
  }, [flush])
}
