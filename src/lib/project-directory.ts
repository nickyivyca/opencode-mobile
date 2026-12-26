// Pure helpers for deciding whether a project-header long-press targets the
// already-active directory. No React Native imports — unit-testable with
// node --test.
import { stripTrailingSlash } from "./path-utils.ts"

/**
 * Canonical comparison form for a directory path: trim whitespace, drop a
 * blank value, and remove trailing slashes/backslashes. This is intentionally
 * not a filesystem canonicalizer — nested and sibling paths must stay
 * different.
 */
export function normalizeDirectory(dir: string | null | undefined): string | null {
  const trimmed = dir?.trim()
  if (!trimmed) return null
  return stripTrailingSlash(trimmed)
}

/**
 * The active base directory: the connection's explicit directory when set,
 * otherwise the server-reported current project (the server-default
 * fallback). Both inputs are normalized.
 */
export function resolveActiveDirectory(
  connectionDirectory: string | null | undefined,
  projectDirectory: string | null | undefined,
): string | null {
  return normalizeDirectory(connectionDirectory) ?? normalizeDirectory(projectDirectory)
}

/**
 * True only when the target directory is present and normalizes to the exact
 * same string as the active base directory.
 */
export function isActiveDirectory(
  targetDirectory: string | null | undefined,
  connectionDirectory: string | null | undefined,
  projectDirectory: string | null | undefined,
): boolean {
  const target = normalizeDirectory(targetDirectory)
  if (!target) return false
  return target === resolveActiveDirectory(connectionDirectory, projectDirectory)
}
