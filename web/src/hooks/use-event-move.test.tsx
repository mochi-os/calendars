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
import {
  deletedOccurrence,
  draftComponent,
  editedComponents,
  emptyRepeat,
  propertyInstant,
  propertyValue,
  type EventDraft,
} from '@/lib/ical'
import { leavesSeries, useEventMove } from './use-event-move'
import { useInstancesQuery } from './use-events'
import { identity } from './use-previews'

const ZONE = 'UTC'

const api = vi.hoisted(() => ({
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  split: vi.fn(),
  list: vi.fn(),
}))
const toasts = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}))

// The user's own zone, when a test needs one other than the browser's.
const user = vi.hoisted(() => ({ zone: '' }))

vi.mock('@/api/events', () => ({ eventsApi: api }))
vi.mock('@mochi/web', async (importOriginal) => {
  const original = await importOriginal<typeof import('@mochi/web')>()
  return {
    ...original,
    toast: toasts,
    useFormat: () => {
      const format = original.useFormat()
      return user.zone ? { ...format, timezone: user.zone } : format
    },
  }
})

function draft(overrides: Partial<EventDraft> = {}): EventDraft {
  return {
    title: 'Standup',
    calendar: 'cal1',
    allday: false,
    start: '2026-09-16',
    startTime: 9 * 60,
    finish: '2026-09-16',
    finishTime: 10 * 60,
    zone: { start: ZONE, finish: ZONE },
    location: '',
    description: '',
    original: '',
    repeat: emptyRepeat(),
    reminders: [],
    ...overrides,
  }
}

const at = (value: string) =>
  propertyInstant({ name: 'DTSTART', params: { TZID: [ZONE] }, value }, ZONE)!
    .seconds

const daily = { ...emptyRepeat(), frequency: 'daily' as const }

