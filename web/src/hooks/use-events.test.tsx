// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Instance } from '@/api/types/events'
import {
  useBoundsQuery,
  useDeleteEventMutation,
  useImportEventsMutation,
  useInstancePages,
  useInstancesQuery,
  useUpdateEventMutation,
} from './use-events'
import { hold } from './use-previews'

// How many times a listing has been drawn with the previews over it.
const drawing = vi.hoisted(() => ({ overlays: 0 }))
vi.mock('./use-previews', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./use-previews')>()
  return {
    ...actual,
    overlay: (...args: Parameters<typeof actual.overlay>) => {
      drawing.overlays++
      return actual.overlay(...args)
    },
  }
})

const api = vi.hoisted(() => ({
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  split: vi.fn(),
  list: vi.fn(),
  bounds: vi.fn(),
}))

const calendars = vi.hoisted(() => ({ import: vi.fn() }))

vi.mock('@/api/events', () => ({ eventsApi: api }))
vi.mock('@/api/calendars', () => ({ calendarsApi: calendars }))

function setup() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  // Cached queries as a page holds them: two events, the instances, the bounds.
  queryClient.setQueryData(['event', 'e1'], { event: { id: 'e1' } })
  queryClient.setQueryData(['event', 'e2'], { event: { id: 'e2' } })
  queryClient.setQueryData(['instances', 0, 1, 'c1', 'UTC'], { instances: [] })
  queryClient.setQueryData(['bounds'], { start: 0, finish: 1 })
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  const invalidated = (key: readonly unknown[]) =>
    queryClient.getQueryState(key)?.isInvalidated ?? false
  return { queryClient, wrapper, invalidated }
}

describe('event mutations', () => {
  beforeEach(() => {
    api.delete.mockReset().mockResolvedValue({})
    api.update.mockReset().mockResolvedValue({ event: { id: 'e1' } })
  })

  it('leaves the deleted event out of the refresh, so nothing fetches it again', async () => {
    const { wrapper, invalidated } = setup()
    const { result } = renderHook(() => useDeleteEventMutation(), { wrapper })
    await act(async () => {
      await result.current.mutateAsync({ event: 'e1', etag: '"1"' })
    })
    expect(api.delete).toHaveBeenCalledWith('e1', '"1"', undefined)
    expect(invalidated(['event', 'e1'])).toBe(false)
    expect(invalidated(['event', 'e2'])).toBe(true)
    expect(invalidated(['instances', 0, 1, 'c1', 'UTC'])).toBe(true)
    expect(invalidated(['bounds'])).toBe(true)
  })

  it('refreshes a series one occurrence was deleted from, and holds it as answered', async () => {
    const series = { id: 'e1', etag: '"2"' }
    api.delete.mockResolvedValue({ event: series })
    const { queryClient, wrapper, invalidated } = setup()
    const { result } = renderHook(() => useDeleteEventMutation(), { wrapper })
    const scope = {
      scope: 'one' as const,
      occurrence: 1790337600,
      timezone: 'UTC',
    }
    await act(async () => {
      await result.current.mutateAsync({ event: 'e1', etag: '"1"', scope })
    })
    expect(api.delete).toHaveBeenCalledWith('e1', '"1"', scope)
    expect(invalidated(['event', 'e1'])).toBe(true)
    expect(queryClient.getQueryData(['event', 'e1'])).toEqual({
      event: series,
    })
  })

  it('refreshes an updated event, which still exists', async () => {
    const { wrapper, invalidated } = setup()
    const { result } = renderHook(() => useUpdateEventMutation(), { wrapper })
    await act(async () => {
      await result.current.mutateAsync({
        event: 'e1',
        etag: '"1"',
        components: [],
      })
    })
    expect(invalidated(['event', 'e1'])).toBe(true)
    expect(invalidated(['event', 'e2'])).toBe(true)
  })

  it('fetches again a listing on its first fetch, which may have been answered before the write', async () => {
    const answers: ((value: unknown) => void)[] = []
    api.list
      .mockReset()
      .mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
    const { wrapper } = setup()
    const { result: listing } = renderHook(
      () => useInstancesQuery(0, 100, [], 'UTC'),
      { wrapper }
    )
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(1))
    const { result } = renderHook(() => useUpdateEventMutation(), { wrapper })
    await act(async () => {
      await result.current.mutateAsync({
        event: 'e1',
        etag: '"1"',
        components: [],
      })
    })
    expect(api.list).toHaveBeenCalledTimes(2)
    await act(async () => {
      answers[0]({ instances: [{ event: 'e1', start: 10, finish: 20 }] })
      answers[1]({ instances: [{ event: 'e1', start: 30, finish: 40 }] })
    })
    await waitFor(() => expect(listing.current.isFetching).toBe(false))
    expect(listing.current.data?.instances.map((item) => item.start)).toEqual([
      30,
    ])
  })

  it('fetches again a listing on its first fetch once an import ends', async () => {
    api.list.mockReset().mockImplementation(() => new Promise(() => {}))
    calendars.import.mockReset().mockResolvedValue({
      imported: 1,
      skipped: 0,
      failed: 0,
      offset: 1,
      total: 1,
      finished: true,
    })
    const { wrapper } = setup()
    renderHook(() => useInstancesQuery(0, 100, [], 'UTC'), { wrapper })
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(1))
    const { result } = renderHook(() => useImportEventsMutation(), { wrapper })
    await act(async () => {
      await result.current.mutateAsync({
        calendar: 'c1',
        file: new File([''], 'events.ics'),
        progress: () => {},
      })
    })
    expect(api.list).toHaveBeenCalledTimes(2)
  })
})

