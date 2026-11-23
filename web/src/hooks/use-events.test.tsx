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
    expect(api.delete).toHaveBeenCalledWith('e1', '"1"')
    expect(invalidated(['event', 'e1'])).toBe(false)
    expect(invalidated(['event', 'e2'])).toBe(true)
    expect(invalidated(['instances', 0, 1, 'c1', 'UTC'])).toBe(true)
    expect(invalidated(['bounds'])).toBe(true)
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
        covers: (item) => item.event === 'e0',
        placed: [moved],
      })
    })
    expect(
      result.current.instances.map((item) => [item.event, item.start])
    ).toEqual([['e0', 150]])
    act(() => release())
    expect(
      result.current.instances.map((item) => [item.event, item.start])
    ).toEqual([['e0', 10]])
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
