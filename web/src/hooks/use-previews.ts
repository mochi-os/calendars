// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { useSyncExternalStore } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { Instance, InstancesResponse } from '@/api/types/events'

/**
 * A move still being written: the occurrences it takes away and the ones it
 * draws in their place. Every instances listing draws it over the data it
 * was fetched with, and the data itself is left alone: a listing fetched
 * again while the write is out still shows the move, and one whose write
 * fails shows what the server holds the moment the preview is let go, even
 * when it cannot be fetched again.
 */
export interface Preview {
  /** Whether a listed occurrence is one the move takes away. */
  covers: (occurrence: Instance) => boolean
  /** The occurrences as the move leaves them. */
  placed: Instance[]
}

/** What a listing was fetched for: its range and the calendars it hides. */
export interface Listing {
  start: number
  finish: number
  hidden: readonly string[]
}

interface Store {
  previews: Preview[]
  subscribe: (listener: () => void) => () => void
  notify: () => void
}

// One store for each query client, as the listings it draws over are.
const stores = new WeakMap<QueryClient, Store>()

function store(client: QueryClient): Store {
  let held = stores.get(client)
  if (!held) {
    const listeners = new Set<() => void>()
    held = {
      previews: [],
      subscribe: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      notify: () => {
        for (const listener of listeners) listener()
      },
    }
    stores.set(client, held)
  }
  return held
}

/**
 * Draws `preview` over every listing of `client`, after those held already,
 * until the function it answers lets it go.
 */
export function hold(client: QueryClient, preview: Preview): () => void {
  const held = store(client)
  held.previews = [...held.previews, preview]
  held.notify()
  return () => {
    if (!held.previews.includes(preview)) return
    held.previews = held.previews.filter((item) => item !== preview)
    held.notify()
  }
}

/** The previews `client` holds now. */
export function previews(client: QueryClient): Preview[] {
  return store(client).previews
}

/** The previews held, drawn again as each comes and goes. */
export function usePreviews(): Preview[] {
  const held = store(useQueryClient())
  return useSyncExternalStore(held.subscribe, () => held.previews)
}

/**
 * The key the views know an occurrence by: its event and start, or for a
 * copy still being written, which has no event of its own yet, the key it
 * was drawn with, apart from the occurrence it copies.
 */
export function identity(instance: Instance): string {
  return instance.key ?? `${instance.event}:${instance.start}`
}

/**
 * `data`, a listing fetched for `listing`, with `previews` drawn over it in
 * turn: each takes away what it covers and adds what it places within the
 * listing's range, unless the listing hides its calendar. The same `data`
 * when none changes it.
 */
export function overlay(
  data: InstancesResponse,
  listing: Listing,
  previews: Preview[]
): InstancesResponse {
  let instances = data.instances
  for (const preview of previews) {
    const kept = instances.filter((occurrence) => !preview.covers(occurrence))
    const shown = preview.placed.filter(
      (occurrence) =>
        occurrence.finish > listing.start &&
        occurrence.start < listing.finish &&
        !listing.hidden.includes(occurrence.calendar)
    )
    if (kept.length === instances.length && shown.length === 0) continue
    instances = [...kept, ...shown]
  }
  if (instances === data.instances) return data
  return {
    ...data,
    instances: [...instances].sort((a, b) => a.start - b.start),
  }
}
