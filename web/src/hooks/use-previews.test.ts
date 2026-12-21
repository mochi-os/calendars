// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { createElement, type ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { Instance, InstancesResponse } from '@/api/types/events'
import {
  hold,
  overlay,
  usePreviews,
  type Held,
  type Preview,
} from './use-previews'

const occurrence = (start: number, event = 'e1') =>
  ({ event, calendar: 'c1', start, finish: start + 5 }) as Instance

const listing = (start: number, finish: number, hidden: string[] = []) => ({
  start,
  finish,
  hidden,
})

const starts = (data: InstancesResponse) =>
  data.instances.map((item) => item.start)

// The occurrence at 10 of a daily series dragged to 40.
const dragged = (extra: Partial<Preview> = {}): Preview => ({
  sources: [occurrence(10)],
  placed: occurrence(40),
  ...extra,
})

describe('a preview drawn over a listing', () => {
  it('draws the occurrence dragged where it was dropped, the rest of its series where it is', () => {
    const data = {
      instances: [10, 50].map((at) => occurrence(at)),
      truncated: false,
    }
    expect(starts(overlay(data, listing(0, 100), [dragged()]))).toEqual([
      40, 50,
    ])
  })

  it('leaves a copy where it was, beside the copy', () => {
    const data = { instances: [occurrence(10)], truncated: false }
    const copy = dragged({
      copy: true,
      placed: { ...occurrence(40), key: 'e1:10:copy1' },
    })
    expect(starts(overlay(data, listing(0, 100), [copy]))).toEqual([10, 40])
  })

  it('draws it on a listing it was dragged into from outside its range', () => {
    const data = { instances: [occurrence(150, 'e9')], truncated: false }
    const turned = dragged({ placed: occurrence(120) })
    expect(starts(overlay(data, listing(100, 200), [turned]))).toEqual([
      120, 150,
    ])
  })

  it('takes it out of a listing it was dragged out of', () => {
    const data = { instances: [occurrence(10)], truncated: false }
    const away = dragged({ placed: occurrence(120) })
    expect(starts(overlay(data, listing(0, 100), [away]))).toEqual([])
  })

  it('draws nothing on a listing in its range that does not hold it', () => {
    const data = { instances: [occurrence(50, 'e9')], truncated: false }
    expect(overlay(data, listing(0, 100), [dragged()])).toBe(data)
  })

  it('draws nothing in a calendar the listing hides', () => {
    const data = { instances: [occurrence(10)], truncated: false }
    expect(starts(overlay(data, listing(0, 100, ['c1']), [dragged()]))).toEqual(
      []
    )
  })

  it('is drawn over a listing fetched before its write was answered, and not over one fetched after', () => {
    // The server answered once four listing fetches had begun.
    const answered = dragged({ answered: 4 })
    const before = { instances: [occurrence(10)], truncated: false, fetch: 4 }
    expect(starts(overlay(before, listing(0, 100), [answered]))).toEqual([40])
    // The fifth began after, and lists the occurrence where it moved.
    const after = { instances: [occurrence(40)], truncated: false, fetch: 5 }
    expect(overlay(after, listing(0, 100), [answered])).toBe(after)
    // A listing put in the cache by hand, with no fetch, came before it.
    const set = { instances: [occurrence(10)], truncated: false }
    expect(starts(overlay(set, listing(0, 100), [answered]))).toEqual([40])
  })

  it('is drawn over every listing until its write is answered', () => {
    const late = { instances: [occurrence(10)], truncated: false, fetch: 1000 }
    expect(starts(overlay(late, listing(0, 100), [dragged()]))).toEqual([40])
  })

  it('draws a second drag of the occurrence over the first', () => {
    const data = { instances: [occurrence(10)], truncated: false }
    const first = dragged()
    const second = dragged({
      sources: [first.placed, occurrence(10)],
      placed: occurrence(70),
    })
    expect(starts(overlay(data, listing(0, 100), [first, second]))).toEqual([
      70,
    ])
    // The first's write failed and its preview went: the second still takes
    // the occurrence where the server holds it.
    expect(starts(overlay(data, listing(0, 100), [second]))).toEqual([70])
  })
})

describe('a preview held', () => {
  it('is drawn until it is let go, and says when its write was answered', () => {
    const client = new QueryClient()
    const { result } = renderHook(() => usePreviews(), {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client }, children),
    })
    expect(result.current).toEqual([])
    let held: Held = { release: () => {}, answer: () => {} }
    act(() => {
      hold(client, dragged())
      held = hold(client, dragged({ placed: occurrence(70) }))
    })
    expect(result.current.map((item) => item.placed.start)).toEqual([40, 70])
    act(() => held.answer(3))
    expect(result.current.map((item) => item.answered)).toEqual([undefined, 3])
    act(() => held.release())
    expect(result.current.map((item) => item.placed.start)).toEqual([40])
  })
})