describe('the list view pages', () => {
  const pages = [
    { start: 0, finish: 100 },
    { start: 100, finish: 200 },
  ]
  // An overnight occurrence from 90 to 110 overlaps both pages, and each
  // answers it.
  const across = { event: 'e1', start: 90, finish: 110 }

  beforeEach(() => {
    api.list.mockReset()
  })

  it('lists an occurrence crossing from one page into the next once', async () => {
    api.list.mockImplementation((start: number) =>
      Promise.resolve({
        instances:
          start === 0
            ? [{ event: 'e0', start: 10, finish: 20 }, across]
            : [across, { event: 'e2', start: 150, finish: 160 }],
      })
    )
    const { wrapper } = setup()
    const { result } = renderHook(
      () => useInstancePages(pages, ['c1'], 'UTC'),
      { wrapper }
    )
    await waitFor(() => expect(result.current.pending).toBe(false))
    expect(result.current.instances.map((item) => item.event)).toEqual([
      'e0',
      'e1',
      'e2',
    ])
    expect(result.current.failed).toBe(false)
  })

  it('lists an override moved onto the start of another occurrence beside it', async () => {
    // The occurrence at 50 moved by "This event" onto the next one's start.
    api.list.mockImplementation((start: number) =>
      Promise.resolve({
        instances:
          start === 0
            ? [
                { event: 'e1', start: 60, finish: 70 },
                { event: 'e1', start: 60, finish: 70, occurrence: 50 },
              ]
            : [],
      })
    )
    const { wrapper } = setup()
    const { result } = renderHook(
      () => useInstancePages(pages, ['c1'], 'UTC'),
      { wrapper }
    )
    await waitFor(() => expect(result.current.pending).toBe(false))
    expect(
      result.current.instances.map((item) => item.occurrence ?? item.start)
    ).toEqual([60, 50])
  })

  it('says a page failed, and asks again for that page alone', async () => {
    api.list.mockImplementation((start: number) =>
      start === 0
        ? Promise.resolve({ instances: [] })
        : Promise.reject(new Error('down'))
    )
    const { wrapper } = setup()
    const { result } = renderHook(
      () => useInstancePages(pages, ['c1'], 'UTC'),
      { wrapper }
    )
    await waitFor(() => expect(result.current.failed).toBe(true))
    expect(api.list).toHaveBeenCalledTimes(2)
    api.list.mockResolvedValue({ instances: [] })
    act(() => result.current.retry())
    await waitFor(() => expect(result.current.failed).toBe(false))
    expect(api.list).toHaveBeenCalledTimes(3)
    expect(api.list.mock.calls[2][0]).toBe(100)
  })

  it('draws a move still being written on the page it lands in, until it is let go', async () => {
    api.list.mockImplementation((start: number) =>
      Promise.resolve({
        instances: start === 0 ? [{ event: 'e0', start: 10, finish: 20 }] : [],
      })
    )
    const { queryClient, wrapper } = setup()
    const { result } = renderHook(
      () => useInstancePages(pages, ['c1'], 'UTC'),
      { wrapper }
    )
    await waitFor(() => expect(result.current.pending).toBe(false))
    const moved = {
      event: 'e0',
      calendar: 'c2',
      start: 150,
      finish: 160,
    } as Instance
    let release = () => {}
    act(() => {
      release = hold(queryClient, {
        sources: [{ event: 'e0', start: 10, finish: 20 } as Instance],
        placed: moved,
      }).release
    })
    expect(
      result.current.instances.map((item) => [item.event, item.start])
    ).toEqual([['e0', 150]])
    act(() => release())
    expect(
      result.current.instances.map((item) => [item.event, item.start])
    ).toEqual([['e0', 10]])
  })

  it('draws the pages again only when the pages, the calendars or the moves change, not on every render', async () => {
    api.list.mockResolvedValue({
      instances: [{ event: 'e0', start: 10, finish: 20 }],
    })
    const { wrapper } = setup()
    const { result, rerender } = renderHook(
      ({ hidden }: { hidden: string[] }) =>
        useInstancePages(pages, hidden, 'UTC'),
      { wrapper, initialProps: { hidden: ['c1'] } }
    )
    await waitFor(() => expect(result.current.pending).toBe(false))
    const drawn = drawing.overlays
    // The same calendars, in a new list, as a page passes them.
    rerender({ hidden: ['c1'] })
    rerender({ hidden: ['c1'] })
    expect(drawing.overlays).toBe(drawn)
    expect(result.current.instances.map((item) => item.start)).toEqual([10])
  })

  it('draws only the occurrence dragged on pages fetched after the drop, the rest of its series where it is', async () => {
    // A daily series whose occurrence at 90 was dragged to 120, into the
    // second page, which is fetched after the drop.
    const daily = (start: number) =>
      ({ event: 'e0', calendar: 'c2', start, finish: start + 5 }) as Instance
    api.list.mockImplementation((start: number) =>
      Promise.resolve({
        instances: (start === 0 ? [10, 50, 90] : [130, 170]).map(daily),
      })
    )
    const { queryClient, wrapper } = setup()
    act(() => {
      hold(queryClient, {
        sources: [daily(90)],
        placed: { ...daily(120), key: 'e0:90:moved' },
      })
    })
    const { result } = renderHook(
      () => useInstancePages(pages, ['c1'], 'UTC'),
      { wrapper }
    )
    await waitFor(() => expect(result.current.pending).toBe(false))
    expect(result.current.instances.map((item) => item.start)).toEqual([
      10, 50, 120, 130, 170,
    ])
  })

  describe('a page the server cut', () => {
    const DAY = 86400
    const WEEK = 7 * DAY
    const event = (name: string, start: number) => ({
      event: name,
      start,
      finish: start + 3600,
    })

    it('is asked for again in halves while a half is cut at the listing limit, and lists what the halves answer', async () => {
      // Four weeks: the whole answer and its second half are cut, and the
      // event crossing into the fourth week comes back from both quarters.
      const night = {
        event: 'd',
        start: 3 * WEEK - 3600,
        finish: 3 * WEEK + 3600,
      }
      const answers: Record<
        string,
        { instances: unknown[]; truncated: boolean; full?: boolean }
      > = {
        [`0:${4 * WEEK}`]: {
          instances: [event('a', 0)],
          truncated: true,
          full: true,
        },
        [`0:${2 * WEEK}`]: {
          instances: [event('a', 0), event('b', WEEK)],
          truncated: false,
        },
        [`${2 * WEEK}:${4 * WEEK}`]: {
          instances: [event('c', 2 * WEEK)],
          truncated: true,
          full: true,
        },
        [`${2 * WEEK}:${3 * WEEK}`]: {
          instances: [event('c', 2 * WEEK), night],
          truncated: false,
        },
        [`${3 * WEEK}:${4 * WEEK}`]: {
          instances: [night, event('e', 3 * WEEK + 7200)],
          truncated: false,
        },
      }
      api.list.mockImplementation((start: number, finish: number) =>
        Promise.resolve(answers[`${start}:${finish}`])
      )
      const { wrapper } = setup()
      const { result } = renderHook(
        () =>
          useInstancePages([{ start: 0, finish: 4 * WEEK }], ['c1'], 'UTC'),
        { wrapper }
      )
      await waitFor(() => expect(result.current.pending).toBe(false))
      expect(result.current.instances.map((item) => item.event)).toEqual([
        'a',
        'b',
        'c',
        'd',
        'e',
      ])
      expect(result.current.truncated).toBe(false)
      expect(
        api.list.mock.calls.map(([start, finish]) => [start, finish])
      ).toEqual([
        [0, 4 * WEEK],
        [0, 2 * WEEK],
        [2 * WEEK, 4 * WEEK],
        [2 * WEEK, 3 * WEEK],
        [3 * WEEK, 4 * WEEK],
      ])
    })

    it('is halved no further than a day, and still says it was cut', async () => {
      // As many events a day as one listing holds: cut at the limit
      // however short the range.
      api.list.mockImplementation((start: number) =>
        Promise.resolve({
          instances: [event(`at${start}`, start)],
          truncated: true,
          full: true,
        })
      )
      const { wrapper } = setup()
      const { result } = renderHook(
        () => useInstancePages([{ start: 0, finish: 2 * DAY }], ['c1'], 'UTC'),
        { wrapper }
      )
      await waitFor(() => expect(result.current.pending).toBe(false))
      expect(
        api.list.mock.calls.map(([start, finish]) => [start, finish])
      ).toEqual([
        [0, 2 * DAY],
        [0, DAY],
        [DAY, 2 * DAY],
      ])
      expect(result.current.instances.map((item) => item.start)).toEqual([
        0,
        DAY,
      ])
      expect(result.current.truncated).toBe(true)
    })

    it('is halved while a series is cut at its share, until a range holds the series whole', async () => {
      // A series whose share of a range is cut past twelve days, as one
      // repeating every four hours is: a quarter is halved to eleven and a
      // half days, which list it whole.
      api.list.mockImplementation((start: number, finish: number) =>
        Promise.resolve(
          finish - start > 12 * DAY
            ? { instances: [event('cut', start)], truncated: true, full: false }
            : {
                instances: [event(`at${start}`, start)],
                truncated: false,
              }
        )
      )
      const { wrapper } = setup()
      const { result } = renderHook(
        () => useInstancePages([{ start: 0, finish: 92 * DAY }], ['c1'], 'UTC'),
        { wrapper }
      )
      await waitFor(() => expect(result.current.pending).toBe(false))
      expect(api.list).toHaveBeenCalledTimes(15)
      expect(result.current.instances.map((item) => item.start)).toEqual(
        Array.from({ length: 8 }, (_, n) => (n * 23 * DAY) / 2)
      )
      expect(result.current.truncated).toBe(false)
    })

    it('is halved below a week only while it is cut at the listing limit, not at a series share', async () => {
      // A series too dense for any range's share, as one repeating every
      // minute is: every answer is cut, however short the range, though
      // none at the listing's limit. A quarter goes to sixteen parts of
      // five and three quarter days, and no shorter.
      api.list.mockImplementation((start: number) =>
        Promise.resolve({
          instances: [event(`at${start}`, start)],
          truncated: true,
          full: false,
        })
      )
      const { wrapper } = setup()
      const { result } = renderHook(
        () => useInstancePages([{ start: 0, finish: 92 * DAY }], ['c1'], 'UTC'),
        { wrapper }
      )
      await waitFor(() => expect(result.current.pending).toBe(false))
      expect(api.list).toHaveBeenCalledTimes(31)
      const spans = api.list.mock.calls.map(
        ([start, finish]) => (finish as number) - (start as number)
      )
      expect(Math.min(...spans)).toBe((92 * DAY) / 16)
      expect(result.current.instances).toHaveLength(16)
      expect(result.current.truncated).toBe(true)
    })

    it('asks for no more than four of its parts at once', async () => {
      // Thirty-two days cut at the limit down to single days: sixty-three
      // requests, each answered a moment after it is asked.
      let running = 0
      let most = 0
      api.list.mockImplementation((start: number) => {
        running++
        most = Math.max(most, running)
        return new Promise((resolve) =>
          setTimeout(() => {
            running--
            resolve({
              instances: [event(`at${start}`, start)],
              truncated: true,
              full: true,
            })
          }, 1)
        )
      })
      const { wrapper } = setup()
      const { result } = renderHook(
        () => useInstancePages([{ start: 0, finish: 32 * DAY }], ['c1'], 'UTC'),
        { wrapper }
      )
      await waitFor(() => expect(result.current.pending).toBe(false), {
        timeout: 5000,
      })
      expect(api.list).toHaveBeenCalledTimes(63)
      expect(most).toBe(4)
      expect(result.current.instances).toHaveLength(32)
    })
  })
})