function stored(components: Component[], recurring: boolean) {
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

function occurrence(start: number, recurring: boolean): Instance {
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

beforeEach(() => {
  for (const mock of [...Object.values(api), ...Object.values(toasts)]) {
    mock.mockReset()
  }
  user.zone = ''
  api.update.mockImplementation((body: { event: string }) =>
    Promise.resolve({ event: { id: body.event, etag: 'v2', calendar: 'cal1' } })
  )
  api.create.mockResolvedValue({ event: { id: 'e2', etag: 'n1' } })
  api.delete.mockResolvedValue({})
  api.split.mockResolvedValue({
    event: { id: 'e1', etag: 'v2' },
    following: { id: 'e2', etag: 'n1' },
  })
})

describe('useEventMove', () => {
  it('moves a one-off event to a new time, and puts it back on Undo', async () => {
    const single = draftComponent(draft())
    api.get.mockResolvedValue(stored([single], false))
    const { current } = mover()
    await act(() =>
      current.toTime(
        occurrence(at('20260916T090000'), false),
        at('20260916T100000'),
        at('20260916T110000')
      )('all')
    )
    const written = api.update.mock.calls[0][0]
    expect(written.event).toBe('e1')
    expect(written.etag).toBe('v1')
    expect(propertyValue(written.components[0], 'DTSTART')).toBe(
      '20260916T100000'
    )
    expect(toasts.success).toHaveBeenCalledWith(
      'Event moved',
      expect.objectContaining({ action: expect.anything() })
    )
    await act(async () => {
      undo()
    })
    const restored = api.update.mock.calls[1][0]
    expect(restored.etag).toBe('v2')
    expect(restored.components).toEqual([single])
  })

  it('moves one occurrence of a series as an override', async () => {
    const series = draftComponent(draft({ repeat: daily }))
    api.get.mockResolvedValue(stored([series], true))
    const { current } = mover()
    await act(() =>
      current.toTime(
        occurrence(at('20260917T090000'), true),
        at('20260917T140000'),
        at('20260917T150000')
      )('one')
    )
    const written = api.update.mock.calls[0][0]
    expect(written.components).toHaveLength(2)
    expect(propertyValue(written.components[1], 'RECURRENCE-ID')).toBe(
      '20260917T090000'
    )
    expect(propertyValue(written.components[1], 'DTSTART')).toBe(
      '20260917T140000'
    )
  })

  it('cuts a series for "This and following", and reverses both halves on Undo', async () => {
    const series = draftComponent(draft({ repeat: daily }))
    api.get.mockResolvedValue(stored([series], true))
    const { current } = mover()
    await act(() =>
      current.toTime(
        occurrence(at('20260918T090000'), true),
        at('20260918T100000'),
        at('20260918T110000')
      )('following')
    )
    expect(api.update).not.toHaveBeenCalled()
    const split = api.split.mock.calls[0][0]
    expect(split.event).toBe('e1')
    expect(split.start).toBe(at('20260918T090000'))
    expect(propertyValue(split.components[0], 'RRULE')).toBe(
      'FREQ=DAILY;UNTIL=20260918T085959Z'
    )
    expect(propertyValue(split.following[0], 'DTSTART')).toBe('20260918T100000')
    expect(propertyValue(split.following[0], 'RRULE')).toBe('FREQ=DAILY')
    await act(async () => {
      undo()
    })
    expect(api.delete).toHaveBeenCalledWith('e2', 'n1')
    expect(api.update.mock.calls[0][0]).toMatchObject({
      event: 'e1',
      etag: 'v2',
      components: [series],
    })
  })

  it('shifts a whole series by as much as the occurrence moved, keeping its first day', async () => {
    const series = draftComponent(draft({ repeat: daily }))
    api.get.mockResolvedValue(stored([series], true))
    const { current } = mover()
    // The third occurrence dragged an hour later: the series still begins
    // on the 16th, now at 10:00.
    await act(() =>
      current.toTime(
        occurrence(at('20260918T090000'), true),
        at('20260918T100000'),
        at('20260918T110000')
      )('all')
    )
    const written = api.update.mock.calls[0][0]
    expect(propertyValue(written.components[0], 'DTSTART')).toBe(
      '20260916T100000'
    )
    expect(propertyValue(written.components[0], 'DTEND')).toBe(
      '20260916T110000'
    )
  })

  it('shifts a whole series by the days and time of day it moved, across a change of clocks', async () => {
    const BERLIN = 'Europe/Berlin'
    user.zone = BERLIN
    const berlin = (value: string) =>
      propertyInstant(
        { name: 'DTSTART', params: { TZID: [BERLIN] }, value },
        BERLIN
      )!.seconds
    const series = draftComponent(
      draft({
        start: '2026-03-20',
        finish: '2026-03-20',
        zone: { start: BERLIN, finish: BERLIN },
        repeat: daily,
      })
    )
    api.get.mockResolvedValue(stored([series], true))
    const { current } = mover()
    // Saturday's occurrence dropped on Sunday at the same time, over the
    // spring change: 23 hours later.
    const saturday = {
      ...occurrence(berlin('20260328T090000'), true),
      zone: { start: BERLIN, finish: BERLIN },
    }
    await act(() =>
      current.toTime(
        saturday,
        berlin('20260329T090000'),
        berlin('20260329T100000')
      )('all')
    )
    const written = api.update.mock.calls[0][0]
    expect(propertyValue(written.components[0], 'DTSTART')).toBe(
      '20260321T090000'
    )
    expect(propertyValue(written.components[0], 'DTEND')).toBe(
      '20260321T100000'
    )
  })

  it('treats "This and following" on the first occurrence as the whole series', async () => {
    const series = draftComponent(draft({ repeat: daily }))
    api.get.mockResolvedValue(stored([series], true))
    const { current } = mover()
    await act(() =>
      current.toTime(
        occurrence(at('20260916T090000'), true),
        at('20260916T100000'),
        at('20260916T110000')
      )('following')
    )
    expect(api.split).not.toHaveBeenCalled()
    const written = api.update.mock.calls[0][0]
    expect(propertyValue(written.components[0], 'DTSTART')).toBe(
      '20260916T100000'
    )
    expect(propertyValue(written.components[0], 'RRULE')).toBe('FREQ=DAILY')
  })

  it('copies rather than moves with the copy option, and deletes the copy on Undo', async () => {
    const single = draftComponent(draft())
    api.get.mockResolvedValue(stored([single], false))
    const { current } = mover()
    await act(() =>
      current.toTime(
        occurrence(at('20260916T090000'), false),
        at('20260917T090000'),
        at('20260917T100000'),
        { copy: true }
      )('all')
    )
    expect(api.update).not.toHaveBeenCalled()
    const created = api.create.mock.calls[0][0]
    expect(created.calendar).toBe('cal1')
    expect(propertyValue(created.components[0], 'DTSTART')).toBe(
      '20260917T090000'
    )
    expect(toasts.success).toHaveBeenCalledWith(
      'Event copied',
      expect.anything()
    )
    await act(async () => {
      undo()
    })
    expect(api.delete).toHaveBeenCalledWith('e2', 'n1')
  })

  it('copies one occurrence of a series as an event of its own', async () => {
    const series = draftComponent(draft({ repeat: daily }))
    api.get.mockResolvedValue(stored([series], true))
    const { current } = mover()
    await act(() =>
      current.toDay(occurrence(at('20260917T090000'), true), '2026-09-25', {
        copy: true,
      })('one')
    )
    const created = api.create.mock.calls[0][0]
    expect(created.components).toHaveLength(1)
    expect(propertyValue(created.components[0], 'DTSTART')).toBe(
      '20260925T090000'
    )
    expect(propertyValue(created.components[0], 'RRULE')).toBe('')
    expect(propertyValue(created.components[0], 'RECURRENCE-ID')).toBe('')
  })

  it('moves a whole event to another calendar as it is', async () => {
    const single = draftComponent(draft())
    api.get.mockResolvedValue(stored([single], false))
    const { current } = mover()
    await act(() =>
      current.toCalendar(
        occurrence(at('20260916T090000'), false),
        'cal2'
      )('all')
    )
    const written = api.update.mock.calls[0][0]
    expect(written.calendar).toBe('cal2')
    expect(propertyValue(written.components[0], 'DTSTART')).toBe(
      '20260916T090000'
    )
    await act(async () => {
      undo()
    })
    expect(api.update.mock.calls[1][0].calendar).toBe('cal1')
  })

  it('shows the calendar an event was moved or copied into again', async () => {
    const single = draftComponent(draft())
    api.get.mockResolvedValue(stored([single], false))
    const reveal = vi.fn()
    const { current } = mover(reveal)
    await act(() =>
      current.toCalendar(
        occurrence(at('20260916T090000'), false),
        'cal2'
      )('all')
    )
    expect(reveal).toHaveBeenLastCalledWith('cal2')
    await act(() =>
      current.toCalendar(occurrence(at('20260916T090000'), false), 'cal3', {
        copy: true,
      })('all')
    )
    expect(reveal).toHaveBeenLastCalledWith('cal3')
    await act(() =>
      current.toTime(
        occurrence(at('20260916T090000'), false),
        at('20260916T100000'),
        at('20260916T110000')
      )('all')
    )
    expect(reveal).toHaveBeenLastCalledWith('cal1')
  })

  it('moves one occurrence to another calendar by excluding it and creating it there', async () => {
    const series = draftComponent(draft({ repeat: daily }))
    api.get.mockResolvedValue(stored([series], true))
    const { current } = mover()
    await act(() =>
      current.toCalendar(occurrence(at('20260917T090000'), true), 'cal2')('one')
    )
    const created = api.create.mock.calls[0][0]
    expect(created.calendar).toBe('cal2')
    expect(propertyValue(created.components[0], 'DTSTART')).toBe(
      '20260917T090000'
    )
    expect(propertyValue(created.components[0], 'RECURRENCE-ID')).toBe('')
    const written = api.update.mock.calls[0][0]
    expect(written.components).toEqual(
      deletedOccurrence([series], at('20260917T090000'), ZONE)
    )
  })

  it('takes the copy back when the series cannot be written, so the occurrence is not in both calendars', async () => {
    const series = draftComponent(draft({ repeat: daily }))
    api.get.mockResolvedValue(stored([series], true))
    api.update.mockRejectedValue({ status: 412 })
    const { current } = mover()
    await act(() =>
      current.toCalendar(occurrence(at('20260917T090000'), true), 'cal2')('one')
    )
    expect(api.create).toHaveBeenCalledTimes(1)
    expect(api.delete).toHaveBeenCalledWith('e2', 'n1')
    expect(toasts.error).toHaveBeenCalledWith(
      'This event changed somewhere else.'
    )
    expect(toasts.success).not.toHaveBeenCalled()
  })

  it('leaves a series only for one occurrence written into another calendar', () => {
    expect(leavesSeries(true, 'one', 'cal1', 'cal2')).toBe(true)
    expect(leavesSeries(true, 'one', 'cal1', 'cal1')).toBe(false)
    expect(leavesSeries(true, 'one', 'cal1')).toBe(false)
    expect(leavesSeries(true, 'all', 'cal1', 'cal2')).toBe(false)
    expect(leavesSeries(false, 'one', 'cal1', 'cal2')).toBe(false)
  })

  it('waits for a move being saved before the next, so the next reads it as saved', async () => {
    let version = 'v1'
    api.get.mockImplementation(() =>
      Promise.resolve({
        event: { ...stored([draftComponent(draft())], false).event, etag: version },
      })
    )
    let release = () => {}
    api.update.mockImplementationOnce(
      (body: { event: string }) =>
        new Promise((resolve) => {
          release = () => {
            version = 'v2'
            resolve({ event: { id: body.event, etag: 'v2', calendar: 'cal1' } })
          }
        })
    )
    const { current } = mover()
    const moved = occurrence(at('20260916T090000'), false)
    let first: Promise<void> = Promise.resolve()
    let second: Promise<void> = Promise.resolve()
    act(() => {
      first = current.toTime(moved, at('20260916T100000'), at('20260916T110000'))('all')
      second = current.toTime(moved, at('20260916T120000'), at('20260916T130000'))('all')
    })
    await waitFor(() => expect(api.update).toHaveBeenCalled())
    await act(async () => {
      release()
      await Promise.all([first, second])
    })
    expect(api.update).toHaveBeenCalledTimes(2)
    expect(api.update.mock.calls[1][0].etag).toBe('v2')
  })

  it('moves an event by the days between where it is drawn and where it landed, in the user zone', async () => {
    user.zone = 'Europe/Berlin'
    const NY = 'America/New_York'
    // 20:00 on Monday in New York is 02:00 on Tuesday in Berlin, where the
    // month grid draws it while events show in the user's zone.
    const evening = draftComponent(
      draft({
        start: '2026-09-14',
        startTime: 20 * 60,
        finish: '2026-09-14',
        finishTime: 21 * 60,
        zone: { start: NY, finish: NY },
      })
    )
    api.get.mockResolvedValue(stored([evening], false))
    const drawn = {
      ...occurrence(Date.UTC(2026, 8, 15, 0) / 1000, false),
      zone: { start: NY, finish: NY },
    }
    const { current } = mover()
    await act(() => current.toDay(drawn, '2026-09-16')('all'))
    expect(propertyValue(api.update.mock.calls[0][0].components[0], 'DTSTART')).toBe(
      '20260915T200000'
    )
  })

  it('moves an event by the days from its own date when events show in their own zones', async () => {
    user.zone = 'Europe/Berlin'
    const NY = 'America/New_York'
    const evening = draftComponent(
      draft({
        start: '2026-09-14',
        startTime: 20 * 60,
        finish: '2026-09-14',
        finishTime: 21 * 60,
        zone: { start: NY, finish: NY },
      })
    )
    api.get.mockResolvedValue(stored([evening], false))
    const drawn = {
      ...occurrence(Date.UTC(2026, 8, 15, 0) / 1000, false),
      zone: { start: NY, finish: NY },
    }
    const { current } = mover(undefined, true)
    await act(() => current.toDay(drawn, '2026-09-16')('all'))
    expect(propertyValue(api.update.mock.calls[0][0].components[0], 'DTSTART')).toBe(
      '20260916T200000'
    )
  })

  it('makes a timed event all-day on the day it landed on', async () => {
    const single = draftComponent(draft())
    api.get.mockResolvedValue(stored([single], false))
    const { current } = mover()
    await act(() =>
      current.toAllday(
        occurrence(at('20260916T090000'), false),
        '2026-09-18'
      )('all')
    )
    const written = api.update.mock.calls[0][0]
    expect(written.components[0].properties).toContainEqual({
      name: 'DTSTART',
      params: { VALUE: ['DATE'] },
      value: '20260918',
    })
    expect(propertyValue(written.components[0], 'DTEND')).toBe('20260919')
  })

  describe('into the band, written in another zone than the views read in', () => {
    // 23:30 in London is 00:30 the next day in Berlin, so the grid draws
    // the block a day after its own date.
    const LONDON = 'Europe/London'
    const late = (repeat = emptyRepeat()) =>
      draftComponent(
        draft({
          start: '2026-09-14',
          startTime: 23 * 60 + 30,
          finish: '2026-09-15',
          finishTime: 30,
          zone: { start: LONDON, finish: LONDON },
          repeat,
        })
      )
    const block = (start: number, recurring: boolean) => ({
      ...occurrence(start, recurring),
      zone: { start: LONDON, finish: LONDON },
    })
    const allday = (component: Component) =>
      component.properties.find((property) => property.name === 'DTSTART')
        ?.value

    it('lands on the day it was dropped on', async () => {
      user.zone = 'Europe/Berlin'
      api.get.mockResolvedValue(stored([late()], false))
      const { current } = mover()
      await act(() =>
        current.toAllday(
          block(Date.UTC(2026, 8, 14, 22, 30) / 1000, false),
          '2026-09-16'
        )('all')
      )
      expect(allday(api.update.mock.calls[0][0].components[0])).toBe('20260916')
    })

    it('moves a whole series from its first day by the same days', async () => {
      user.zone = 'Europe/Berlin'
      api.get.mockResolvedValue(stored([late(daily)], true))
      const { current } = mover()
      // The third occurrence, drawn on the 17th, dropped on the 18th.
      await act(() =>
        current.toAllday(
          block(Date.UTC(2026, 8, 16, 22, 30) / 1000, true),
          '2026-09-18'
        )('all')
      )
      const master = api.update.mock.calls[0][0].components.find(
        (component: Component) =>
          component.properties.every(
            (property) => property.name !== 'RECURRENCE-ID'
          )
      )
      expect(allday(master)).toBe('20260916')
    })
  })

  it('says the event changed elsewhere on a precondition failure', async () => {
    const single = draftComponent(draft())
    api.get.mockResolvedValue(stored([single], false))
    api.update.mockRejectedValue({ status: 412 })
    const { current } = mover()
    await act(() =>
      current.toTime(
        occurrence(at('20260916T090000'), false),
        at('20260916T100000'),
        at('20260916T110000')
      )('all')
    )
    expect(toasts.error).toHaveBeenCalledWith(
      'This event changed somewhere else.'
    )
    expect(toasts.success).not.toHaveBeenCalled()
  })

  it('keeps an "All events" move consistent with the editor helper', () => {
    // The hook writes through editedComponents; this pins the shape it relies on.
    const series = draftComponent(draft({ repeat: daily }))
    const moved = editedComponents(
      [series],
      draft({ startTime: 10 * 60, finishTime: 11 * 60, repeat: daily }),
      'all',
      at('20260917T090000'),
      ZONE
    )
    expect(propertyValue(moved[0], 'DTSTART')).toBe('20260916T100000')
  })
})

describe('useEventMove while the write is made', () => {
  const WEEK = ['20260914T000000', '20260921T000000'] as const
  const NEXT = ['20260921T000000', '20260928T000000'] as const

  // A listing as the range query holds it: its key carries the range and
  // the calendars it hides.
  const listing = (range: readonly [string, string], hidden: string[] = []) =>
    ['instances', at(range[0]), at(range[1]), hidden, 'UTC'] as const

  // A client holding `instances` as the server listed them for the week,
  // and a server that lists them so when the listing is fetched again.
  function held(instances: Instance[], range = WEEK) {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const answer = { instances, truncated: false }
    client.setQueryData(listing(range), answer)
    api.list.mockResolvedValue(answer)
    return client
  }

  // A listing the page shows, fetched as the range query fetches it.
  function shows(
    client: QueryClient,
    range: readonly [string, string] = WEEK,
    hidden: string[] = []
  ) {
    return renderHook(
      () => useInstancesQuery(at(range[0]), at(range[1]), hidden, 'UTC'),
      {
        wrapper: ({ children }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      }
    ).result
  }

  type Shown = ReturnType<typeof shows>
  const listed = (result: Shown) => result.current.data?.instances ?? []
  // Each occurrence's start, finish, whether it is all-day and whether it
  // is read-only.
  const shown = (result: Shown) =>
    listed(result).map((o) => [o.start, o.finish, o.allday, o.readonly])
  const starts = (result: Shown) => listed(result).map((o) => o.start)

  // A read of the stored event that has not answered yet.
  function pending() {
    let answer: (value: unknown) => void = () => {}
    api.get.mockImplementation(
      () => new Promise((resolve) => (answer = resolve))
    )
    return (value: unknown) => answer(value)
  }

  beforeEach(() => {
    user.zone = ZONE
  })

  it('draws a dropped event where it landed before the write answers', async () => {
    const answer = pending()
    const client = held([occurrence(at('20260916T090000'), false)])
    const week = shows(client)
    const { current } = mover(undefined, false, client)
    let done: Promise<void> = Promise.resolve()
    act(() => {
      done = current.toTime(
        occurrence(at('20260916T090000'), false),
        at('20260916T100000'),
        at('20260916T113000')
      )('all')
    })
    expect(shown(week)).toEqual([
      [at('20260916T100000'), at('20260916T113000'), false, false],
    ])
    await waitFor(() => expect(api.get).toHaveBeenCalled())
    answer(stored([draftComponent(draft())], false))
    await act(() => done)
    expect(api.update).toHaveBeenCalled()
  })

  it('moves the occurrences "This and following" covers, and leaves the ones before', () => {
    pending()
    const days = ['20260916', '20260917', '20260918'].map((day) =>
      occurrence(at(day + 'T090000'), true)
    )
    const client = held(days)
    const week = shows(client)
    const { current } = mover(undefined, false, client)
    act(() => {
      void current.toTime(
        days[1],
        at('20260917T140000'),
        at('20260917T150000')
      )('following')
    })
    expect(starts(week)).toEqual([
      at('20260916T090000'),
      at('20260917T140000'),
      at('20260918T140000'),
    ])
  })

  it('moves an override "This event" put on another occurrence\'s start, and leaves that occurrence', () => {
    pending()
    // The 16th's occurrence moved onto the 17th's start, beside the 17th's
    // own.
    const own = occurrence(at('20260917T090000'), true)
    const moved = {
      ...occurrence(at('20260917T090000'), true),
      exception: true,
      occurrence: at('20260916T090000'),
    }
    const client = held([own, moved])
    const week = shows(client)
    const { current } = mover(undefined, false, client)
    act(() => {
      void current.toTime(
        moved,
        at('20260917T140000'),
        at('20260917T150000')
      )('one')
    })
    expect(listed(week).map((o) => [o.start, o.occurrence ?? o.start])).toEqual(
      [
        [at('20260917T090000'), at('20260917T090000')],
        [at('20260917T140000'), at('20260916T090000')],
      ]
    )
  })

  it('carries both a series occurrence and an override on its start into a listing first fetched after the drop', async () => {
    pending()
    const own = occurrence(at('20260917T090000'), true)
    const moved = {
      ...occurrence(at('20260917T090000'), true),
      exception: true,
      occurrence: at('20260916T090000'),
    }
    const client = held([own, moved])
    const { current } = mover(undefined, false, client)
    act(() => {
      // A week on.
      void current.toDay(own, '2026-09-24')('all')
    })
    api.list.mockImplementation((start: number) =>
      Promise.resolve({
        instances: start === at(NEXT[0]) ? [] : [own, moved],
        truncated: false,
      })
    )
    const paged = shows(client, NEXT)
    await waitFor(() =>
      expect(starts(paged)).toEqual([
        at('20260924T090000'),
        at('20260924T090000'),
      ])
    )
  })

  it('judges "This and following" on where each occurrence falls in the series', () => {
    pending()
    const series = (start: string) => occurrence(at(start), true)
    // An override of the 18th moved back to the 16th, and one of the 15th
    // moved on to the 19th: the cut on the 17th takes the first and leaves
    // the second, wherever each is drawn.
    const back = {
      ...series('20260916T150000'),
      exception: true,
      occurrence: at('20260918T090000'),
    }
    const on = {
      ...series('20260919T120000'),
      exception: true,
      occurrence: at('20260915T090000'),
    }
    const dragged = series('20260917T090000')
    const client = held([series('20260916T090000'), back, dragged, on])
    const week = shows(client)
    const { current } = mover(undefined, false, client)
    act(() => {
      // Five hours later.
      void current.toTime(
        dragged,
        at('20260917T140000'),
        at('20260917T150000')
      )('following')
    })
    expect(starts(week)).toEqual([
      at('20260916T090000'),
      at('20260916T200000'),
      at('20260917T140000'),
      at('20260919T120000'),
    ])
  })

  it('carries an occurrence moved back past midnight onto the day before', () => {
    pending()
    const series = (start: string) => occurrence(at(start), true)
    // The 18th's occurrence moved to a quarter past midnight that day.
    const early = {
      ...series('20260918T001500'),
      exception: true,
      occurrence: at('20260918T090000'),
    }
    const dragged = series('20260917T090000')
    const client = held([series('20260916T090000'), dragged, early])
    const week = shows(client)
    const { current } = mover(undefined, false, client)
    act(() => {
      // Half an hour earlier.
      void current.toTime(
        dragged,
        at('20260917T083000'),
        at('20260917T093000')
      )('all')
    })
    expect(starts(week)).toEqual([
      at('20260916T083000'),
      at('20260917T083000'),
      at('20260917T234500'),
    ])
  })

  it('draws a copy beside the original, which stays', () => {
    pending()
    const client = held([occurrence(at('20260916T090000'), false)])
    const week = shows(client)
    const { current } = mover(undefined, false, client)
    act(() => {
      void current.toTime(
        occurrence(at('20260916T090000'), false),
        at('20260917T090000'),
        at('20260917T100000'),
        { copy: true }
      )('all')
    })
    expect(shown(week)).toEqual([
      [at('20260916T090000'), at('20260916T100000'), false, false],
      [at('20260917T090000'), at('20260917T100000'), false, true],
    ])
  })

  it('keys a copy dropped on its own place apart from the original, which can still be dragged', () => {
    pending()
    const original = occurrence(at('20260916T090000'), false)
    const client = held([original])
    const week = shows(client)
    const { current } = mover(undefined, false, client)
    act(() => {
      void current.toTime(
        original,
        at('20260916T090000'),
        at('20260916T100000'),
        { copy: true }
      )('all')
    })
    const [first, second] = listed(week)
    expect(identity(first)).not.toBe(identity(second))
    // The original, found by its own key, is the one the grid can drag.
    const found = listed(week).find((o) => identity(o) === identity(original))
    expect(found?.readonly).toBe(false)
  })

  it('draws a series moved whole on a listing first fetched after the drop, from what it lists and what moved into it', async () => {
    pending()
    const morning = (day: string) => occurrence(at(day + 'T090000'), true)
    const week = ['20260917', '20260918', '20260919', '20260920'].map(morning)
    const next = ['20260921', '20260922', '20260927'].map(morning)
    const client = held(week)
    const { current } = mover(undefined, false, client)
    act(() => {
      // Two days on.
      void current.toDay(week[0], '2026-09-19')('all')
    })
    // The next week is paged to only now, and the server still lists the
    // series where it was.
    api.list.mockImplementation((start: number) =>
      Promise.resolve({
        instances: start === at(NEXT[0]) ? next : week,
        truncated: false,
      })
    )
    const paged = shows(client, NEXT)
    // The 19th and 20th moved in from this week; the 21st and 22nd of its
    // own moved on, and the 27th past its end.
    await waitFor(() =>
      expect(starts(paged)).toEqual([
        at('20260921T090000'),
        at('20260922T090000'),
        at('20260923T090000'),
        at('20260924T090000'),
      ])
    )
  })

  it('takes a chip moved into the next week out of this week and into that one', () => {
    pending()
    const client = held([occurrence(at('20260918T090000'), false)])
    client.setQueryData(listing(NEXT), { instances: [], truncated: false })
    const week = shows(client)
    const next = shows(client, NEXT)
    const { current } = mover(undefined, false, client)
    act(() => {
      void current.toDay(
        occurrence(at('20260918T090000'), false),
        '2026-09-22'
      )('all')
    })
    expect(shown(week)).toEqual([])
    expect(shown(next)).toEqual([
      [at('20260922T090000'), at('20260922T100000'), false, false],
    ])
  })

  it('draws a block dropped in the all-day band as an all-day event on that day', () => {
    pending()
    const client = held([occurrence(at('20260916T090000'), false)])
    const week = shows(client)
    const { current } = mover(undefined, false, client)
    act(() => {
      void current.toAllday(
        occurrence(at('20260916T090000'), false),
        '2026-09-17'
      )('all')
    })
    const [moved] = listed(week)
    expect([moved.allday, moved.date, moved.finish - moved.start]).toEqual([
      true,
      '2026-09-17',
      86400,
    ])
  })

  it('leaves a moved event out of a listing that hides its calendar', () => {
    pending()
    const client = held([occurrence(at('20260916T090000'), false)])
    client.setQueryData(listing(WEEK, ['cal1']), {
      instances: [],
      truncated: false,
    })
    const hiding = shows(client, WEEK, ['cal1'])
    const { current } = mover(undefined, false, client)
    act(() => {
      void current.toTime(
        occurrence(at('20260916T090000'), false),
        at('20260917T090000'),
        at('20260917T100000')
      )('all')
    })
    expect(shown(hiding)).toEqual([])
  })

  it('gives one occurrence of a series moved alone the identity of the override it becomes, so a second drag moves that override', async () => {
    // The server as each write leaves it.
    let components = [draftComponent(draft({ repeat: daily }))]
    api.get.mockImplementation(() => Promise.resolve(stored(components, true)))
    api.update.mockImplementation(
      (body: { event: string; components: Component[] }) => {
        components = body.components
        return Promise.resolve({
          event: { id: body.event, etag: 'v2', calendar: 'cal1' },
        })
      }
    )
    const original = occurrence(at('20260917T090000'), true)
    const client = held([occurrence(at('20260916T090000'), true), original])
    const week = shows(client)
    const { current } = mover(undefined, false, client)
    let first: Promise<void> = Promise.resolve()
    act(() => {
      first = current.toTime(
        original,
        at('20260917T140000'),
        at('20260917T150000')
      )('one')
    })
    const moved = listed(week).find((o) => o.start === at('20260917T140000'))!
    expect([moved.exception, moved.occurrence, moved.readonly]).toEqual([
      true,
      at('20260917T090000'),
      false,
    ])
    let second: Promise<void> = Promise.resolve()
    act(() => {
      second = current.toTime(
        moved,
        at('20260917T160000'),
        at('20260917T170000')
      )('one')
    })
    await act(async () => {
      await Promise.all([first, second])
    })
    expect(api.update).toHaveBeenCalledTimes(2)
    // Still the series and the one override, now at 16:00.
    expect(components).toHaveLength(2)
    expect(propertyValue(components[1], 'RECURRENCE-ID')).toBe(
      '20260917T090000'
    )
    expect(propertyValue(components[1], 'DTSTART')).toBe('20260917T160000')
  })

  describe('a drag queued behind a move whose write fails', () => {
    // The first write is refused once the second drag, made from where the
    // first drew the event, is waiting; the server keeps the event at 09:00
    // on the 16th. `drag` makes the second drag from the occurrence the
    // first drew at `drawn`.
    async function queued(
      series: boolean,
      scope: 'all' | 'one',
      first: (
        mover: ReturnType<typeof useEventMove>,
        instance: Instance
      ) => Promise<void>,
      drawn: number,
      drag: (
        mover: ReturnType<typeof useEventMove>,
        instance: Instance
      ) => Promise<void>
    ) {
      const stand = draftComponent(draft(series ? { repeat: daily } : {}))
      api.get.mockResolvedValue(stored([stand], series))
      let refuse: (error: unknown) => void = () => {}
      api.update.mockImplementationOnce(
        () => new Promise((_, reject) => (refuse = reject))
      )
      const original = occurrence(at('20260916T090000'), series)
      const client = held([original])
      const week = shows(client)
      const { current } = mover(undefined, false, client)
      let one: Promise<void> = Promise.resolve()
      let two: Promise<void> = Promise.resolve()
      act(() => {
        one = first(current, original)
      })
      await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1))
      const moved = listed(week).find((o) => o.start === drawn)!
      act(() => {
        two = drag(current, moved)
      })
      await act(async () => {
        refuse(new Error('down'))
        await Promise.all([one, two])
      })
      expect(toasts.error).toHaveBeenCalledTimes(1)
      expect(api.update).toHaveBeenCalledTimes(2)
      const written = api.update.mock.calls[1][0].components as Component[]
      return written[scope === 'one' && series ? 1 : 0]
    }

    it('writes a block where it was dropped, not as far from where the server has it', async () => {
      const written = await queued(
        false,
        'all',
        (mover, instance) =>
          mover.toTime(
            instance,
            at('20260916T100000'),
            at('20260916T110000')
          )('all'),
        at('20260916T100000'),
        (mover, instance) =>
          mover.toTime(
            instance,
            at('20260916T120000'),
            at('20260916T130000')
          )('all')
      )
      expect(propertyValue(written, 'DTSTART')).toBe('20260916T120000')
    })

    it('writes one occurrence of a series where it was dropped', async () => {
      const written = await queued(
        true,
        'one',
        (mover, instance) =>
          mover.toTime(
            instance,
            at('20260916T100000'),
            at('20260916T110000')
          )('one'),
        at('20260916T100000'),
        (mover, instance) =>
          mover.toTime(
            instance,
            at('20260916T120000'),
            at('20260916T130000')
          )('one')
      )
      expect(propertyValue(written, 'RECURRENCE-ID')).toBe('20260916T090000')
      expect(propertyValue(written, 'DTSTART')).toBe('20260916T120000')
    })

    it('writes a chip on the day it was dropped on', async () => {
      const written = await queued(
        false,
        'all',
        (mover, instance) => mover.toDay(instance, '2026-09-17')('all'),
        at('20260917T090000'),
        (mover, instance) => mover.toDay(instance, '2026-09-19')('all')
      )
      expect(propertyValue(written, 'DTSTART')).toBe('20260919T090000')
    })

    it('writes a block dropped in the band on the day it was dropped on', async () => {
      const written = await queued(
        false,
        'all',
        (mover, instance) => mover.toAllday(instance, '2026-09-17')('all'),
        at('20260917T000000'),
        (mover, instance) => mover.toAllday(instance, '2026-09-19')('all')
      )
      expect(propertyValue(written, 'DTSTART')).toBe('20260919')
    })

    // The starts the week lists once the first write has failed and its
    // preview has gone, while the second drag's write is still out: the
    // first moves the event from 09:00 to 10:00, the second from there to
    // 12:00.
    async function between(series: boolean, scope: 'all' | 'one') {
      api.get.mockResolvedValue(
        stored([draftComponent(draft(series ? { repeat: daily } : {}))], series)
      )
      let refuse: (error: unknown) => void = () => {}
      api.update.mockImplementationOnce(
        () => new Promise((_, reject) => (refuse = reject))
      )
      let land: (value: unknown) => void = () => {}
      api.update.mockImplementationOnce(
        () => new Promise((resolve) => (land = resolve))
      )
      const original = occurrence(at('20260916T090000'), series)
      const client = held([original])
      const week = shows(client)
      await waitFor(() => expect(week.current.isFetching).toBe(false))
      const { current } = mover(undefined, false, client)
      let one: Promise<void> = Promise.resolve()
      let two: Promise<void> = Promise.resolve()
      act(() => {
        one = current.toTime(
          original,
          at('20260916T100000'),
          at('20260916T110000')
        )(scope)
      })
      await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1))
      const moved = listed(week).find((o) => o.start === at('20260916T100000'))!
      act(() => {
        two = current.toTime(
          moved,
          at('20260916T120000'),
          at('20260916T130000')
        )(scope)
      })
      await act(async () => {
        refuse(new Error('down'))
        await one
      })
      await waitFor(() => expect(api.update).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(week.current.isFetching).toBe(false))
      const drawn = starts(week)
      await act(async () => {
        land({ event: { id: 'e1', etag: 'v2', calendar: 'cal1' } })
        await two
      })
      return drawn
    }

    it('draws the event only where the second drag put it while that write is out', async () => {
      expect(await between(false, 'all')).toEqual([at('20260916T120000')])
    })

    it('draws one occurrence of a series only where the second drag put it while that write is out', async () => {
      expect(await between(true, 'one')).toEqual([at('20260916T120000')])
    })
  })

  it('leaves the occurrences of a series moved whole or from one on undraggable until the write settles', () => {
    pending()
    const days = ['20260916', '20260917'].map((day) =>
      occurrence(at(day + 'T090000'), true)
    )
    for (const scope of ['all', 'following'] as const) {
      const client = held(days)
      const week = shows(client)
      const { current } = mover(undefined, false, client)
      act(() => {
        void current.toTime(
          days[1],
          at('20260917T140000'),
          at('20260917T150000')
        )(scope)
      })
      const moved = listed(week).filter(
        (o) => o.start !== at('20260916T090000')
      )
      expect(moved.length).toBeGreaterThan(0)
      expect(moved.every((o) => o.readonly)).toBe(true)
    }
  })

  it("moves an override's place in a series moved whole with it, so an occurrence moved onto that place is drawn too", () => {
    pending()
    const series = (start: string) => occurrence(at(start), true)
    // The 17th's occurrence moved by "This event" to the afternoon.
    const moved = {
      ...series('20260917T140000'),
      exception: true,
      occurrence: at('20260917T090000'),
    }
    const dragged = series('20260918T090000')
    const client = held([series('20260916T090000'), moved, dragged])
    const week = shows(client)
    const { current } = mover(undefined, false, client)
    act(() => {
      // A day back: the 18th's lands on the 17th's place in the series.
      void current.toDay(dragged, '2026-09-17')('all')
    })
    expect(listed(week).map((o) => [o.start, o.occurrence ?? o.start])).toEqual(
      [
        [at('20260915T090000'), at('20260915T090000')],
        [at('20260916T140000'), at('20260916T090000')],
        [at('20260917T090000'), at('20260917T090000')],
      ]
    )
    expect(new Set(listed(week).map(identity)).size).toBe(3)
  })

  it('keys the occurrences a cut series moves apart from those it leaves, which can still be dragged', () => {
    pending()
    const days = ['20260916', '20260917', '20260918'].map((day) =>
      occurrence(at(day + 'T090000'), true)
    )
    const client = held(days)
    const week = shows(client)
    const { current } = mover(undefined, false, client)
    act(() => {
      // The 17th on, a day back: the 17th's lands on the 16th's place,
      // which the cut leaves where it is.
      void current.toDay(days[1], '2026-09-16')('following')
    })
    const keys = listed(week).map(identity)
    expect(keys.length).toBe(3)
    expect(new Set(keys).size).toBe(3)
    // The views find the 16th's own occurrence by its key, still draggable.
    expect(
      listed(week).filter((o) => identity(o) === identity(days[0]))
    ).toEqual([
      expect.objectContaining({ start: days[0].start, readonly: false }),
    ])
  })

  it('draws a series moved whole once on a listing fetched after the write was answered, while another is still being fetched again', async () => {
    api.get.mockResolvedValue(
      stored([draftComponent(draft({ repeat: daily }))], true)
    )
    const days = ['20260916', '20260917', '20260918'].map((day) =>
      occurrence(at(day + 'T090000'), true)
    )
    const client = held(days)
    const week = shows(client)
    const next = shows(client, NEXT)
    await waitFor(() => expect(week.current.isFetching).toBe(false))
    await waitFor(() => expect(next.current.isFetching).toBe(false))
    // The week the write's success asks for answers when told to, and the
    // next week not at all, so the preview is held.
    let list: (value: unknown) => void = () => {}
    api.list.mockImplementation((start: number) =>
      start === at(WEEK[0])
        ? new Promise((resolve) => (list = resolve))
        : new Promise(() => {})
    )
    const { current } = mover(undefined, false, client)
    act(() => {
      void current.toTime(
        days[0],
        at('20260916T100000'),
        at('20260916T110000')
      )('all')
    })
    await waitFor(() => expect(api.update).toHaveBeenCalled())
    await waitFor(() => expect(week.current.isFetching).toBe(true))
    // The server lists the week with the series where it moved, beside
    // another event.
    const later = days.map((o) => ({
      ...o,
      start: o.start + 3600,
      finish: o.finish + 3600,
    }))
    const other = { ...occurrence(at('20260916T120000'), false), event: 'e9' }
    await act(async () => {
      list({ instances: [...later, other], truncated: false })
    })
    await waitFor(() =>
      expect(listed(week).map((o) => o.event)).toContain('e9')
    )
    expect(
      listed(week)
        .filter((o) => o.event === 'e1')
        .map((o) => o.start)
    ).toEqual(later.map((o) => o.start))
    // The write was answered, and the preview is still held over the next
    // week, fetched before it: it takes the series' occurrences out of it.
    expect(api.update).toHaveBeenCalled()
    expect(toasts.error).not.toHaveBeenCalled()
    expect(listed(next).filter((o) => o.event === 'e1')).toEqual([])
  })

  it('keeps the preview over a listing fetched again while the write is out', async () => {
    pending()
    const client = held([occurrence(at('20260916T090000'), false)])
    const week = shows(client)
    await waitFor(() => expect(week.current.isFetching).toBe(false))
    const { current } = mover(undefined, false, client)
    act(() => {
      void current.toTime(
        occurrence(at('20260916T090000'), false),
        at('20260916T100000'),
        at('20260916T110000')
      )('all')
    })
    // Another move's success or a calendar refresh fetches the listing
    // again, and the server still lists the event where it was.
    const calls = api.list.mock.calls.length
    await act(() => client.invalidateQueries({ queryKey: ['instances'] }))
    expect(api.list.mock.calls.length).toBeGreaterThan(calls)
    expect(starts(week)).toEqual([at('20260916T100000')])
  })

  it('keeps the preview after the write until the listing holds the move', async () => {
    api.get.mockResolvedValue(stored([draftComponent(draft())], false))
    const client = held([occurrence(at('20260916T090000'), false)])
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
        occurrence(at('20260916T090000'), false),
        at('20260916T100000'),
        at('20260916T110000')
      )('all')
    })
    await waitFor(() => expect(api.update).toHaveBeenCalled())
    await waitFor(() => expect(week.current.isFetching).toBe(true))
    expect(starts(week)).toEqual([at('20260916T100000')])
    await act(async () => {
      list({
        instances: [occurrence(at('20260916T100000'), false)],
        truncated: false,
      })
      await done
    })
    expect(starts(week)).toEqual([at('20260916T100000')])
  })

  it('lets a listing on its first fetch finish when a move is drawn over it', async () => {
    pending()
    const client = held([occurrence(at('20260918T090000'), false)])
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
        occurrence(at('20260918T090000'), false),
        '2026-09-22'
      )('all')
    })
    const other = { ...occurrence(at('20260924T090000'), false), event: 'e9' }
    await act(async () => {
      list({ instances: [other], truncated: false })
    })
    await waitFor(() =>
      expect(starts(next)).toEqual([at('20260922T090000'), other.start])
    )
  })

  it('keeps the preview over a listing on its first fetch when the write lands until it is fetched again', async () => {
    api.get.mockResolvedValue(
      stored(
        [draftComponent(draft({ start: '2026-09-18', finish: '2026-09-18' }))],
        false
      )
    )
    const client = held([occurrence(at('20260918T090000'), false)])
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
        occurrence(at('20260918T090000'), false),
        '2026-09-22'
      )('all')
    })
    await waitFor(() => expect(api.update).toHaveBeenCalled())
    const other = { ...occurrence(at('20260924T090000'), false), event: 'e9' }
    await act(async () => {
      answers[0]({ instances: [other], truncated: false })
    })
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2))
    expect(starts(next)).not.toEqual([other.start])
    await act(async () => {
      answers[1]({
        instances: [occurrence(at('20260922T090000'), false), other],
        truncated: false,
      })
      await done
    })
    expect(starts(next)).toEqual([at('20260922T090000'), other.start])
  })

  describe('when the write fails', () => {
    const start = at('20260916T090000')

    // A move whose write fails, over the week's listing once it has loaded:
    // the listing as it shows the preview, and once the move has settled.
    async function failed(client: QueryClient, offline = false) {
      api.get.mockRejectedValue(new Error('offline'))
      const week = shows(client)
      await waitFor(() => expect(week.current.isFetching).toBe(false))
      if (offline) api.list.mockRejectedValue(new Error('offline'))
      const refetch = vi.spyOn(client, 'invalidateQueries')
      const { current } = mover(undefined, false, client)
      let done: Promise<void> = Promise.resolve()
      act(() => {
        done = current.toTime(
          occurrence(start, false),
          at('20260916T100000'),
          at('20260916T110000')
        )('all')
      })
      const drawn = starts(week)
      await act(() => done)
      await waitFor(() => expect(week.current.isFetching).toBe(false))
      return { week, drawn, refetch }
    }

    it('takes the preview back to where the event was, and fetches the listings again', async () => {
      const { week, drawn, refetch } = await failed(
        held([occurrence(start, false)])
      )
      expect(drawn).toEqual([at('20260916T100000')])
      expect(refetch).toHaveBeenCalledWith({ queryKey: ['instances'] })
      expect(toasts.error).toHaveBeenCalled()
      expect(starts(week)).toEqual([start])
    })

    it('takes the preview back when the listings cannot be fetched again either', async () => {
      const { week, drawn } = await failed(
        held([occurrence(start, false)]),
        true
      )
      expect(drawn).toEqual([at('20260916T100000')])
      expect(week.current.isError).toBe(true)
      expect(starts(week)).toEqual([start])
    })
  })
})
