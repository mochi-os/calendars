// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.

// The dialogs render their own failures, so the global toast would be a second
// copy of the same message.
export const quiet = { mochi: { showGlobalErrorToast: false } } as const

export const form = {
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
} as const

export const body = (fields: Record<string, string>) =>
  new URLSearchParams(fields).toString()

/**
 * Whether a save, a drag or a copy was refused as a move the series' rule
 * cannot carry, by the label the refusal names.
 */
export function unmovable(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const { data, response } = error as {
    data?: unknown
    response?: { data?: unknown }
  }
  return [data, response?.data].some(
    (answer) =>
      !!answer &&
      typeof answer === 'object' &&
      (answer as { label?: unknown }).label === 'errors.event_unmovable'
  )
}