describe('range queries', () => {
  beforeEach(() => {
    api.list.mockReset().mockResolvedValue({ instances: [] })
    api.bounds.mockReset().mockResolvedValue({ first: 0, last: 0 })
  })

  it('names the hidden calendars, the same set in any order', async () => {
    const { wrapper } = setup()
    renderHook(() => useInstancesQuery(10, 20, ['b', 'a'], 'UTC'), {
      wrapper,
    })
    await waitFor(() =>
      expect(api.list).toHaveBeenCalledWith(10, 20, ['a', 'b'], 'UTC')
    )
  })

  it('asks for every calendar when none is hidden', async () => {
    const { wrapper } = setup()
    renderHook(() => useInstancesQuery(10, 20, [], 'UTC'), { wrapper })
    await waitFor(() =>
      expect(api.list).toHaveBeenCalledWith(10, 20, [], 'UTC')
    )
  })

  it('waits until the page says it may ask', async () => {
    const { wrapper } = setup()
    renderHook(() => useInstancesQuery(10, 20, [], 'UTC', false), {
      wrapper,
    })
    renderHook(() => useBoundsQuery([], false), { wrapper })
    renderHook(
      () => useInstancePages([{ start: 10, finish: 20 }], [], 'UTC', false),
      {
        wrapper,
      }
    )
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(api.list).not.toHaveBeenCalled()
    expect(api.bounds).not.toHaveBeenCalled()
  })

  it('gives the list view and its bounds the hidden calendars too', async () => {
    const { wrapper } = setup()
    renderHook(() => useBoundsQuery(['b', 'a']), { wrapper })
    renderHook(
      () => useInstancePages([{ start: 10, finish: 20 }], ['b'], 'UTC'),
      {
        wrapper,
      }
    )
    await waitFor(() => expect(api.bounds).toHaveBeenCalledWith(['a', 'b']))
    await waitFor(() =>
      expect(api.list).toHaveBeenCalledWith(10, 20, ['b'], 'UTC')
    )
  })
})
