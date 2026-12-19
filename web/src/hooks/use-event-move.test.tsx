// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { i18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Component, Instance } from '@/api/types/events'
import { useEventMove } from './use-event-move'
import { useInstancesQuery } from './use-events'
import { identity } from './use-previews'

const api = vi.hoisted(() => ({
  get: vi.fn(),
  move: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  list: vi.fn(),
}))
const toasts = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}))

// The user's own zone, UTC unless a test sets another.
const user = vi.hoisted(() => ({ zone: '' }))

vi.mock('@/api/events', () => ({ eventsApi: api }))
vi.mock('@mochi/web', async (importOriginal) => {
  const original = await importOriginal<typeof import('@mochi/web')>()
  return {
    ...original,
    toast: toasts,
    useFormat: () => {
      const format = original.useFormat()
      const zone = user.zone || 'UTC'
      return {
        ...format,
        timezone: zone,
        timestampAt: (day: string, minutes: number, own?: string) =>
          original.timestampAt(day, minutes, own || zone),
      }
    },
  }
})

const at = (text: string) => Date.parse(`${text}Z`) / 1000

// The stored event as -/events/get answers it: its version and the
// components Undo writes back.
const components: Component[] = [
  {
    name: 'VEVENT',
    properties: [{ name: 'SUMMARY', params: {}, value: 'Standup' }],
    components: [],
  },
]

function stored(recurring = false) {
  return {
    event: {
      id: 'e1',
      calendar: 'cal1',
      etag: 'v1',
      recurring,
      components,
    },
  }
}

function occurrence(start: number, recurring = false): Instance {
  return {
    event: 'e1',
    calendar: 'cal1',
    colour: '#000',
    readonly: false,
    uid: 'u1',
    component: 'VEVENT',
    summary: 'Standup',
    location: '',
    description: '',
    status: '',
    start,
    finish: start + 3600,
    allday: false,
    recurring,
  }
}

/** A refusal as the server answers one, with the label it names. */
function refused(status: number, label?: string) {
  return Object.assign(new Error('refused'), {
    status,
    data: { error: 'refused', ...(label ? { label } : {}) },
  })
}

/** The one undo the last success toast offered. */
const undo = () => {
  const calls = toasts.success.mock.calls
  const options = calls[calls.length - 1][1] as {
    action: { onClick: () => void }
  }
  options.action.onClick()
}

function mover(
  reveal?: (calendar: string) => void,
  zones = false,
  client = new QueryClient()
) {
  return renderHook(() => useEventMove({ reveal, zones }), {
    wrapper: ({ children }) => (
      <I18nProvider i18n={i18n}>
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      </I18nProvider>
    ),
  }).result
}

/** What the last drag sent to -/events/move. */
const sent = () => api.move.mock.calls[api.move.mock.calls.length - 1][0]

beforeEach(() => {
  for (const mock of [...Object.values(api), ...Object.values(toasts)]) {
    mock.mockReset()
  }
  user.zone = ''
  api.get.mockResolvedValue(stored())
  api.move.mockResolvedValue({
    event: { id: 'e1', etag: 'v2', calendar: 'cal1' },
  })
  api.update.mockImplementation((body: { event: string }) =>
    Promise.resolve({ event: { id: body.event, etag: 'v3', calendar: 'cal1' } })
  )
  api.delete.mockResolvedValue({})
  api.list.mockResolvedValue({ instances: [], truncated: false })
})

