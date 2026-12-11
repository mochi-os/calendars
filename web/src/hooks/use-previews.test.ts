// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import type { Instance, InstancesResponse } from '@/api/types/events'
import { hold, overlay, previews } from './use-previews'

const occurrence = (start: number) =>
  ({ event: 'e1', calendar: 'c1', start, finish: start + 5 }) as Instance

// A daily series moved on by 30.
const shift = (item: Instance) => ({
  ...item,
  start: item.start + 30,
  finish: item.finish + 30,
})

const listing = (start: number, finish: number) => ({
  start,
  finish,
  hidden: [],
})

const starts = (data: InstancesResponse) =>
  data.instances.map((item) => item.start)

describe('a preview held over the listings', () => {
  it('places each occurrence once, whatever the listings and passes drawing it', () => {
    const client = new QueryClient()
    const place = vi.fn(shift)
    const sources = [10, 50].map(occurrence)
    hold(client, { covers: (item) => item.event === 'e1', place, sources })
    const held = previews(client)
    // Two listings past the sources' range, each drawn twice.
    const later = { instances: [], truncated: false }
    const further = { instances: [], truncated: false }
    for (let pass = 0; pass < 2; pass++) {
      overlay(later, listing(100, 200), held)
      overlay(further, listing(200, 300), held)
    }
    expect(place).toHaveBeenCalledTimes(2)
    // A listing holding occurrences of its own places each of those once.
    const own = {
      instances: [occurrence(10), occurrence(50)],
      truncated: false,
    }
    overlay(own, listing(0, 100), held)
    overlay(own, listing(0, 100), held)
    expect(place).toHaveBeenCalledTimes(4)
  })

  it('is drawn over a listing fetched before its write was answered, and not over one fetched after', () => {
    const client = new QueryClient()
    const held = hold(client, {
      covers: (item) => item.event === 'e1',
      place: shift,
      sources: [10, 50].map(occurrence),
    })
    const before = {
      instances: [10, 50].map(occurrence),
      truncated: false,
      fetch: 4,
    }
    // The server answered once four listing fetches had begun.
    held.answer(4)
    expect(starts(overlay(before, listing(0, 100), previews(client)))).toEqual([
      40, 80,
    ])
    // The fifth began after, and lists the series where it moved.
    const after = {
      instances: [40, 80].map(occurrence),
      truncated: false,
      fetch: 5,
    }
    expect(starts(overlay(after, listing(0, 100), previews(client)))).toEqual([
      40, 80,
    ])
    // A listing put in the cache by hand, with no fetch, came before it.
    const set = { instances: [10, 50].map(occurrence), truncated: false }
    expect(starts(overlay(set, listing(0, 100), previews(client)))).toEqual([
      40, 80,
    ])
  })

  it('is drawn over every listing until its write is answered', () => {
    const client = new QueryClient()
    hold(client, {
      covers: (item) => item.event === 'e1',
      place: shift,
      sources: [10, 50].map(occurrence),
    })
    const late = {
      instances: [10, 50].map(occurrence),
      truncated: false,
      fetch: 1000,
    }
    expect(starts(overlay(late, listing(0, 100), previews(client)))).toEqual([
      40, 80,
    ])
  })
})