describe('useEventMove', () => {
  it('sends a block moved in the grid as a time drop, against the version it read, and puts the event back on Undo', async () => {
    const instance = occurrence(at('2026-09-16T09:00:00'))
    const { current } = mover()
    await act(() =>
      current.toTime(
        instance,
        at('2026-09-16T10:00:00'),
        at('2026-09-16T11:00:00')
      )('all')
    )
    expect(api.get).toHaveBeenCalledWith('e1')
    expect(sent()).toEqual({
      event: 'e1',
      etag: 'v1',
      scope: 'all',
      drop: {
        kind: 'time',
        start: at('2026-09-16T10:00:00'),
        finish: at('2026-09-16T11:00:00'),
      },
      instance,
      zones: false,
      timezone: 'UTC',
    })
    expect(toasts.success).toHaveBeenCalledWith(
      'Event moved',
      expect.objectContaining({ action: expect.anything() })
    )
    await act(async () => {
      undo()
    })
    expect(api.update).toHaveBeenCalledWith({
      event: 'e1',
      etag: 'v2',
      calendar: 'cal1',
      components,
    })
  })

  it('carries the clock reading a block was dropped at, and the scope chosen', async () => {
    const reading = {
      day: '2024-03-10',
      minutes: 150,
      zone: 'America/New_York',
    }
    const { current } = mover()
    await act(() =>
      current.toTime(
        occurrence(at('2024-03-09T07:30:00'), true),
        at('2024-03-10T07:00:00'),
        at('2024-03-10T08:00:00'),
        undefined,
        reading
      )('following')
    )
    expect(sent()).toMatchObject({
      scope: 'following',
      drop: { kind: 'time', reading },
    })
  })

  it('sends a resize, which keeps the start, with no reading', async () => {
    const instance = occurrence(at('2026-09-16T09:00:00'))
    const { current } = mover()
    await act(() =>
      current.toTime(instance, instance.start, at('2026-09-16T11:30:00'))('all')
    )
    expect(sent().drop).toEqual({
      kind: 'time',
      start: instance.start,
      finish: at('2026-09-16T11:30:00'),
    })
  })

  it('sends a chip dropped on another day as a day drop', async () => {
    const { current } = mover()
    await act(() =>
      current.toDay(
        occurrence(at('2026-09-16T09:00:00'), true),
        '2026-09-18'
      )('one')
    )
    expect(sent()).toMatchObject({
      scope: 'one',
      drop: { kind: 'day', day: '2026-09-18' },
    })
  })

  it('sends a block dropped in the all-day band as an all-day drop', async () => {
    const { current } = mover()
    await act(() =>
      current.toAllday(
        occurrence(at('2026-09-16T09:00:00')),
        '2026-09-17'
      )('all')
    )
    expect(sent().drop).toEqual({ kind: 'allday', day: '2026-09-17' })
  })

  it('sends a block dropped on another calendar with that calendar, and shows it again', async () => {
    const reveal = vi.fn()
    const { current } = mover(reveal)
    await act(() =>
      current.toCalendar(occurrence(at('2026-09-16T09:00:00')), 'cal2')('all')
    )
    expect(sent()).toMatchObject({
      drop: { kind: 'calendar' },
      calendar: 'cal2',
    })
    expect(reveal).toHaveBeenCalledWith('cal2')
  })

  it('shows the calendar the event is in again after a move within it', async () => {
    const reveal = vi.fn()
    const { current } = mover(reveal)
    await act(() =>
      current.toDay(occurrence(at('2026-09-16T09:00:00')), '2026-09-17')('all')
    )
    expect(reveal).toHaveBeenCalledWith('cal1')
  })

  it('says whether events are drawn in their own zones, and the zone the user is in', async () => {
    user.zone = 'Asia/Tokyo'
    const { current } = mover(undefined, true)
    await act(() =>
      current.toDay(occurrence(at('2026-09-16T09:00:00')), '2026-09-17')('all')
    )
    expect(sent()).toMatchObject({ zones: true, timezone: 'Asia/Tokyo' })
  })

  it('copies rather than moves with the copy option, and deletes the copy on Undo', async () => {
    api.move.mockResolvedValue({
      event: { id: 'e1', etag: 'v1', calendar: 'cal1' },
      created: { id: 'e2', etag: 'n1', calendar: 'cal1' },
    })
    const { current } = mover()
    await act(() =>
      current.toTime(
        occurrence(at('2026-09-16T09:00:00')),
        at('2026-09-17T09:00:00'),
        at('2026-09-17T10:00:00'),
        { copy: true }
      )('all')
    )
    expect(sent().copy).toBe(true)
    expect(toasts.success).toHaveBeenCalledWith(
      'Event copied',
      expect.anything()
    )
    await act(async () => {
      undo()
    })
    expect(api.delete).toHaveBeenCalledWith('e2', 'n1', undefined)
    expect(api.update).not.toHaveBeenCalled()
  })

  it('deletes only the new series of a copy from one occurrence on, on Undo', async () => {
    api.move.mockResolvedValue({
      event: { id: 'e1', etag: 'v1', calendar: 'cal1' },
      following: { id: 'e2', etag: 'n1', calendar: 'cal1' },
    })
    const { current } = mover()
    await act(() =>
      current.toDay(occurrence(at('2026-09-18T09:00:00'), true), '2026-09-19', {
        copy: true,
      })('following')
    )
    await act(async () => {
      undo()
    })
    expect(api.delete).toHaveBeenCalledWith('e2', 'n1', undefined)
    expect(api.update).not.toHaveBeenCalled()
  })

  it('reverses both halves of "This and following" on Undo', async () => {
    api.move.mockResolvedValue({
      event: { id: 'e1', etag: 'v2', calendar: 'cal1' },
      following: { id: 'e2', etag: 'n1', calendar: 'cal1' },
    })
    const { current } = mover()
    await act(() =>
      current.toTime(
        occurrence(at('2026-09-18T09:00:00'), true),
        at('2026-09-18T10:00:00'),
        at('2026-09-18T11:00:00')
      )('following')
    )
    expect(toasts.success).toHaveBeenCalledWith(
      'Event moved',
      expect.anything()
    )
    await act(async () => {
      undo()
    })
    expect(api.delete).toHaveBeenCalledWith('e2', 'n1', undefined)
    expect(api.update).toHaveBeenCalledWith({
      event: 'e1',
      etag: 'v2',
      calendar: 'cal1',
      components,
    })
  })

  it('takes an occurrence moved alone to another calendar out of it on Undo, and puts its series back', async () => {
    api.move.mockResolvedValue({
      event: { id: 'e1', etag: 'v2', calendar: 'cal1' },
      created: { id: 'e3', etag: 'n3', calendar: 'cal2' },
    })
    const { current } = mover()
    await act(() =>
      current.toCalendar(
        occurrence(at('2026-09-17T09:00:00'), true),
        'cal2'
      )('one')
    )
    await act(async () => {
      undo()
    })
    expect(api.delete).toHaveBeenCalledWith('e3', 'n3', undefined)
    expect(api.update).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'e1', etag: 'v2', components })
    )
  })

  it('says so when Undo fails', async () => {
    api.update.mockRejectedValue(new Error('offline'))
    const { current } = mover()
    await act(() =>
      current.toDay(occurrence(at('2026-09-16T09:00:00')), '2026-09-17')('all')
    )
    await act(async () => {
      undo()
    })
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith('offline'))
  })

  it('says a series cannot be moved that way when the server refuses the move as its rule cannot carry it', async () => {
    api.move.mockRejectedValue(refused(400, 'errors.event_unmovable'))
    const { current } = mover()
    await act(() =>
      current.toDay(
        occurrence(at('2026-09-08T09:00:00'), true),
        '2026-09-09'
      )('all')
    )
    expect(toasts.error).toHaveBeenCalledWith(
      "This series can't be moved that way. Change its repeat in the editor."
    )
    expect(toasts.success).not.toHaveBeenCalled()
  })

  it('says the event changed elsewhere when its version is refused', async () => {
    api.move.mockRejectedValue(refused(412))
    const { current } = mover()
    await act(() =>
      current.toDay(occurrence(at('2026-09-16T09:00:00')), '2026-09-17')('all')
    )
    expect(toasts.error).toHaveBeenCalledWith(
      'This event changed somewhere else.'
    )
  })

  it("says the server's own reason for any other refusal, else that the move or the copy failed", async () => {
    api.move.mockRejectedValueOnce(refused(400, 'errors.invalid_event'))
    api.move.mockRejectedValueOnce({})
    api.move.mockRejectedValueOnce({})
    const { current } = mover()
    const instance = occurrence(at('2026-09-16T09:00:00'))
    await act(() => current.toDay(instance, '2026-09-17')('all'))
    await act(() => current.toDay(instance, '2026-09-17')('all'))
    await act(() =>
      current.toDay(instance, '2026-09-17', { copy: true })('all')
    )
    expect(toasts.error.mock.calls.map((call) => call[0])).toEqual([
      'refused',
      'Failed to move the event',
      'Failed to copy the event',
    ])
  })

  it('writes nothing when the event cannot be read', async () => {
    api.get.mockRejectedValue(new Error('gone'))
    const { current } = mover()
    await act(() =>
      current.toDay(occurrence(at('2026-09-16T09:00:00')), '2026-09-17')('all')
    )
    expect(api.move).not.toHaveBeenCalled()
    expect(toasts.error).toHaveBeenCalledWith('gone')
  })

  it('waits for a move being saved before the next, so the next reads it as saved', async () => {
    let land: (value: unknown) => void = () => {}
    api.move.mockImplementationOnce(
      () => new Promise((resolve) => (land = resolve))
    )
    const { current } = mover()
    const instance = occurrence(at('2026-09-16T09:00:00'))
    let first: Promise<void> = Promise.resolve()
    let second: Promise<void> = Promise.resolve()
    act(() => {
      first = current.toDay(instance, '2026-09-17')('all')
      second = current.toDay(instance, '2026-09-18')('all')
    })
    await waitFor(() => expect(api.move).toHaveBeenCalledTimes(1))
    expect(api.get).toHaveBeenCalledTimes(1)
    api.get.mockResolvedValue({
      event: { ...stored().event, etag: 'v2' },
    })
    await act(async () => {
      land({ event: { id: 'e1', etag: 'v2', calendar: 'cal1' } })
      await Promise.all([first, second])
    })
    expect(api.get).toHaveBeenCalledTimes(2)
    expect(api.move.mock.calls[1][0]).toMatchObject({
      etag: 'v2',
      drop: { kind: 'day', day: '2026-09-18' },
    })
  })
})

describe('useEventMove while the write is made', () => {
  const WEEK = ['2026-09-14T00:00:00', '2026-09-21T00:00:00'] as const
  const NEXT = ['2026-09-21T00:00:00', '2026-09-28T00:00:00'] as const

  // A listing as the range query holds it: its key carries the range and
  // the calendars it hides.
  const listing = (range: readonly [string, string]) =>
    ['instances', at(range[0]), at(range[1]), [], 'UTC'] as const

  // A client holding `instances` as the server listed them for the week,
  // and a server that lists them so when the listing is fetched again.
  function held(
    instances: Instance[],
    range: readonly [string, string] = WEEK
  ) {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const answer = { instances, truncated: false }
    client.setQueryData(listing(range), answer)
    api.list.mockResolvedValue(answer)
    return client
  }

  // A listing the page shows, fetched as the range query fetches it.
  function shows(client: QueryClient, range: readonly [string, string] = WEEK) {
    return renderHook(
      () => useInstancesQuery(at(range[0]), at(range[1]), [], 'UTC'),
      {
        wrapper: ({ children }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      }
    ).result
  }

  type Shown = ReturnType<typeof shows>
  const listed = (result: Shown) => result.current.data?.instances ?? []
  const starts = (result: Shown) => listed(result).map((o) => o.start)

  // A read of the stored event that has not answered yet.
  function pending() {
    let answer: (value: unknown) => void = () => {}
    api.get.mockImplementation(
      () => new Promise((resolve) => (answer = resolve))
    )
    return (value: unknown) => answer(value)
  }

  it('draws a dropped event where it landed before the write answers', async () => {
    const answer = pending()
    const client = held([occurrence(at('2026-09-16T09:00:00'))])
    const week = shows(client)
    const { current } = mover(undefined, false, client)
    let done: Promise<void> = Promise.resolve()
    act(() => {
      done = current.toTime(
        occurrence(at('2026-09-16T09:00:00')),
        at('2026-09-16T10:00:00'),
        at('2026-09-16T11:30:00')
      )('all')
    })
    expect(listed(week).map((o) => [o.start, o.finish, o.readonly])).toEqual([
      [at('2026-09-16T10:00:00'), at('2026-09-16T11:30:00'), false],
    ])
    await waitFor(() => expect(api.get).toHaveBeenCalled())
    answer(stored())
    await act(() => done)
    expect(api.move).toHaveBeenCalled()
  })

  it('draws only the occurrence dragged of a series moved whole, which cannot be dragged until the write settles, the rest where they are', () => {
    pending()
    const days = ['16', '17', '18'].map((day) =>
      occurrence(at(`2026-09-${day}T09:00:00`), true)
    )
    for (const scope of ['all', 'following'] as const) {
      const client = held(days)
      const week = shows(client)
      const { current } = mover(undefined, false, client)
      act(() => {
        void current.toTime(
          days[1],
          at('2026-09-17T14:00:00'),
          at('2026-09-17T15:00:00')
        )(scope)
      })
      expect(listed(week).map((o) => [o.start, o.readonly])).toEqual([
        [days[0].start, false],
        [at('2026-09-17T14:00:00'), true],
        [days[2].start, false],
      ])
      expect(new Set(listed(week).map(identity)).size).toBe(3)
    }
  })

  it('draws one occurrence of a series moved alone as the override of its place, which can be dragged again', () => {
    pending()
    const days = ['16', '17'].map((day) =>
      occurrence(at(`2026-09-${day}T09:00:00`), true)
    )
    const client = held(days)
    const week = shows(client)
    const { current } = mover(undefined, false, client)
    act(() => {
      void current.toTime(
        days[1],
        at('2026-09-17T14:00:00'),
        at('2026-09-17T15:00:00')
      )('one')
    })
    const moved = listed(week)[1]
    expect(moved).toMatchObject({
      start: at('2026-09-17T14:00:00'),
      exception: true,
      occurrence: days[1].start,
      readonly: false,
    })
    expect(identity(moved)).toBe(identity(days[1]))
  })

  it('draws a copy beside the original, which stays', () => {
    pending()
    const original = occurrence(at('2026-09-16T09:00:00'))
    const client = held([original])
    const week = shows(client)
    const { current } = mover(undefined, false, client)
    act(() => {
      void current.toTime(
        original,
        at('2026-09-17T09:00:00'),
        at('2026-09-17T10:00:00'),
        { copy: true }
      )('all')
    })
    expect(listed(week).map((o) => [o.start, o.readonly])).toEqual([
      [original.start, false],
      [at('2026-09-17T09:00:00'), true],
    ])
  })

  it('draws a chip on the day it was dropped on, at the time of day it is drawn at', () => {
    pending()
    user.zone = 'Asia/Tokyo'
    // 09:00 UTC is 18:00 in Tokyo.
    const original = occurrence(at('2026-09-16T09:00:00'))
    const client = held([original])
    const week = shows(client)
    const { current } = mover(undefined, false, client)
    act(() => {
      void current.toDay(original, '2026-09-18')('all')
    })
    expect(starts(week)).toEqual([at('2026-09-18T09:00:00')])
  })

  it('draws a block dropped in the band all day on that day, as many days as it covered', () => {
    pending()
    const original = occurrence(at('2026-09-16T09:00:00'))
    const client = held([original])
    const week = shows(client)
    const { current } = mover(undefined, false, client)
    act(() => {
      void current.toAllday(original, '2026-09-17')('all')
    })
    expect(listed(week)).toEqual([
      expect.objectContaining({
        allday: true,
        date: '2026-09-17',
        start: at('2026-09-17T00:00:00'),
        finish: at('2026-09-18T00:00:00'),
      }),
    ])
  })

  it('draws nothing of a drop on another calendar, which waits for the listing', () => {
    pending()
    const original = occurrence(at('2026-09-16T09:00:00'))
    const client = held([original])
    const week = shows(client)
    const { current } = mover(undefined, false, client)
    act(() => {
      void current.toCalendar(original, 'cal2')('all')
    })
    expect(listed(week)).toEqual([original])
  })

  it('moves the rest of a series once the listing is fetched again after the answer', async () => {
    const days = ['16', '17', '18'].map((day) =>
      occurrence(at(`2026-09-${day}T09:00:00`), true)
    )
    const client = held(days)
    const week = shows(client)
    await waitFor(() => expect(week.current.isFetching).toBe(false))
    // The listing the write's success asks for answers when told to.
    let list: (value: unknown) => void = () => {}
    api.list.mockImplementation(
      () => new Promise((resolve) => (list = resolve))
    )
    const { current } = mover(undefined, false, client)
    let done: Promise<void> = Promise.resolve()
    act(() => {
      done = current.toTime(
        days[1],
        at('2026-09-17T10:00:00'),
        at('2026-09-17T11:00:00')
      )('all')
    })
    await waitFor(() => expect(api.move).toHaveBeenCalled())
    await waitFor(() => expect(week.current.isFetching).toBe(true))
    expect(starts(week)).toEqual([
      days[0].start,
      at('2026-09-17T10:00:00'),
      days[2].start,
    ])
    const later = days.map((o) => ({
      ...o,
      start: o.start + 3600,
      finish: o.finish + 3600,
    }))
    await act(async () => {
      list({ instances: later, truncated: false })
      await done
    })
    expect(starts(week)).toEqual(later.map((o) => o.start))
    expect(new Set(listed(week).map(identity)).size).toBe(3)
  })

  it('keeps the preview over a listing fetched again while the write is out', async () => {
    pending()
    const client = held([occurrence(at('2026-09-16T09:00:00'))])
    const week = shows(client)
    await waitFor(() => expect(week.current.isFetching).toBe(false))
    const { current } = mover(undefined, false, client)
    act(() => {
      void current.toTime(
        occurrence(at('2026-09-16T09:00:00')),
        at('2026-09-16T10:00:00'),
        at('2026-09-16T11:00:00')
      )('all')
    })
    // Another move's success or a calendar refresh fetches the listing
    // again, and the server still lists the event where it was.
    const calls = api.list.mock.calls.length
    await act(() => client.invalidateQueries({ queryKey: ['instances'] }))
    expect(api.list.mock.calls.length).toBeGreaterThan(calls)
    expect(starts(week)).toEqual([at('2026-09-16T10:00:00')])
  })

  it('keeps the preview after the write until the listing holds the move', async () => {
    const client = held([occurrence(at('2026-09-16T09:00:00'))])
    const week = shows(client)
    await waitFor(() => expect(week.current.isFetching).toBe(false))
    // The listing the write's success asks for answers when told to.
    let list: (value: unknown) => void = () => {}
    api.list.mockImplementation(
      () => new Promise((resolve) => (list = resolve))
    )
    const { current } = mover(undefined, false, client)
    let done: Promise<void> = Promise.resolve()
    act(() => {
      done = current.toTime(
        occurrence(at('2026-09-16T09:00:00')),
        at('2026-09-16T10:00:00'),
        at('2026-09-16T11:00:00')
      )('all')
    })
    await waitFor(() => expect(api.move).toHaveBeenCalled())
    await waitFor(() => expect(week.current.isFetching).toBe(true))
    expect(starts(week)).toEqual([at('2026-09-16T10:00:00')])
    await act(async () => {
      list({
        instances: [occurrence(at('2026-09-16T10:00:00'))],
        truncated: false,
      })
      await done
    })
    expect(starts(week)).toEqual([at('2026-09-16T10:00:00')])
  })

  it('lets a listing on its first fetch finish when a move is drawn over it', async () => {
    pending()
    const client = held([occurrence(at('2026-09-18T09:00:00'))])
    // The next week, paged to by the drag, is still on its first fetch.
    let list: (value: unknown) => void = () => {}
    api.list.mockImplementation(
      () => new Promise((resolve) => (list = resolve))
    )
    const next = shows(client, NEXT)
    await waitFor(() => expect(api.list).toHaveBeenCalled())
    const { current } = mover(undefined, false, client)
    act(() => {
      void current.toDay(
        occurrence(at('2026-09-18T09:00:00')),
        '2026-09-22'
      )('all')
    })
    const other = { ...occurrence(at('2026-09-24T09:00:00')), event: 'e9' }
    await act(async () => {
      list({ instances: [other], truncated: false })
    })
    await waitFor(() =>
      expect(starts(next)).toEqual([at('2026-09-22T09:00:00'), other.start])
    )
  })

  it('keeps the preview over a listing on its first fetch when the write lands until it is fetched again', async () => {
    const client = held([occurrence(at('2026-09-18T09:00:00'))])
    // The next week, paged to by the drag, is still on its first fetch, which
    // the server answers as it was before the write.
    const answers: ((value: unknown) => void)[] = []
    api.list.mockImplementation(
      () => new Promise((resolve) => answers.push(resolve))
    )
    const next = shows(client, NEXT)
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(1))
    const { current } = mover(undefined, false, client)
    let done: Promise<void> = Promise.resolve()
    act(() => {
      done = current.toDay(
        occurrence(at('2026-09-18T09:00:00')),
        '2026-09-22'
      )('all')
    })
    await waitFor(() => expect(api.move).toHaveBeenCalled())
    const other = { ...occurrence(at('2026-09-24T09:00:00')), event: 'e9' }
    await act(async () => {
      answers[0]({ instances: [other], truncated: false })
    })
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2))
    expect(starts(next)).not.toEqual([other.start])
    await act(async () => {
      answers[1]({
        instances: [occurrence(at('2026-09-22T09:00:00')), other],
        truncated: false,
      })
      await done
    })
    expect(starts(next)).toEqual([at('2026-09-22T09:00:00'), other.start])
  })

  describe('when the write fails', () => {
    const start = at('2026-09-16T09:00:00')

    // A move whose write fails, over the week's listing once it has loaded:
    // the listing as it shows the preview, and once the move has settled.
    async function failed(client: QueryClient, offline = false) {
      api.move.mockRejectedValue(new Error('offline'))
      const week = shows(client)
      await waitFor(() => expect(week.current.isFetching).toBe(false))
      if (offline) api.list.mockRejectedValue(new Error('offline'))
      const refetch = vi.spyOn(client, 'invalidateQueries')
      const { current } = mover(undefined, false, client)
      let done: Promise<void> = Promise.resolve()
      act(() => {
        done = current.toTime(
          occurrence(start),
          at('2026-09-16T10:00:00'),
          at('2026-09-16T11:00:00')
        )('all')
      })
      const drawn = starts(week)
      await act(() => done)
      await waitFor(() => expect(week.current.isFetching).toBe(false))
      return { week, drawn, refetch }
    }

    it('takes the preview back to where the event was, and fetches the listings again', async () => {
      const { week, drawn, refetch } = await failed(held([occurrence(start)]))
      expect(drawn).toEqual([at('2026-09-16T10:00:00')])
      expect(refetch).toHaveBeenCalledWith({ queryKey: ['instances'] })
      expect(toasts.error).toHaveBeenCalledWith('offline')
      expect(starts(week)).toEqual([start])
    })

    it('takes the preview back when the listings cannot be fetched again either', async () => {
      const { week, drawn } = await failed(held([occurrence(start)]), true)
      expect(drawn).toEqual([at('2026-09-16T10:00:00')])
      expect(week.current.isError).toBe(true)
      expect(starts(week)).toEqual([start])
    })

    it('draws only where a second drag, made from where the first drew it, put the event while that write is out', async () => {
      for (const recurring of [false, true]) {
        const scope = recurring ? 'one' : 'all'
        api.move.mockReset()
        let refuse: (error: unknown) => void = () => {}
        api.move.mockImplementationOnce(
          () => new Promise((_, reject) => (refuse = reject))
        )
        let land: (value: unknown) => void = () => {}
        api.move.mockImplementationOnce(
          () => new Promise((resolve) => (land = resolve))
        )
        const original = occurrence(start, recurring)
        const client = held([original])
        const week = shows(client)
        await waitFor(() => expect(week.current.isFetching).toBe(false))
        const { current } = mover(undefined, false, client)
        let one: Promise<void> = Promise.resolve()
        let two: Promise<void> = Promise.resolve()
        act(() => {
          one = current.toTime(
            original,
            at('2026-09-16T10:00:00'),
            at('2026-09-16T11:00:00')
          )(scope)
        })
        await waitFor(() => expect(api.move).toHaveBeenCalledTimes(1))
        const moved = listed(week).find(
          (o) => o.start === at('2026-09-16T10:00:00')
        )!
        act(() => {
          two = current.toTime(
            moved,
            at('2026-09-16T12:00:00'),
            at('2026-09-16T13:00:00')
          )(scope)
        })
        await act(async () => {
          refuse(new Error('down'))
          await one
        })
        await waitFor(() => expect(api.move).toHaveBeenCalledTimes(2))
        await waitFor(() => expect(week.current.isFetching).toBe(false))
        expect(starts(week)).toEqual([at('2026-09-16T12:00:00')])
        // The second drag names the occurrence as the first drew it.
        expect(api.move.mock.calls[1][0].instance).toMatchObject({
          start: at('2026-09-16T10:00:00'),
          ...(recurring ? { exception: true, occurrence: start } : {}),
        })
        await act(async () => {
          land({ event: { id: 'e1', etag: 'v2', calendar: 'cal1' } })
          await two
        })
      }
    })
  })
})
