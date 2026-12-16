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

/** What a written event says of when it starts and ends. */
const ends = (component: Component) =>
  component.properties.filter((item) =>
    ['DTSTART', 'DTEND', 'DURATION'].includes(item.name)
  )

/** A reading of `name` in UTC, written in UTC form or under UTC's TZID. */
const read = (component: Component, name: string) =>
  propertyValue(component, name).replace(/Z$/, '')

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
      '20260916T100000Z'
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
      '20260917T090000Z'
    )
    expect(propertyValue(written.components[1], 'DTSTART')).toBe(
      '20260917T140000Z'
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
    expect(propertyValue(split.following[0], 'DTSTART')).toBe(
      '20260918T100000Z'
    )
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

  describe('an occurrence an override for this and future ones governs', () => {
    // From the 17th, 10:00 to 11:00 and called Later.
    const series = draftComponent(draft({ repeat: daily }))
    const later: Component = {
      name: 'VEVENT',
      properties: [
        { name: 'UID', params: {}, value: propertyValue(series, 'UID') },
        { name: 'SUMMARY', params: {}, value: 'Later' },
        {
          name: 'RECURRENCE-ID',
          params: { RANGE: ['THISANDFUTURE'] },
          value: '20260917T090000Z',
        },
        { name: 'DTSTART', params: {}, value: '20260917T100000Z' },
        { name: 'DTEND', params: {}, value: '20260917T110000Z' },
      ],
      components: [],
    }
    // The 18th, listed where the override puts it.
    const governed: Instance = {
      ...occurrence(at('20260918T100000'), true),
      summary: 'Later',
      exception: true,
      occurrence: at('20260918T090000'),
      override: at('20260917T090000'),
    }

    it('is dragged for "This event" as the override has it, by as far as it was dropped', async () => {
      api.get.mockResolvedValue(stored([series, later], true))
      const { current } = mover()
      await act(() =>
        current.toTime(
          governed,
          at('20260918T110000'),
          at('20260918T120000')
        )('one')
      )
      const written = api.update.mock.calls[0][0].components as Component[]
      const single = written.find(
        (item) => read(item, 'RECURRENCE-ID') === '20260918T090000'
      )!
      expect(propertyValue(single, 'SUMMARY')).toBe('Later')
      expect(read(single, 'DTSTART')).toBe('20260918T110000')
      expect(read(single, 'DTEND')).toBe('20260918T120000')
      expect(written).toContainEqual(later)
    })

    it('starts "This and following" from the override, where it was dropped', async () => {
      api.get.mockResolvedValue(stored([series, later], true))
      const { current } = mover()
      await act(() =>
        current.toTime(
          governed,
          at('20260918T110000'),
          at('20260918T120000')
        )('following')
      )
      const split = api.split.mock.calls[0][0]
      expect(propertyValue(split.following[0], 'SUMMARY')).toBe('Later')
      expect(read(split.following[0], 'DTSTART')).toBe('20260918T110000')
      expect(read(split.following[0], 'DTEND')).toBe('20260918T120000')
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
      '20260916T100000Z'
    )
    expect(propertyValue(written.components[0], 'DTEND')).toBe(
      '20260916T110000Z'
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

  it('cuts a series of listed dates alone for "This and following"', async () => {
    // From 22 September 2026 at 10:00 in London, with the 25th, the 29th
    // and 6 October listed and no rule: the 29th's dragged a day on, the
    // 25th stays with the series before, and the 29th and 6 October go on a
    // day later as the new one.
    const LONDON = 'Europe/London'
    user.zone = LONDON
    const tzid = (name: string, value: string) => ({
      name,
      params: { TZID: [LONDON] },
      value,
    })
    const listed: Component = {
      name: 'VEVENT',
      properties: [
        { name: 'UID', params: {}, value: 'uid-1@mochi' },
        { name: 'SUMMARY', params: {}, value: 'Night shift' },
        tzid('DTSTART', '20260922T100000'),
        tzid('DTEND', '20260922T110000'),
        tzid('RDATE', '20260925T100000,20260929T100000,20261006T100000'),
      ],
      components: [],
    }
    api.get.mockResolvedValue(stored([listed], true))
    const { current } = mover()
    const ninth = {
      ...occurrence(Date.parse('2026-09-29T09:00:00Z') / 1000, true),
      zone: { start: LONDON, finish: LONDON },
    }
    await act(() => current.toDay(ninth, '2026-09-30')('following'))
    expect(api.update).not.toHaveBeenCalled()
    const { components, following } = api.split.mock.calls[0][0] as {
      components: Component[]
      following: Component[]
    }
    const values = (item: Component, name: string) =>
      item.properties.filter((p) => p.name === name).map((p) => p.value)
    expect([
      values(components[0], 'RDATE'),
      values(following[0], 'DTSTART'),
      values(following[0], 'RDATE'),
    ]).toEqual([
      ['20260925T100000'],
      ['20260930T100000'],
      ['20260930T100000', '20261007T100000'],
    ])
  })

  describe('an occurrence on a day the clocks skip, dragged to the next day', () => {
    // New York's clocks go from 02:00 to 03:00 on 10 March 2024, so the
    // server lists a daily 02:30 series that day after the gap, at 03:30 in
    // summer time, with its reading.
    const YORK = 'America/New_York'
    const tzid = (name: string, value: string) => ({
      name,
      params: { TZID: [YORK] },
      value,
    })
    const nightly = (day: string) => ({
      name: 'VEVENT',
      properties: [
        { name: 'UID', params: {}, value: 'uid-1@mochi' },
        { name: 'SUMMARY', params: {}, value: 'Night shift' },
        tzid('DTSTART', `${day}T023000`),
        tzid('DTEND', `${day}T033000`),
        { name: 'RRULE', params: {}, value: 'FREQ=DAILY' },
      ],
      components: [],
    })
    const tenth = {
      ...occurrence(Date.parse('2024-03-10T07:30:00Z') / 1000, true),
      zone: { start: YORK, finish: YORK },
      reading: '20240310T023000',
    }

    it.each([
      ['a series from the 1st', '20240301', '20240302T023000'],
      ['the series it begins', '20240310', '20240311T023000'],
    ])('keeps %s at 02:30 for "All events"', async (_, day, start) => {
      user.zone = YORK
      api.get.mockResolvedValue(stored([nightly(day)], true))
      const { current } = mover()
      await act(() => current.toDay(tenth, '2024-03-11')('all'))
      const written = api.update.mock.calls[0][0]
      expect(propertyValue(written.components[0], 'DTSTART')).toBe(start)
    })

    it('keeps the series at 02:30 from there for "This and following"', async () => {
      user.zone = YORK
      api.get.mockResolvedValue(stored([nightly('20240301')], true))
      const { current } = mover()
      await act(() => current.toDay(tenth, '2024-03-11')('following'))
      const { following } = api.split.mock.calls[0][0] as {
        following: Component[]
      }
      expect(propertyValue(following[0], 'DTSTART')).toBe('20240311T023000')
    })

    it('lands where it is drawn for "This event"', async () => {
      user.zone = YORK
      api.get.mockResolvedValue(stored([nightly('20240301')], true))
      const { current } = mover()
      await act(() => current.toDay(tenth, '2024-03-11')('one'))
      const written = api.update.mock.calls[0][0] as {
        components: Component[]
      }
      const moved = written.components.find((item) =>
        item.properties.some((p) => p.name === 'RECURRENCE-ID')
      )!
      expect(propertyValue(moved, 'DTSTART')).toBe('20240311T033000')
    })

    it('moves a series by the days from the day it is drawn on in a zone whose day is not its own', async () => {
      // 07:30Z is 21:30 on the 9th in Honolulu, where the 10th's
      // occurrence is drawn: dropped on the 11th it goes two days on, to
      // 02:30 on the 12th, 20:30 on the 11th there.
      user.zone = 'Pacific/Honolulu'
      api.get.mockResolvedValue(stored([nightly('20240301')], true))
      const { current } = mover()
      await act(() => current.toDay(tenth, '2024-03-11')('all'))
      const written = api.update.mock.calls[0][0]
      expect(propertyValue(written.components[0], 'DTSTART')).toBe(
        '20240303T023000'
      )
    })

    it('drops a series onto the reading of the row it lands on, which the clocks skip', async () => {
      // Daily at 09:00, its 10th's occurrence at 13:00Z dropped on the
      // 02:30 row that day, which names 07:30Z, as 03:30 does.
      user.zone = YORK
      const series = nightly('20240301')
      api.get.mockResolvedValue(
        stored(
          [
            {
              ...series,
              properties: series.properties.map((item) =>
                item.name === 'DTSTART'
                  ? tzid('DTSTART', '20240301T090000')
                  : item.name === 'DTEND'
                    ? tzid('DTEND', '20240301T100000')
                    : item
              ),
            },
          ],
          true
        )
      )
      const nine = {
        ...occurrence(Date.parse('2024-03-10T13:00:00Z') / 1000, true),
        zone: { start: YORK, finish: YORK },
      }
      const { current } = mover()
      const start = Date.parse('2024-03-10T07:30:00Z') / 1000
      const row = { day: '2024-03-10', minutes: 150 }
      await act(() =>
        current.toTime(nine, start, start + 3600, undefined, row)('all')
      )
      const written = api.update.mock.calls[0][0]
      expect(propertyValue(written.components[0], 'DTSTART')).toBe(
        '20240301T023000'
      )
    })

    it.each([
      ["the user's own", 'America/Panama', undefined, '20240301T033000'],
      ["the event's", 'America/Panama', YORK, '20240301T023000'],
      ["the user's, the event's too", YORK, undefined, '20240301T023000'],
    ])(
      'takes the row a series is dropped on for its reading where the grid reads its clock: on %s',
      async (_, zone, shown, opens) => {
        // Daily at 09:00 in New York, its 10th's occurrence at 13:00Z
        // dropped on the 02:30 row that day. Panama's 02:30 is 07:30Z,
        // which New York reads 03:30; New York's own, which it skips, names
        // the same instant.
        user.zone = zone
        const series = nightly('20240301')
        api.get.mockResolvedValue(
          stored(
            [
              {
                ...series,
                properties: series.properties.map((item) =>
                  item.name === 'DTSTART'
                    ? tzid('DTSTART', '20240301T090000')
                    : item.name === 'DTEND'
                      ? tzid('DTEND', '20240301T100000')
                      : item
                ),
              },
            ],
            true
          )
        )
        const nine = {
          ...occurrence(Date.parse('2024-03-10T13:00:00Z') / 1000, true),
          zone: { start: YORK, finish: YORK },
        }
        const { current } = mover()
        const start = Date.parse('2024-03-10T07:30:00Z') / 1000
        const row = { day: '2024-03-10', minutes: 150, zone: shown }
        await act(() =>
          current.toTime(nine, start, start + 3600, undefined, row)('all')
        )
        const written = api.update.mock.calls[0][0]
        expect(propertyValue(written.components[0], 'DTSTART')).toBe(opens)
      }
    )

    it("keeps the series' start when the occurrence the clocks skip is resized", async () => {
      // Its end dragged from 04:30 to 05:30 in summer time: the series
      // goes on starting at 02:30 and lasts two hours.
      user.zone = YORK
      api.get.mockResolvedValue(stored([nightly('20240301')], true))
      const { current } = mover()
      await act(() =>
        current.toTime(
          tenth,
          tenth.start,
          Date.parse('2024-03-10T09:30:00Z') / 1000
        )('all')
      )
      const written = api.update.mock.calls[0][0]
      expect([
        propertyValue(written.components[0], 'DTSTART'),
        propertyValue(written.components[0], 'DTEND'),
      ]).toEqual(['20240301T023000', '20240301T043000'])
    })
  })

  describe('a block dropped on the day the clocks go back', () => {
    // London's 01:00 to 02:00 comes round twice on 27 October 2024. A block
    // an hour long dropped on the 01:30 row starts at the first, 00:30Z,
    // and ends at the second, 01:30Z, which a reading alone would name the
    // first of: that end is written as the hour it lasts.
    const LONDON = 'Europe/London'
    const tzid = (name: string, value: string) => ({
      name,
      params: { TZID: [LONDON] },
      value,
    })
    const utc = (text: string) => Date.parse(text) / 1000
    const event = (day: string, rule?: string): Component => ({
      name: 'VEVENT',
      properties: [
        { name: 'UID', params: {}, value: 'uid-1@mochi' },
        { name: 'SUMMARY', params: {}, value: 'Standup' },
        tzid('DTSTART', `${day}T090000`),
        tzid('DTEND', `${day}T100000`),
        ...(rule ? [{ name: 'RRULE', params: {}, value: rule }] : []),
      ],
      components: [],
    })
    const drop = utc('2024-10-27T00:30:00Z')
    const row = { day: '2024-10-27', minutes: 90 }
    const written = [
      tzid('DTSTART', '20241027T013000'),
      { name: 'DURATION', params: {}, value: 'PT1H' },
    ]

    it('writes an event moved alone ending at the second 01:30 as the hour it lasts', async () => {
      user.zone = LONDON
      api.get.mockResolvedValue(stored([event('20241026')], false))
      const listed = {
        ...occurrence(utc('2024-10-26T08:00:00Z'), false),
        zone: { start: LONDON, finish: LONDON },
      }
      const { current } = mover()
      await act(() =>
        current.toTime(listed, drop, drop + 3600, undefined, row)('all')
      )
      const body = api.update.mock.calls[0][0] as { components: Component[] }
      expect(ends(body.components[0])).toEqual(written)
    })

    it('writes a series moved from there on ending at the second 01:30 as the hour it lasts', async () => {
      user.zone = LONDON
      api.get.mockResolvedValue(stored([event('20241020', 'FREQ=DAILY')], true))
      const listed = {
        ...occurrence(utc('2024-10-27T09:00:00Z'), true),
        zone: { start: LONDON, finish: LONDON },
      }
      const { current } = mover()
      await act(() =>
        current.toTime(listed, drop, drop + 3600, undefined, row)('following')
      )
      const { following } = api.split.mock.calls[0][0] as {
        following: Component[]
      }
      expect(ends(following[0])).toEqual(written)
    })
  })

  describe('an occurrence ending at the second 01:30 moved', () => {
    // London's 01:00 to 02:00 comes round twice on 27 October 2024. The
    // 27th's occurrence of a daily 01:30 to 02:30 starts at the first 01:30,
    // 00:30Z, and ends an hour on at the second, 01:30Z; moved, it keeps
    // the hour.
    const LONDON = 'Europe/London'
    const tzid = (name: string, value: string) => ({
      name,
      params: { TZID: [LONDON] },
      value,
    })
    const utc = (text: string) => Date.parse(text) / 1000
    const nightly: Component = {
      name: 'VEVENT',
      properties: [
        { name: 'UID', params: {}, value: 'uid-1@mochi' },
        { name: 'SUMMARY', params: {}, value: 'Night shift' },
        tzid('DTSTART', '20241020T013000'),
        tzid('DTEND', '20241020T023000'),
        { name: 'RRULE', params: {}, value: 'FREQ=DAILY' },
      ],
      components: [],
    }
    const once: Component = {
      name: 'VEVENT',
      properties: [
        { name: 'UID', params: {}, value: 'uid-1@mochi' },
        { name: 'SUMMARY', params: {}, value: 'Night shift' },
        tzid('DTSTART', '20241027T013000'),
        { name: 'DTEND', params: {}, value: '20241027T013000Z' },
      ],
      components: [],
    }
    const listed = (recurring: boolean) => ({
      ...occurrence(utc('2024-10-27T00:30:00Z'), recurring),
      zone: { start: LONDON, finish: recurring ? LONDON : 'UTC' },
    })
    const next = [
      tzid('DTSTART', '20241028T013000'),
      tzid('DTEND', '20241028T023000'),
    ]

    it.each([
      ['alone, "This event"', 'one'],
      ['from there on', 'following'],
    ] as const)('lasts its hour dragged a day on %s', async (_, scope) => {
      user.zone = LONDON
      api.get.mockResolvedValue(stored([nightly], true))
      const { current } = mover()
      await act(() => current.toDay(listed(true), '2024-10-28')(scope))
      const tree =
        scope === 'following'
          ? (api.split.mock.calls[0][0] as { following: Component[] }).following
          : (api.update.mock.calls[0][0] as { components: Component[] })
              .components
      const moved =
        scope === 'one'
          ? tree.find((item) =>
              item.properties.some((p) => p.name === 'RECURRENCE-ID')
            )!
          : tree[0]
      expect(ends(moved)).toEqual(next)
    })

    it('lasts its hour dragged a day on when it does not repeat', async () => {
      user.zone = LONDON
      api.get.mockResolvedValue(stored([once], false))
      const { current } = mover()
      await act(() => current.toDay(listed(false), '2024-10-28')('all'))
      // Its end, written in UTC, is read on its start's clock, and written
      // there at the reading it moves to, which names its instant.
      const body = api.update.mock.calls[0][0] as { components: Component[] }
      expect(ends(body.components[0])).toEqual(next)
    })

    it('keeps the series its length dragged a day on for "All events"', async () => {
      user.zone = LONDON
      api.get.mockResolvedValue(stored([nightly], true))
      const { current } = mover()
      await act(() => current.toDay(listed(true), '2024-10-28')('all'))
      const body = api.update.mock.calls[0][0] as { components: Component[] }
      expect(ends(body.components[0])).toEqual([
        tzid('DTSTART', '20241021T013000'),
        tzid('DTEND', '20241021T023000'),
      ])
    })

    it('ends at the second 01:30 taken alone to another calendar', async () => {
      user.zone = LONDON
      api.get.mockResolvedValue(stored([nightly], true))
      const { current } = mover()
      await act(() => current.toCalendar(listed(true), 'cal2')('one'))
      const created = api.create.mock.calls[0][0] as { components: Component[] }
      expect(ends(created.components[0])).toEqual([
        tzid('DTSTART', '20241027T013000'),
        { name: 'DURATION', params: {}, value: 'PT1H' },
      ])
    })

    it('goes by the days from where it is drawn, alone, when a date is listed at the second 01:30', async () => {
      // 01:30Z on the 27th is 00:30 that day in Cape Verde, an hour behind
      // UTC, where the first 01:30 is still the 26th. Dropped on the 28th
      // it goes one day on, and is left named by its own instant.
      user.zone = 'Atlantic/Cape_Verde'
      const both: Component = {
        ...nightly,
        properties: [
          ...nightly.properties,
          { name: 'RDATE', params: {}, value: '20241027T013000Z' },
        ],
      }
      api.get.mockResolvedValue(stored([both], true))
      const second = {
        ...occurrence(utc('2024-10-27T01:30:00Z'), true),
        zone: { start: LONDON, finish: LONDON },
      }
      const { current } = mover()
      await act(() => current.toDay(second, '2024-10-28')('one'))
      const body = api.update.mock.calls[0][0] as { components: Component[] }
      const moved = body.components[1]
      expect([...ends(moved), propertyValue(moved, 'RECURRENCE-ID')]).toEqual([
        ...next,
        '20241027T013000Z',
      ])
    })
  })

  it('moves a series written where the clocks go from 23:00 to midnight from the day its reading is on', async () => {
    // Daily at 23:30 in Dhaka from 15 June 2009: the 19th's 23:30 the
    // clocks skip is placed after the gap, at 00:30 on the 20th, and drawn
    // there. Dropped on the 22nd it lands there, three days from its
    // reading's day.
    const DHAKA = 'Asia/Dhaka'
    const tzid = (name: string, value: string) => ({
      name,
      params: { TZID: [DHAKA] },
      value,
    })
    user.zone = DHAKA
    api.get.mockResolvedValue(
      stored(
        [
          {
            name: 'VEVENT',
            properties: [
              { name: 'UID', params: {}, value: 'uid-1@mochi' },
              { name: 'SUMMARY', params: {}, value: 'Night shift' },
              tzid('DTSTART', '20090615T233000'),
              tzid('DTEND', '20090616T003000'),
              { name: 'RRULE', params: {}, value: 'FREQ=DAILY' },
            ],
            components: [],
          },
        ],
        true
      )
    )
    const nineteenth = {
      ...occurrence(Date.parse('2009-06-19T17:30:00Z') / 1000, true),
      zone: { start: DHAKA, finish: DHAKA },
      reading: '20090619T233000',
    }
    const { current } = mover()
    await act(() => current.toDay(nineteenth, '2009-06-22')('all'))
    const written = api.update.mock.calls[0][0]
    expect(propertyValue(written.components[0], 'DTSTART')).toBe(
      '20090618T233000'
    )
  })

  it('moves a series from the reading of a date listed at another time the clocks skip', async () => {
    // Daily at 09:00 in New York from 1 March 2024, with 02:30 on the 10th
    // listed, which the server lists after the gap, at 03:30 in summer time,
    // with its reading, as the series' own time of day does not find it.
    // Dropped at 04:30 in summer time, the series goes two hours on.
    const YORK = 'America/New_York'
    const tzid = (name: string, value: string) => ({
      name,
      params: { TZID: [YORK] },
      value,
    })
    user.zone = YORK
    api.get.mockResolvedValue(
      stored(
        [
          {
            name: 'VEVENT',
            properties: [
              { name: 'UID', params: {}, value: 'uid-1@mochi' },
              { name: 'SUMMARY', params: {}, value: 'Night shift' },
              tzid('DTSTART', '20240301T090000'),
              tzid('DTEND', '20240301T100000'),
              { name: 'RRULE', params: {}, value: 'FREQ=DAILY' },
              tzid('RDATE', '20240310T023000'),
            ],
            components: [],
          },
        ],
        true
      )
    )
    const utc = (text: string) => Date.parse(text) / 1000
    const listed = {
      ...occurrence(utc('2024-03-10T07:30:00Z'), true),
      zone: { start: YORK, finish: YORK },
      reading: '20240310T023000',
    }
    const { current } = mover()
    await act(() =>
      current.toTime(
        listed,
        utc('2024-03-10T08:30:00Z'),
        utc('2024-03-10T09:30:00Z')
      )('all')
    )
    const written = api.update.mock.calls[0][0]
    expect(propertyValue(written.components[0], 'DTSTART')).toBe(
      '20240301T110000'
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
      '20260916T100000Z'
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
      '20260917T090000Z'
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
      '20260925T090000Z'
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
      '20260916T090000Z'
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
      '20260917T090000Z'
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

  describe('an event written in UTC, dragged across a change of clocks', () => {
    // 14:00 UTC on Saturday 1 November 2025 is 10:00 in New York's summer
    // time. Its clocks go back on the 2nd, so 10:00 on Monday the 3rd is
    // 15:00 UTC.
    const YORK = 'America/New_York'
    const written = (
      rule?: string,
      start = '20251101T140000Z',
      end = '20251101T150000Z'
    ): Component => ({
      name: 'VEVENT',
      properties: [
        { name: 'UID', params: {}, value: 'uid-1@mochi' },
        { name: 'SUMMARY', params: {}, value: 'Standup' },
        { name: 'DTSTART', params: {}, value: start },
        { name: 'DTEND', params: {}, value: end },
        ...(rule ? [{ name: 'RRULE', params: {}, value: rule }] : []),
      ],
      components: [],
    })
    const first = (recurring: boolean) => ({
      ...occurrence(Date.parse('2025-11-01T14:00:00Z') / 1000, recurring),
      zone: { start: 'UTC', finish: 'UTC' },
    })
    const ends = (component: Component) => [
      propertyValue(component, 'DTSTART'),
      propertyValue(component, 'DTEND'),
    ]

    it.each([false, true])(
      "keeps a one-off event at 10:00 on the user's clock, still written in UTC (zones %s)",
      async (zones) => {
        user.zone = YORK
        api.get.mockResolvedValue(stored([written()], false))
        const { current } = mover(undefined, zones)
        await act(() => current.toDay(first(false), '2025-11-03')('all'))
        expect(ends(api.update.mock.calls[0][0].components[0])).toEqual([
          '20251103T150000Z',
          '20251103T160000Z',
        ])
      }
    )

    it("moves a one-off event by the days from where it is drawn in the user's zone with events shown in their own", async () => {
      // 02:00 UTC on Sunday 2 November 2025 is 22:00 on Saturday the 1st in
      // New York's summer time, where it is drawn: dropped on Monday the 3rd
      // it goes two days on, to 22:00 in winter time, 03:00 UTC on the 4th.
      user.zone = YORK
      api.get.mockResolvedValue(
        stored(
          [written(undefined, '20251102T020000Z', '20251102T030000Z')],
          false
        )
      )
      const { current } = mover(undefined, true)
      const evening = {
        ...occurrence(Date.parse('2025-11-02T02:00:00Z') / 1000, false),
        zone: { start: 'UTC', finish: 'UTC' },
      }
      await act(() => current.toDay(evening, '2025-11-03')('all'))
      expect(ends(api.update.mock.calls[0][0].components[0])).toEqual([
        '20251104T030000Z',
        '20251104T040000Z',
      ])
    })

    it("keeps one occurrence of a series moved alone at 10:00 on the user's clock", async () => {
      user.zone = YORK
      api.get.mockResolvedValue(stored([written('FREQ=DAILY')], true))
      const { current } = mover()
      await act(() => current.toDay(first(true), '2025-11-03')('one'))
      const moved = (
        api.update.mock.calls[0][0].components as Component[]
      ).find((item) => item.properties.some((p) => p.name === 'RECURRENCE-ID'))!
      expect(ends(moved)).toEqual(['20251103T150000Z', '20251103T160000Z'])
    })

    it('keeps a series moved whole at 14:00 UTC, the clock it repeats on', async () => {
      user.zone = YORK
      api.get.mockResolvedValue(stored([written('FREQ=DAILY')], true))
      const { current } = mover()
      await act(() => current.toDay(first(true), '2025-11-03')('all'))
      expect(ends(api.update.mock.calls[0][0].components[0])).toEqual([
        '20251103T140000Z',
        '20251103T150000Z',
      ])
    })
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

  describe('a series whose rule names its weekday, dragged to another', () => {
    // 09:00 on Mondays from 21 September 2026; the 28th's dragged.
    const plain = (name: string, value: string) => ({ name, params: {}, value })
    const tzid = (name: string, value: string) => ({
      name,
      params: { TZID: [ZONE] },
      value,
    })
    const weekly: Component = {
      name: 'VEVENT',
      properties: [
        plain('UID', 'uid-1@mochi'),
        plain('SUMMARY', 'Standup'),
        tzid('DTSTART', '20260921T090000'),
        tzid('DTEND', '20260921T100000'),
        plain('RRULE', 'FREQ=WEEKLY;BYDAY=MO'),
      ],
      components: [],
    }
    const monday = () => occurrence(at('20260928T090000'), true)
    const rule = (component: Component) => [
      propertyValue(component, 'DTSTART'),
      propertyValue(component, 'RRULE'),
    ]

    it.each([
      ['by a day', 'toDay', '20260922T090000Z'],
      ['by a day and to another time', 'toTime', '20260922T080000Z'],
    ] as const)(
      'repeats on the day it is moved to, "All events", %s',
      async (_, how, start) => {
        api.get.mockResolvedValue(stored([weekly], true))
        const { current } = mover()
        await act(() =>
          how === 'toDay'
            ? current.toDay(monday(), '2026-09-29')('all')
            : current.toTime(
                monday(),
                at('20260929T080000'),
                at('20260929T090000')
              )('all')
        )
        const written = api.update.mock.calls[0][0]
        expect(rule(written.components[0])).toEqual([
          start,
          'FREQ=WEEKLY;BYDAY=TU',
        ])
      }
    )

    it('repeats on the day it is moved to from there on, "This and following"', async () => {
      api.get.mockResolvedValue(stored([weekly], true))
      const { current } = mover()
      await act(() => current.toDay(monday(), '2026-09-29')('following'))
      const { components, following } = api.split.mock.calls[0][0] as {
        components: Component[]
        following: Component[]
      }
      expect(rule(following[0])).toEqual([
        '20260929T090000Z',
        'FREQ=WEEKLY;BYDAY=TU',
      ])
      expect(propertyValue(components[0], 'RRULE')).toBe(
        'FREQ=WEEKLY;BYDAY=MO;UNTIL=20260928T085959Z'
      )
    })

    it('keeps its days when only its time changes', async () => {
      api.get.mockResolvedValue(stored([weekly], true))
      const { current } = mover()
      await act(() =>
        current.toTime(
          monday(),
          at('20260928T150000'),
          at('20260928T160000')
        )('all')
      )
      const written = api.update.mock.calls[0][0]
      expect(rule(written.components[0])).toEqual([
        '20260921T150000Z',
        'FREQ=WEEKLY;BYDAY=MO',
      ])
    })

    it.each(['all', 'following'] as const)(
      'is copied to the day it is dropped on with a rule of its own, the original kept (%s)',
      async (scope) => {
        api.get.mockResolvedValue(stored([weekly], true))
        const { current } = mover()
        await act(() =>
          current.toDay(monday(), '2026-09-29', { copy: true })(scope)
        )
        const copied =
          scope === 'all'
            ? (api.create.mock.calls[0][0] as { components: Component[] })
                .components
            : (api.split.mock.calls[0][0] as { following: Component[] })
                .following
        expect(propertyValue(copied[0], 'RRULE')).toBe('FREQ=WEEKLY;BYDAY=TU')
        expect(api.update).not.toHaveBeenCalled()
      }
    )

    it('keeps its rule when one occurrence is moved alone', async () => {
      api.get.mockResolvedValue(stored([weekly], true))
      const { current } = mover()
      await act(() => current.toDay(monday(), '2026-09-29')('one'))
      const written = api.update.mock.calls[0][0]
      expect(rule(written.components[0])).toEqual([
        '20260921T090000',
        'FREQ=WEEKLY;BYDAY=MO',
      ])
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
    expect(propertyValue(moved[0], 'DTSTART')).toBe('20260916T100000Z')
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

  it("draws a series the listing names UTC on UTC's clock when it is dragged across London's change of clocks", () => {
    // Daily at 09:00 UTC: Saturday 24 October 2026 is 10:00 in London's
    // summer time and Monday the 26th 09:00 in its winter time. Saturday's,
    // dropped at 10:00 on Sunday the 25th in winter time, is 25 hours on by
    // UTC's clock, which the series repeats on and the write moves it by,
    // and a day on by London's.
    user.zone = 'Europe/London'
    pending()
    const utc = (text: string) => Date.parse(text) / 1000
    const days = ['2026-10-24T09:00:00Z', '2026-10-26T09:00:00Z'].map(
      (text) => ({
        ...occurrence(utc(text), true),
        zone: { start: 'UTC', finish: 'UTC' },
      })
    )
    const range = ['20261019T000000', '20261102T000000'] as const
    const client = held(days, range)
    const listing = shows(client, range)
    const { current } = mover(undefined, false, client)
    act(() => {
      void current.toTime(
        days[0],
        utc('2026-10-25T10:00:00Z'),
        utc('2026-10-25T11:00:00Z')
      )('all')
    })
    expect(starts(listing)).toEqual([
      utc('2026-10-25T10:00:00Z'),
      utc('2026-10-27T10:00:00Z'),
    ])
  })

  it.each([
    ['a one-off event', false, ['2025-11-03T15:00:00Z']],
    [
      'a series moved whole',
      true,
      ['2025-11-03T14:00:00Z', '2025-11-04T14:00:00Z'],
    ],
  ] as const)(
    "draws %s written in UTC dragged across New York's change of clocks as the write puts it",
    (_, recurring, drawn) => {
      // 14:00 UTC on 1 November 2025 is 10:00 in New York's summer time,
      // and 15:00 UTC 10:00 on the 3rd in its winter time: one event moves
      // by the user's clock, and a series by UTC's, which it repeats on.
      user.zone = 'America/New_York'
      pending()
      const utc = (text: string) => Date.parse(text) / 1000
      const days = (
        recurring
          ? ['2025-11-01T14:00:00Z', '2025-11-02T14:00:00Z']
          : ['2025-11-01T14:00:00Z']
      ).map((text) => ({
        ...occurrence(utc(text), recurring),
        zone: { start: 'UTC', finish: 'UTC' },
      }))
      const range = ['20251027T000000', '20251110T000000'] as const
      const client = held(days, range)
      const listing = shows(client, range)
      const { current } = mover(undefined, false, client)
      act(() => {
        void current.toDay(days[0], '2025-11-03')('all')
      })
      expect(starts(listing)).toEqual(drawn.map(utc))
    }
  )

  it.each([
    ['a one-off event', false, 'all'],
    ['one occurrence alone', true, 'one'],
    ['a series moved whole', true, 'all'],
    ['a series moved from there on', true, 'following'],
  ] as const)(
    'draws %s ending at the second 01:30 with the hour it lasts when it is dragged a day on',
    (_, recurring, scope) => {
      // London's 01:00 to 02:00 comes round twice on 27 October 2024: an
      // hour from the first 01:30, 00:30Z, ends at the second, 01:30Z. The
      // 28th's runs from 01:30 to 02:30, as the write puts it.
      user.zone = 'Europe/London'
      pending()
      const utc = (text: string) => Date.parse(text) / 1000
      const first = {
        ...occurrence(utc('2024-10-27T00:30:00Z'), recurring),
        zone: { start: 'Europe/London', finish: 'Europe/London' },
      }
      const range = ['20241021T000000', '20241104T000000'] as const
      const client = held([first], range)
      const listing = shows(client, range)
      const { current } = mover(undefined, false, client)
      act(() => {
        void current.toDay(first, '2024-10-28')(scope)
      })
      expect(shown(listing).map(([start, finish]) => [start, finish])).toEqual([
        [utc('2024-10-28T01:30:00Z'), utc('2024-10-28T02:30:00Z')],
      ])
    }
  )

  describe('a series on a weekday of the month, dragged to another day', () => {
    // The second Tuesday from 8 September 2026: 13 October and 10 November.
    // October's dragged to Friday the 16th, the third Friday, September's
    // start goes to its third Friday, the 18th (#301), which November's is
    // the 20th.
    const plain = (name: string, value: string) => ({ name, params: {}, value })
    const tzid = (name: string, value: string) => ({
      name,
      params: { TZID: [ZONE] },
      value,
    })
    const monthly: Component = {
      name: 'VEVENT',
      properties: [
        plain('UID', 'uid-1@mochi'),
        plain('SUMMARY', 'Standup'),
        tzid('DTSTART', '20260908T090000'),
        tzid('DTEND', '20260908T100000'),
        plain('RRULE', 'FREQ=MONTHLY;BYDAY=2TU'),
      ],
      components: [],
    }
    const range = ['20260901T000000', '20261130T000000'] as const
    const days = () =>
      ['20260908T090000', '20261013T090000', '20261110T090000'].map((day) => ({
        ...occurrence(at(day), true),
        zone: { start: ZONE, finish: ZONE },
      }))

    it.each([
      [
        'toDay',
        ['20260918T090000', '20261016T090000', '20261120T090000'],
        3600,
      ],
      [
        'toTime',
        ['20260918T080000', '20261016T080000', '20261120T080000'],
        7200,
      ],
    ] as const)(
      'draws it where the write puts it once the event is read (%s)',
      async (how, drawn, length) => {
        const listed = days()
        const client = held(listed, range)
        const view = shows(client, range)
        const answer = pending()
        api.update.mockImplementation(() => new Promise(() => {}))
        const { current } = mover(undefined, false, client)
        act(() => {
          void (
            how === 'toDay'
              ? current.toDay(listed[1], '2026-10-16')
              : current.toTime(
                  listed[1],
                  at('20261016T080000'),
                  at('20261016T100000')
                )
          )('all')
        })
        await waitFor(() => expect(api.get).toHaveBeenCalled())
        answer(stored([monthly], true))
        await waitFor(() => expect(api.update).toHaveBeenCalled())
        const body = api.update.mock.calls[0][0] as { components: Component[] }
        expect(propertyValue(body.components[0], 'RRULE')).toBe(
          'FREQ=MONTHLY;BYDAY=3FR'
        )
        await waitFor(() =>
          expect(shown(view).map(([start, finish]) => [start, finish])).toEqual(
            drawn.map((day) => [at(day), at(day) + length])
          )
        )
      }
    )

    it('draws an override moved off its occurrence along with that occurrence once the event is read', async () => {
      // 8 December's, the second Tuesday, moved to 11:00 on the 9th: the
      // third Friday of December is the 18th, ten days on, so it goes to
      // 11:00 on the 19th, where three days on it would be the 12th.
      const late: Component = {
        name: 'VEVENT',
        properties: [
          plain('UID', 'uid-1@mochi'),
          plain('SUMMARY', 'Standup, late'),
          tzid('RECURRENCE-ID', '20261208T090000'),
          tzid('DTSTART', '20261209T110000'),
          tzid('DTEND', '20261209T120000'),
        ],
        components: [],
      }
      const listed = [
        ...days(),
        {
          ...occurrence(at('20261209T110000'), true),
          exception: true,
          occurrence: at('20261208T090000'),
          zone: { start: ZONE, finish: ZONE },
        },
      ]
      const range = ['20260901T000000', '20270201T000000'] as const
      const client = held(listed, range)
      const view = shows(client, range)
      const answer = pending()
      api.update.mockImplementation(() => new Promise(() => {}))
      const { current } = mover(undefined, false, client)
      act(() => {
        void current.toDay(listed[1], '2026-10-16')('all')
      })
      await waitFor(() => expect(api.get).toHaveBeenCalled())
      answer(stored([monthly, late], true))
      await waitFor(() => expect(api.update).toHaveBeenCalled())
      const body = api.update.mock.calls[0][0] as { components: Component[] }
      expect([
        propertyValue(body.components[1], 'RECURRENCE-ID'),
        propertyValue(body.components[1], 'DTSTART'),
      ]).toEqual(['20261218T090000Z', '20261219T110000Z'])
      await waitFor(() => expect(starts(view)).toContain(at('20261219T110000')))
      expect(starts(view)).not.toContain(at('20261212T110000'))
    })

    it('draws it so from there on', async () => {
      // October's dropped on Friday the 16th, its third, which November's
      // is the 20th.
      const listed = days()
      const client = held(listed, range)
      const view = shows(client, range)
      const answer = pending()
      api.split.mockImplementation(() => new Promise(() => {}))
      const { current } = mover(undefined, false, client)
      act(() => {
        void current.toDay(listed[1], '2026-10-16')('following')
      })
      await waitFor(() => expect(api.get).toHaveBeenCalled())
      answer(stored([monthly], true))
      await waitFor(() => expect(api.split).toHaveBeenCalled())
      const body = api.split.mock.calls[0][0] as { following: Component[] }
      expect(propertyValue(body.following[0], 'RRULE')).toBe(
        'FREQ=MONTHLY;BYDAY=3FR'
      )
      await waitFor(() =>
        expect(starts(view)).toEqual(
          ['20260908T090000', '20261016T090000', '20261120T090000'].map(at)
        )
      )
    })
  })

  describe('a series with an override of its own length, moved whole', () => {
    // Daily at 09:00 from Monday 14 September 2026, Wednesday's moved to
    // 14:00 for half an hour.
    const plain = (name: string, value: string) => ({ name, params: {}, value })
    const tzid = (name: string, value: string) => ({
      name,
      params: { TZID: [ZONE] },
      value,
    })
    const master: Component = {
      name: 'VEVENT',
      properties: [
        plain('UID', 'uid-1@mochi'),
        plain('SUMMARY', 'Standup'),
        tzid('DTSTART', '20260914T090000'),
        tzid('DTEND', '20260914T100000'),
        plain('RRULE', 'FREQ=DAILY'),
      ],
      components: [],
    }
    const late: Component = {
      name: 'VEVENT',
      properties: [
        plain('UID', 'uid-1@mochi'),
        plain('SUMMARY', 'Standup, late'),
        tzid('RECURRENCE-ID', '20260916T090000'),
        tzid('DTSTART', '20260916T140000'),
        tzid('DTEND', '20260916T143000'),
      ],
      components: [],
    }

    it.each([
      [
        'resized to end at 11:00',
        '20260914T090000',
        ['20260916T140000', '20260916T143000'],
      ],
      [
        'moved an hour on',
        '20260914T100000',
        ['20260916T150000', '20260916T153000'],
      ],
    ])(
      'draws the override for as long as it lasts, as the write leaves it: Monday %s',
      async (_, opens, drawn) => {
        const days = [
          ...['20260914T090000', '20260915T090000'].map((day) =>
            occurrence(at(day), true)
          ),
          {
            ...occurrence(at('20260916T140000'), true),
            finish: at('20260916T143000'),
            exception: true,
            occurrence: at('20260916T090000'),
          },
        ]
        const client = held(days)
        const view = shows(client)
        const answer = pending()
        api.update.mockImplementation(() => new Promise(() => {}))
        const { current } = mover(undefined, false, client)
        act(() => {
          void current.toTime(days[0], at(opens), at('20260914T110000'))('all')
        })
        await waitFor(() => expect(api.get).toHaveBeenCalled())
        answer(stored([master, late], true))
        await waitFor(() => expect(api.update).toHaveBeenCalled())
        const body = api.update.mock.calls[0][0] as { components: Component[] }
        expect([
          read(body.components[1], 'DTSTART'),
          read(body.components[1], 'DTEND'),
        ]).toEqual(drawn)
        const exception = listed(view).find((o) => o.exception)!
        expect([exception.start, exception.finish]).toEqual(drawn.map(at))
      }
    )

    it.each([
      // Its own end set to 15:00: the series lasts half an hour longer, and
      // the override stays as it is.
      [
        'resized',
        ['20260916T140000', '20260916T150000'],
        ['20260914T090000', '20260914T103000'],
        ['20260916T140000', '20260916T143000'],
      ],
      // Dropped an hour on: the series moves an hour, for as long as it lasts,
      // and the override with it, for as long as it lasts.
      [
        'dragged an hour on',
        ['20260916T150000', '20260916T153000'],
        ['20260914T100000', '20260914T110000'],
        ['20260916T150000', '20260916T153000'],
      ],
    ])(
      'writes and draws the series for as long as it lasts, with the override %s for every occurrence',
      async (_, [opens, closes], series, override) => {
        const days = [
          ...['20260914T090000', '20260915T090000'].map((day) =>
            occurrence(at(day), true)
          ),
          {
            ...occurrence(at('20260916T140000'), true),
            finish: at('20260916T143000'),
            exception: true,
            occurrence: at('20260916T090000'),
          },
        ]
        const client = held(days)
        const view = shows(client)
        const answer = pending()
        api.update.mockImplementation(() => new Promise(() => {}))
        const { current } = mover(undefined, false, client)
        act(() => {
          void current.toTime(days[2], at(opens), at(closes))('all')
        })
        await waitFor(() => expect(api.get).toHaveBeenCalled())
        answer(stored([master, late], true))
        await waitFor(() => expect(api.update).toHaveBeenCalled())
        const body = api.update.mock.calls[0][0] as { components: Component[] }
        expect(
          [body.components[0], body.components[1]].map((component) => [
            read(component, 'DTSTART'),
            read(component, 'DTEND'),
          ])
        ).toEqual([series, override])
        const drawn = listed(view)
        const plain = drawn.find((o) => !o.exception)!
        const exception = drawn.find((o) => o.exception)!
        expect([
          [plain.start, plain.finish],
          [exception.start, exception.finish],
        ]).toEqual([series.map(at), override.map(at)])
      }
    )

    it.each([
      // Its own end set to 15:00: the series from it lasts half an hour
      // longer, and the override stays as it is.
      [
        'resized',
        ['20260916T140000', '20260916T150000'],
        ['20260916T090000', '20260916T103000'],
        ['20260916T140000', '20260916T143000'],
      ],
      // Dropped an hour on: the series from it moves an hour, for as long as
      // it lasts, and the override with it, for as long as it lasts.
      [
        'dragged an hour on',
        ['20260916T150000', '20260916T153000'],
        ['20260916T100000', '20260916T110000'],
        ['20260916T150000', '20260916T153000'],
      ],
    ])(
      'writes and draws the series from it for as long as it lasts, with the override %s for it and those after it',
      async (_, [opens, closes], series, override) => {
        const days = [
          ...['20260914T090000', '20260915T090000'].map((day) =>
            occurrence(at(day), true)
          ),
          {
            ...occurrence(at('20260916T140000'), true),
            finish: at('20260916T143000'),
            exception: true,
            occurrence: at('20260916T090000'),
          },
          occurrence(at('20260917T090000'), true),
        ]
        const client = held(days)
        const view = shows(client)
        const answer = pending()
        api.split.mockImplementation(() => new Promise(() => {}))
        const { current } = mover(undefined, false, client)
        act(() => {
          void current.toTime(days[2], at(opens), at(closes))('following')
        })
        await waitFor(() => expect(api.get).toHaveBeenCalled())
        answer(stored([master, late], true))
        await waitFor(() => expect(api.split).toHaveBeenCalled())
        const body = api.split.mock.calls[0][0] as { following: Component[] }
        expect(
          [body.following[0], body.following[1]].map((component) => [
            read(component, 'DTSTART'),
            read(component, 'DTEND'),
          ])
        ).toEqual([series, override])
        const drawn = listed(view)
        const after = drawn.find(
          (o) => !o.exception && o.start > at('20260916T120000')
        )!
        const exception = drawn.find((o) => o.exception)!
        expect([
          [after.start - 86400, after.finish - 86400],
          [exception.start, exception.finish],
        ]).toEqual([series.map(at), override.map(at)])
      }
    )
  })

  describe('a series dragged by an override whose all-day setting is not its own', () => {
    const plain = (name: string, value: string) => ({ name, params: {}, value })
    const tzid = (name: string, value: string) => ({
      name,
      params: { TZID: [ZONE] },
      value,
    })
    const date = (name: string, value: string) => ({
      name,
      params: { VALUE: ['DATE'] },
      value,
    })
    const length = (component: Component) =>
      ['DTEND', 'DTSTART']
        .map(
          (name) =>
            propertyInstant(
              component.properties.find((item) => item.name === name)!,
              ZONE
            )!.seconds
        )
        .reduce((finish, start) => finish - start)

    it('writes and draws a timed series a day long, dragged into the all-day band by an override over two days', async () => {
      // Daily at 09:00 for an hour from Monday 14 September 2026;
      // Wednesday's made to run on to 10:00 on Thursday, dropped on Friday.
      const master: Component = {
        name: 'VEVENT',
        properties: [
          plain('UID', 'uid-1@mochi'),
          plain('SUMMARY', 'Standup'),
          tzid('DTSTART', '20260914T090000'),
          tzid('DTEND', '20260914T100000'),
          plain('RRULE', 'FREQ=DAILY'),
        ],
        components: [],
      }
      const long: Component = {
        name: 'VEVENT',
        properties: [
          plain('UID', 'uid-1@mochi'),
          plain('SUMMARY', 'Standup, long'),
          tzid('RECURRENCE-ID', '20260916T090000'),
          tzid('DTSTART', '20260916T090000'),
          tzid('DTEND', '20260917T100000'),
        ],
        components: [],
      }
      const days = [
        occurrence(at('20260914T090000'), true),
        {
          ...occurrence(at('20260916T090000'), true),
          finish: at('20260917T100000'),
          exception: true,
          occurrence: at('20260916T090000'),
        },
      ]
      const client = held(days)
      const view = shows(client)
      const answer = pending()
      api.update.mockImplementation(() => new Promise(() => {}))
      const { current } = mover(undefined, false, client)
      act(() => {
        void current.toAllday(days[1], '2026-09-18')('all')
      })
      await waitFor(() => expect(api.get).toHaveBeenCalled())
      answer(stored([master, long], true))
      await waitFor(() => expect(api.update).toHaveBeenCalled())
      const body = api.update.mock.calls[0][0] as { components: Component[] }
      const series = listed(view).find((o) => !o.exception)!
      expect([
        propertyValue(body.components[0], 'DTSTART'),
        propertyValue(body.components[0], 'DTEND'),
        series.finish - series.start,
      ]).toEqual(['20260916', '20260917', 86400])
    })

    // Daily all day from Monday 14 September 2026; Wednesday's made 09:00
    // to 10:00.
    const holiday: Component = {
      name: 'VEVENT',
      properties: [
        plain('UID', 'uid-1@mochi'),
        plain('SUMMARY', 'Holiday'),
        date('DTSTART', '20260914'),
        date('DTEND', '20260915'),
        plain('RRULE', 'FREQ=DAILY'),
      ],
      components: [],
    }
    const hour: Component = {
      name: 'VEVENT',
      properties: [
        plain('UID', 'uid-1@mochi'),
        plain('SUMMARY', 'Holiday, an hour'),
        date('RECURRENCE-ID', '20260916'),
        tzid('DTSTART', '20260916T090000'),
        tzid('DTEND', '20260916T100000'),
      ],
      components: [],
    }

    it.each([
      ['a day long, dragged an hour on', '20260916T100000', 86400],
      ['an hour longer, resized to end at 11:00', '20260916T090000', 90000],
    ])(
      'writes an all-day series %s on the grid by an override of an hour',
      async (_, opens, lasts) => {
        const instance = {
          ...occurrence(at('20260916T090000'), true),
          exception: true,
          occurrence: at('20260916T000000'),
        }
        const client = held([instance])
        const answer = pending()
        api.update.mockImplementation(() => new Promise(() => {}))
        const { current } = mover(undefined, false, client)
        act(() => {
          void current.toTime(instance, at(opens), at('20260916T110000'))('all')
        })
        await waitFor(() => expect(api.get).toHaveBeenCalled())
        answer(stored([holiday, hour], true))
        await waitFor(() => expect(api.update).toHaveBeenCalled())
        const body = api.update.mock.calls[0][0] as { components: Component[] }
        expect(length(body.components[0])).toBe(lasts)
      }
    )
  })

  describe('a monthly series dragged by an override, judged on its occurrence', () => {
    // Monthly at 10:00 from 15 January 2025, June's excluded; February's
    // shown on the 17th at 12:00, dragged to 18 March: its occurrence goes
    // from the 15th to 16 March, so the series is the 16th from 16
    // February, and the override lands on 18 March at 12:00.
    const plain = (name: string, value: string) => ({ name, params: {}, value })
    const tzid = (name: string, value: string) => ({
      name,
      params: { TZID: [ZONE] },
      value,
    })
    const monthly: Component = {
      name: 'VEVENT',
      properties: [
        plain('UID', 'uid-1@mochi'),
        plain('SUMMARY', 'Standup'),
        tzid('DTSTART', '20250115T100000'),
        tzid('DTEND', '20250115T110000'),
        plain('RRULE', 'FREQ=MONTHLY'),
        tzid('EXDATE', '20250615T100000'),
      ],
      components: [],
    }
    const moved: Component = {
      name: 'VEVENT',
      properties: [
        plain('UID', 'uid-1@mochi'),
        plain('SUMMARY', 'Standup, moved'),
        tzid('RECURRENCE-ID', '20250215T100000'),
        tzid('DTSTART', '20250217T120000'),
        tzid('DTEND', '20250217T130000'),
      ],
      components: [],
    }
    const range = ['20250101T000000', '20250501T000000'] as const

    it.each([
      [
        'by the day',
        (current: ReturnType<typeof useEventMove>, instance: Instance) =>
          current.toDay(instance, '2025-03-18')('all'),
      ],
      [
        'by the time',
        (current: ReturnType<typeof useEventMove>, instance: Instance) =>
          current.toTime(
            instance,
            at('20250318T120000'),
            at('20250318T130000'),
            undefined,
            { day: '2025-03-18', minutes: 720 }
          )('all'),
      ],
    ])('moves the series by months, dragged %s', async (_, drag) => {
      const days: Instance[] = [
        occurrence(at('20250115T100000'), true),
        {
          ...occurrence(at('20250217T120000'), true),
          exception: true,
          occurrence: at('20250215T100000'),
        },
        occurrence(at('20250315T100000'), true),
        occurrence(at('20250415T100000'), true),
      ]
      const client = held(days, range)
      const view = shows(client, range)
      const answer = pending()
      api.update.mockImplementation(() => new Promise(() => {}))
      const { current } = mover(undefined, false, client)
      act(() => {
        void drag(current, days[1])
      })
      await waitFor(() => expect(api.get).toHaveBeenCalled())
      answer(stored([monthly, moved], true))
      await waitFor(() => expect(api.update).toHaveBeenCalled())
      const body = api.update.mock.calls[0][0] as { components: Component[] }
      expect([
        read(body.components[0], 'DTSTART'),
        read(body.components[0], 'EXDATE'),
        read(body.components[1], 'RECURRENCE-ID'),
        read(body.components[1], 'DTSTART'),
      ]).toEqual([
        '20250216T100000',
        '20250716T100000',
        '20250316T100000',
        '20250318T120000',
      ])
      // A month on: January's on 16 February, the override where it was
      // dropped, March's on 16 April, and April's past the range.
      await waitFor(() =>
        expect(starts(view)).toEqual(
          ['20250216T100000', '20250318T120000', '20250416T100000'].map(at)
        )
      )
    })
  })

  describe('a series dragged between the all-day band and the grid, its overrides in their own form', () => {
    const plain = (name: string, value: string) => ({ name, params: {}, value })
    const tzid = (name: string, value: string) => ({
      name,
      params: { TZID: [ZONE] },
      value,
    })
    const date = (name: string, value: string) => ({
      name,
      params: { VALUE: ['DATE'] },
      value,
    })
    // Daily at 09:00 for an hour from Monday 14 September 2026.
    const master: Component = {
      name: 'VEVENT',
      properties: [
        plain('UID', 'uid-1@mochi'),
        plain('SUMMARY', 'Standup'),
        tzid('DTSTART', '20260914T090000'),
        tzid('DTEND', '20260914T100000'),
        plain('RRULE', 'FREQ=DAILY'),
      ],
      components: [],
    }
    /** The override written, its start and end, and the one drawn. */
    const drawnAndWritten = async (
      override: Component,
      days: Instance[],
      move: (current: ReturnType<typeof useEventMove>) => Promise<void>
    ) => {
      const client = held(days)
      const view = shows(client)
      const answer = pending()
      api.update.mockImplementation(() => new Promise(() => {}))
      const { current } = mover(undefined, false, client)
      act(() => {
        void move(current)
      })
      await waitFor(() => expect(api.get).toHaveBeenCalled())
      answer(stored([master, override], true))
      await waitFor(() => expect(api.update).toHaveBeenCalled())
      const body = api.update.mock.calls[0][0] as { components: Component[] }
      const written = body.components.find((component) =>
        component.properties.some((item) => item.name === 'RECURRENCE-ID')
      )!
      const drawn = listed(view).find((o) => o.exception)!
      return {
        written: [read(written, 'DTSTART'), read(written, 'DTEND')],
        drawn: [drawn.allday, drawn.start, drawn.finish],
      }
    }

    it('draws a timed override dragged into the band at its own time, as the write moves it', async () => {
      // Wednesday's moved to 14:00, dragged into the band on Friday: the
      // series is all day from Wednesday 16th, and the override five hours
      // after Friday's start, 05:00.
      const late: Component = {
        name: 'VEVENT',
        properties: [
          plain('UID', 'uid-1@mochi'),
          plain('SUMMARY', 'Standup, late'),
          tzid('RECURRENCE-ID', '20260916T090000'),
          tzid('DTSTART', '20260916T140000'),
          tzid('DTEND', '20260916T150000'),
        ],
        components: [],
      }
      const days: Instance[] = [
        occurrence(at('20260914T090000'), true),
        {
          ...occurrence(at('20260916T140000'), true),
          exception: true,
          occurrence: at('20260916T090000'),
        },
      ]
      expect(
        await drawnAndWritten(late, days, (current) =>
          current.toAllday(days[1], '2026-09-18')('all')
        )
      ).toEqual({
        written: ['20260918T050000', '20260918T060000'],
        drawn: [false, at('20260918T050000'), at('20260918T060000')],
      })
    })

    it('draws an override at its own time where another occurrence is dragged into the band', async () => {
      // Wednesday's renamed at its own time; Monday's dragged into the band
      // on Tuesday: the series all day from Tuesday 15th, the override at
      // Thursday's start.
      const renamed: Component = {
        name: 'VEVENT',
        properties: [
          plain('UID', 'uid-1@mochi'),
          plain('SUMMARY', 'Standup, renamed'),
          tzid('RECURRENCE-ID', '20260916T090000'),
          tzid('DTSTART', '20260916T090000'),
          tzid('DTEND', '20260916T100000'),
        ],
        components: [],
      }
      const days: Instance[] = [
        occurrence(at('20260914T090000'), true),
        {
          ...occurrence(at('20260916T090000'), true),
          exception: true,
          occurrence: at('20260916T090000'),
        },
      ]
      expect(
        await drawnAndWritten(renamed, days, (current) =>
          current.toAllday(days[0], '2026-09-15')('all')
        )
      ).toEqual({
        written: ['20260917T000000', '20260917T010000'],
        drawn: [false, at('20260917T000000'), at('20260917T010000')],
      })
    })

    it('draws an all-day override all day where it is dragged onto the grid', async () => {
      // Wednesday's made all day, dragged onto 11:00 that day: the series
      // moves two hours, and the override stays all day on the 16th.
      const whole: Component = {
        name: 'VEVENT',
        properties: [
          plain('UID', 'uid-1@mochi'),
          plain('SUMMARY', 'Standup, all day'),
          tzid('RECURRENCE-ID', '20260916T090000'),
          date('DTSTART', '20260916'),
          date('DTEND', '20260917'),
        ],
        components: [],
      }
      const days: Instance[] = [
        occurrence(at('20260914T090000'), true),
        {
          ...occurrence(at('20260916T000000'), true),
          finish: at('20260917T000000'),
          allday: true,
          date: '2026-09-16',
          exception: true,
          occurrence: at('20260916T090000'),
        },
      ]
      expect(
        await drawnAndWritten(whole, days, (current) =>
          current.toTime(
            days[1],
            at('20260916T110000'),
            at('20260916T120000'),
            undefined,
            { day: '2026-09-16', minutes: 660 }
          )('all')
        )
      ).toEqual({
        written: ['20260916', '20260917'],
        drawn: [true, at('20260916T000000'), at('20260917T000000')],
      })
    })

    it('writes and draws an all-day override a day after its occurrence as many days on as its occurrence, the series dragged into the band', async () => {
      // Daily at 10:00 from Monday 5 October 2026; the 7th's made all day
      // on the 8th; Monday's dragged into the band on Tuesday the 6th: the
      // 7th's occurrence goes to the 8th, and the override to the 9th.
      const ten: Component = {
        name: 'VEVENT',
        properties: [
          plain('UID', 'uid-1@mochi'),
          plain('SUMMARY', 'Standup'),
          tzid('DTSTART', '20261005T100000'),
          tzid('DTEND', '20261005T110000'),
          plain('RRULE', 'FREQ=DAILY'),
        ],
        components: [],
      }
      const away: Component = {
        name: 'VEVENT',
        properties: [
          plain('UID', 'uid-1@mochi'),
          plain('SUMMARY', 'Standup, all day'),
          tzid('RECURRENCE-ID', '20261007T100000'),
          date('DTSTART', '20261008'),
          date('DTEND', '20261009'),
        ],
        components: [],
      }
      const days: Instance[] = [
        occurrence(at('20261005T100000'), true),
        {
          ...occurrence(at('20261008T000000'), true),
          finish: at('20261009T000000'),
          allday: true,
          date: '2026-10-08',
          exception: true,
          occurrence: at('20261007T100000'),
        },
      ]
      const range = ['20261005T000000', '20261012T000000'] as const
      const client = held(days, range)
      const view = shows(client, range)
      const answer = pending()
      api.update.mockImplementation(() => new Promise(() => {}))
      const { current } = mover(undefined, false, client)
      act(() => {
        void current.toAllday(days[0], '2026-10-06')('all')
      })
      const early = listed(view).find((o) => o.exception)!
      await waitFor(() => expect(api.get).toHaveBeenCalled())
      answer(stored([ten, away], true))
      await waitFor(() => expect(api.update).toHaveBeenCalled())
      const body = api.update.mock.calls[0][0] as { components: Component[] }
      const written = body.components.find((component) =>
        component.properties.some((item) => item.name === 'RECURRENCE-ID')
      )!
      const drawn = listed(view).find((o) => o.exception)!
      expect([
        propertyValue(written, 'RECURRENCE-ID'),
        propertyValue(written, 'DTSTART'),
        [early.allday, early.date],
        [drawn.allday, drawn.date],
      ]).toEqual([
        '20261008',
        '20261009',
        [true, '2026-10-09'],
        [true, '2026-10-09'],
      ])
    })

    it('writes and draws a timed series dragged onto the grid by its all-day override at the time it was dropped, as long as it is', async () => {
      // Weekly at 10:00 for two hours from Tuesday 6 October 2026; the
      // 13th's made all day, dropped at 15:00 that day: the series at 15:00
      // for two hours.
      const weekly: Component = {
        name: 'VEVENT',
        properties: [
          plain('UID', 'uid-1@mochi'),
          plain('SUMMARY', 'Standup'),
          tzid('DTSTART', '20261006T100000'),
          tzid('DTEND', '20261006T120000'),
          plain('RRULE', 'FREQ=WEEKLY'),
        ],
        components: [],
      }
      const whole: Component = {
        name: 'VEVENT',
        properties: [
          plain('UID', 'uid-1@mochi'),
          plain('SUMMARY', 'Standup, all day'),
          tzid('RECURRENCE-ID', '20261013T100000'),
          date('DTSTART', '20261013'),
          date('DTEND', '20261014'),
        ],
        components: [],
      }
      const days: Instance[] = [
        {
          ...occurrence(at('20261006T100000'), true),
          finish: at('20261006T120000'),
        },
        {
          ...occurrence(at('20261013T000000'), true),
          finish: at('20261014T000000'),
          allday: true,
          date: '2026-10-13',
          exception: true,
          occurrence: at('20261013T100000'),
        },
      ]
      const range = ['20261005T000000', '20261019T000000'] as const
      const client = held(days, range)
      const view = shows(client, range)
      const answer = pending()
      api.update.mockImplementation(() => new Promise(() => {}))
      const { current } = mover(undefined, false, client)
      act(() => {
        void current.toTime(
          days[1],
          at('20261013T150000'),
          at('20261013T160000'),
          undefined,
          { day: '2026-10-13', minutes: 900 }
        )('all')
      })
      await waitFor(() => expect(api.get).toHaveBeenCalled())
      answer(stored([weekly, whole], true))
      await waitFor(() => expect(api.update).toHaveBeenCalled())
      const body = api.update.mock.calls[0][0] as { components: Component[] }
      const series = listed(view).find((o) => !o.exception)!
      expect([
        read(body.components[0], 'DTSTART'),
        read(body.components[0], 'DTEND'),
        series.start,
        series.finish,
      ]).toEqual([
        '20261006T150000',
        '20261006T170000',
        at('20261006T150000'),
        at('20261006T170000'),
      ])
    })

    it('writes an all-day series dropped in the band by its timed override as many days long as it is', async () => {
      // All day on Mondays for two days from 5 October 2026; the 12th's
      // moved to 10:00 on the 13th, dropped in the band on the 14th: the
      // series a day on, from the 6th to the 8th.
      const holiday: Component = {
        name: 'VEVENT',
        properties: [
          plain('UID', 'uid-1@mochi'),
          plain('SUMMARY', 'Holiday'),
          date('DTSTART', '20261005'),
          date('DTEND', '20261007'),
          plain('RRULE', 'FREQ=WEEKLY'),
        ],
        components: [],
      }
      const hour: Component = {
        name: 'VEVENT',
        properties: [
          plain('UID', 'uid-1@mochi'),
          plain('SUMMARY', 'Holiday, an hour'),
          date('RECURRENCE-ID', '20261012'),
          tzid('DTSTART', '20261013T100000'),
          tzid('DTEND', '20261013T110000'),
        ],
        components: [],
      }
      const instance: Instance = {
        ...occurrence(at('20261013T100000'), true),
        exception: true,
        occurrence: at('20261012T000000'),
      }
      const client = held([instance])
      const answer = pending()
      api.update.mockImplementation(() => new Promise(() => {}))
      const { current } = mover(undefined, false, client)
      act(() => {
        void current.toAllday(instance, '2026-10-14')('all')
      })
      await waitFor(() => expect(api.get).toHaveBeenCalled())
      answer(stored([holiday, hour], true))
      await waitFor(() => expect(api.update).toHaveBeenCalled())
      const body = api.update.mock.calls[0][0] as { components: Component[] }
      expect([
        propertyValue(body.components[0], 'DTSTART'),
        propertyValue(body.components[0], 'DTEND'),
      ]).toEqual(['20261006', '20261008'])
    })

    it('draws an override read in its own zone where the series is dragged into the band and events show in their own zones', async () => {
      // Daily at 08:00 in Tokyo from Monday 14 September 2026, Wednesday's
      // moved to 14:00; Monday's dragged into the band a day on.
      const TOKYO = 'Asia/Tokyo'
      const tokyo = (name: string, value: string) => ({
        name,
        params: { TZID: [TOKYO] },
        value,
      })
      const inTokyo = (value: string) =>
        propertyInstant(tokyo('DTSTART', value), ZONE)!.seconds
      const daily: Component = {
        name: 'VEVENT',
        properties: [
          plain('UID', 'uid-1@mochi'),
          plain('SUMMARY', 'Standup'),
          tokyo('DTSTART', '20260914T080000'),
          tokyo('DTEND', '20260914T090000'),
          plain('RRULE', 'FREQ=DAILY'),
        ],
        components: [],
      }
      const late: Component = {
        name: 'VEVENT',
        properties: [
          plain('UID', 'uid-1@mochi'),
          plain('SUMMARY', 'Standup, late'),
          tokyo('RECURRENCE-ID', '20260916T080000'),
          tokyo('DTSTART', '20260916T140000'),
          tokyo('DTEND', '20260916T150000'),
        ],
        components: [],
      }
      const own = (start: number): Instance => ({
        ...occurrence(start, true),
        zone: { start: TOKYO, finish: TOKYO },
      })
      const days: Instance[] = [
        own(inTokyo('20260914T080000')),
        {
          ...own(inTokyo('20260916T140000')),
          exception: true,
          occurrence: inTokyo('20260916T080000'),
        },
      ]
      const range = ['20260910T000000', '20260921T000000'] as const
      const client = held(days, range)
      const view = shows(client, range)
      const answer = pending()
      api.update.mockImplementation(() => new Promise(() => {}))
      const { current } = mover(undefined, true, client)
      act(() => {
        void current.toAllday(days[0], '2026-09-15')('all')
      })
      await waitFor(() => expect(api.get).toHaveBeenCalled())
      answer(stored([daily, late], true))
      await waitFor(() => expect(api.update).toHaveBeenCalled())
      const body = api.update.mock.calls[0][0] as { components: Component[] }
      const written = body.components.find((component) =>
        component.properties.some((item) => item.name === 'RECURRENCE-ID')
      )!
      const drawn = listed(view).find((o) => o.exception)!
      expect(drawn.start).toBe(
        propertyInstant(
          written.properties.find((item) => item.name === 'DTSTART'),
          ZONE
        )!.seconds
      )
    })
  })

  describe('a monthly series dragged between the band and the grid, by months', () => {
    const plain = (name: string, value: string) => ({ name, params: {}, value })
    const tzid = (name: string, value: string) => ({
      name,
      params: { TZID: [ZONE] },
      value,
    })
    const date = (name: string, value: string) => ({
      name,
      params: { VALUE: ['DATE'] },
      value,
    })
    type Property = Component['properties'][number]
    /** A monthly series from `start` to `finish`, its overrides `more`. */
    const monthly = (
      start: Property,
      finish: Property,
      ...more: Component[]
    ): Component[] => [
      {
        name: 'VEVENT',
        properties: [
          plain('UID', 'uid-1@mochi'),
          plain('SUMMARY', 'Rent'),
          start,
          finish,
          plain('RRULE', 'FREQ=MONTHLY'),
        ],
        components: [],
      },
      ...more,
    ]
    // All day on the 30th from 30 April 2026, and from 30 January.
    const april = monthly(
      date('DTSTART', '20260430'),
      date('DTEND', '20260501')
    )
    const january = monthly(
      date('DTSTART', '20260130'),
      date('DTEND', '20260131')
    )
    /** The all-day occurrence on `day`, YYYYMMDD. */
    const whole = (day: string): Instance => ({
      ...occurrence(at(`${day}T000000`), true),
      finish: at(`${day}T000000`) + 86400,
      allday: true,
      date: `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`,
    })
    type Move = ReturnType<typeof useEventMove>

    it.each([
      // 30 July dragged to the 31st: from 31 May.
      [
        'an all-day series within the band',
        april,
        whole('20260730'),
        (current: Move, instance: Instance) =>
          current.toAllday(instance, '2026-07-31')('all'),
        '20260531',
      ],
      [
        'an all-day series onto the grid',
        april,
        whole('20260730'),
        (current: Move, instance: Instance) =>
          current.toTime(
            instance,
            at('20260731T090000'),
            at('20260731T100000'),
            undefined,
            { day: '2026-07-31', minutes: 540 }
          )('all'),
        '20260531T090000',
      ],
      // 30 June dragged to 1 July: from 1 February.
      [
        'an all-day series across a month within the band',
        january,
        whole('20260630'),
        (current: Move, instance: Instance) =>
          current.toAllday(instance, '2026-07-01')('all'),
        '20260201',
      ],
      [
        'a timed series into the band',
        monthly(
          tzid('DTSTART', '20260430T100000'),
          tzid('DTEND', '20260430T110000')
        ),
        occurrence(at('20260730T100000'), true),
        (current: Move, instance: Instance) =>
          current.toAllday(instance, '2026-07-31')('all'),
        '20260531',
      ],
      // An all-day override of 30 July dragged onto 31 July at 15:00.
      [
        'a timed series onto the grid by an all-day override',
        monthly(
          tzid('DTSTART', '20260430T100000'),
          tzid('DTEND', '20260430T110000'),
          {
            name: 'VEVENT',
            properties: [
              plain('UID', 'uid-1@mochi'),
              plain('SUMMARY', 'Rent, all day'),
              tzid('RECURRENCE-ID', '20260730T100000'),
              date('DTSTART', '20260730'),
              date('DTEND', '20260731'),
            ],
            components: [],
          }
        ),
        {
          ...whole('20260730'),
          exception: true,
          occurrence: at('20260730T100000'),
        },
        (current: Move, instance: Instance) =>
          current.toTime(
            instance,
            at('20260731T150000'),
            at('20260731T160000'),
            undefined,
            { day: '2026-07-31', minutes: 900 }
          )('all'),
        '20260531T150000',
      ],
      [
        'an all-day series into the band by a timed override',
        monthly(date('DTSTART', '20260430'), date('DTEND', '20260501'), {
          name: 'VEVENT',
          properties: [
            plain('UID', 'uid-1@mochi'),
            plain('SUMMARY', 'Rent, at 15:00'),
            date('RECURRENCE-ID', '20260730'),
            tzid('DTSTART', '20260730T150000'),
            tzid('DTEND', '20260730T160000'),
          ],
          components: [],
        }),
        {
          ...occurrence(at('20260730T150000'), true),
          exception: true,
          occurrence: at('20260730T000000'),
        },
        (current: Move, instance: Instance) =>
          current.toAllday(instance, '2026-07-31')('all'),
        '20260531',
      ],
    ] as const)(
      'moves %s by months',
      async (_, components, instance, drag, start) => {
        const range = ['20260727T000000', '20260803T000000'] as const
        const client = held([instance], range)
        const answer = pending()
        api.update.mockImplementation(() => new Promise(() => {}))
        const { current } = mover(undefined, false, client)
        act(() => {
          void drag(current, instance)
        })
        await waitFor(() => expect(api.get).toHaveBeenCalled())
        answer(stored([...components], true))
        await waitFor(() => expect(api.update).toHaveBeenCalled())
        const body = api.update.mock.calls[0][0] as { components: Component[] }
        expect(read(body.components[0], 'DTSTART')).toBe(start)
      }
    )

    it('writes and draws an all-day override by the days its occurrence moves, the series dragged into the band by months', async () => {
      // At 10:00 on the 30th from 30 April 2026, August's made all day on
      // its own day; 30 July dragged into the band on the 31st: the series
      // all day from 31 May, August's occurrence on the 31st, and the
      // override with it.
      const components = monthly(
        tzid('DTSTART', '20260430T100000'),
        tzid('DTEND', '20260430T110000'),
        {
          name: 'VEVENT',
          properties: [
            plain('UID', 'uid-1@mochi'),
            plain('SUMMARY', 'Rent, all day'),
            tzid('RECURRENCE-ID', '20260830T100000'),
            date('DTSTART', '20260830'),
            date('DTEND', '20260831'),
          ],
          components: [],
        }
      )
      const days: Instance[] = [
        occurrence(at('20260730T100000'), true),
        {
          ...whole('20260830'),
          exception: true,
          occurrence: at('20260830T100000'),
        },
      ]
      const range = ['20260727T000000', '20260907T000000'] as const
      const client = held(days, range)
      const view = shows(client, range)
      const answer = pending()
      api.update.mockImplementation(() => new Promise(() => {}))
      const { current } = mover(undefined, false, client)
      act(() => {
        void current.toAllday(days[0], '2026-07-31')('all')
      })
      await waitFor(() => expect(api.get).toHaveBeenCalled())
      answer(stored(components, true))
      await waitFor(() => expect(api.update).toHaveBeenCalled())
      const body = api.update.mock.calls[0][0] as { components: Component[] }
      const written = body.components.find((component) =>
        component.properties.some((item) => item.name === 'RECURRENCE-ID')
      )!
      await waitFor(() =>
        expect(
          listed(view)
            .filter((o) => o.exception)
            .map((o) => o.date)
        ).toEqual(['2026-08-31'])
      )
      expect(propertyValue(written, 'DTSTART')).toBe('20260831')
    })

    it('moves a series by as many days dragged by a date it lists at another time on a day its rule gives', async () => {
      // The 15th at 09:00 from 15 January 2026, 15 February at 14:00 listed
      // besides, dragged to 16 March: the series 29 days on, from 13
      // February, and the date listed where it was dropped.
      const [master] = monthly(
        tzid('DTSTART', '20260115T090000'),
        tzid('DTEND', '20260115T100000')
      )
      const fifteenth: Component = {
        ...master,
        properties: [...master.properties, tzid('RDATE', '20260215T140000')],
      }
      const instance = occurrence(at('20260215T140000'), true)
      const range = ['20260209T000000', '20260216T000000'] as const
      const client = held([instance], range)
      const answer = pending()
      api.update.mockImplementation(() => new Promise(() => {}))
      const { current } = mover(undefined, false, client)
      act(() => {
        void current.toDay(instance, '2026-03-16')('all')
      })
      await waitFor(() => expect(api.get).toHaveBeenCalled())
      answer(stored([fifteenth], true))
      await waitFor(() => expect(api.update).toHaveBeenCalled())
      const body = api.update.mock.calls[0][0] as { components: Component[] }
      expect([
        read(body.components[0], 'DTSTART'),
        read(body.components[0], 'RDATE'),
      ]).toEqual(['20260213T090000', '20260316T140000'])
    })
  })

  describe('a series dragged on one clock, as the round-7 rulings have them', () => {
    const TOKYO = 'Asia/Tokyo'
    const LONDON = 'Europe/London'
    const YORK = 'America/New_York'
    const RANGE = ['20200101T000000', '20300101T000000'] as const
    type Property = Component['properties'][number]
    type Move = ReturnType<typeof useEventMove>
    const plain = (name: string, value: string): Property => ({
      name,
      params: {},
      value,
    })
    const zoned =
      (zone: string) =>
      (name: string, value: string): Property => ({
        name,
        params: { TZID: [zone] },
        value,
      })
    const date = (name: string, value: string): Property => ({
      name,
      params: { VALUE: ['DATE'] },
      value,
    })
    const vevent = (summary: string, ...properties: Property[]): Component => ({
      name: 'VEVENT',
      properties: [
        plain('UID', 'uid-1@mochi'),
        plain('SUMMARY', summary),
        ...properties,
      ],
      components: [],
    })
    /** The instant the reading `value` names in `zone`. */
    const instant = (value: string, zone: string) =>
      propertyInstant(zoned(zone)('DTSTART', value), zone)!.seconds
    /** A timed occurrence at the reading `value` in `zone`, an hour long. */
    const timed = (value: string, zone: string): Instance => ({
      ...occurrence(instant(value, zone), true),
      zone: { start: zone, finish: zone },
    })
    /** The override all day on `day`, YYYYMMDD, of the occurrence at `replaced`. */
    const whole = (day: string, replaced: number): Instance => {
      const start = instant(`${day}T000000`, user.zone)
      return {
        ...occurrence(start, true),
        finish: start + 86400,
        allday: true,
        date: `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`,
        exception: true,
        occurrence: replaced,
      }
    }
    /** The day the override is drawn on, YYYYMMDD. */
    const day = (instances: Instance[]) =>
      instances.find((o) => o.exception)?.date?.replace(/-/g, '')
    const starts = (component: Component) =>
      propertyInstant(
        component.properties.find((item) => item.name === 'DTSTART'),
        ZONE
      )!.seconds

    /**
     * What `drag` of `instances` writes of `components`, the occurrences
     * drawn as it is dropped, and the listing drawn from then on.
     */
    async function run(
      components: Component[],
      instances: Instance[],
      drag: (current: Move) => unknown
    ) {
      const client = held(instances, RANGE)
      const view = shows(client, RANGE)
      const answer = pending()
      api.update.mockImplementation(() => new Promise(() => {}))
      const { current } = mover(undefined, false, client)
      act(() => {
        void drag(current)
      })
      const early = listed(view)
      await waitFor(() => expect(api.get).toHaveBeenCalled())
      answer(stored(components, true))
      await waitFor(() => expect(api.update).toHaveBeenCalled())
      const body = api.update.mock.calls[0][0] as { components: Component[] }
      const named = (component: Component) =>
        component.properties.some((item) => item.name === 'RECURRENCE-ID')
      return {
        master: body.components.find((component) => !named(component))!,
        override: body.components.find(named),
        early,
        view,
      }
    }

    describe('a monthly series in Tokyo dragged into the band, the user in UTC (#358)', () => {
      // At 08:00 in Tokyo on the 30th from 30 April 2026, drawn at 23:00 on
      // the 29th; July's dragged into the band on the 30th: all day on the
      // 30th from 30 April, as the day dropped on.
      const tokyo = zoned(TOKYO)
      const rent = (...more: Property[]) =>
        vevent(
          'Rent',
          tokyo('DTSTART', '20260430T080000'),
          tokyo('DTEND', '20260430T090000'),
          plain('RRULE', 'FREQ=MONTHLY'),
          ...more
        )
      const july = timed('20260730T080000', TOKYO)
      const band = (current: Move) =>
        current.toAllday(july, '2026-07-30')('all')

      it("keeps its start, and August's override on its occurrence", async () => {
        const noon = vevent(
          'Rent, at noon',
          tokyo('RECURRENCE-ID', '20260830T080000'),
          tokyo('DTSTART', '20260830T120000'),
          tokyo('DTEND', '20260830T130000')
        )
        const { master, override } = await run([rent(), noon], [july], band)
        expect([
          propertyValue(master, 'DTSTART'),
          override && propertyValue(override, 'SUMMARY'),
          override && propertyValue(override, 'RECURRENCE-ID'),
        ]).toEqual(['20260430', 'Rent, at noon', '20260830'])
      })

      it("keeps August's exclusion on its occurrence", async () => {
        const { master } = await run(
          [rent(tokyo('EXDATE', '20260830T080000'))],
          [july],
          band
        )
        expect([
          propertyValue(master, 'DTSTART'),
          master.properties
            .filter((item) => item.name === 'EXDATE')
            .map((item) => item.value),
        ]).toEqual(['20260430', ['20260830']])
      })

      it('draws July on the day dropped on', async () => {
        const { view } = await run([rent()], [july], band)
        await waitFor(() =>
          expect(listed(view).map((o) => o.date)).toEqual(['2026-07-30'])
        )
      })

      it("draws August's override all day where the write puts it, July's dragged to 10:00 on the 31st (#359)", async () => {
        // Dropped at 01:00 UTC on the 31st: a day and two hours on in Tokyo,
        // so the series is on the 31st from 31 May, and August's occurrence
        // on the 31st, which UTC reads two days on.
        const away = whole('20260830', instant('20260830T080000', TOKYO))
        const { override, view } = await run(
          [
            rent(),
            vevent(
              'Rent, all day',
              tokyo('RECURRENCE-ID', '20260830T080000'),
              date('DTSTART', '20260830'),
              date('DTEND', '20260831')
            ),
          ],
          [july, away],
          (current) =>
            current.toTime(
              july,
              at('20260731T010000'),
              at('20260731T020000'),
              undefined,
              { day: '2026-07-31', minutes: 60 }
            )('all')
        )
        expect(propertyValue(override!, 'DTSTART')).toBe('20260831')
        await waitFor(() => expect(day(listed(view))).toBe('20260831'))
      })
    })

    it('keeps the start of a series written in UTC dragged into the band, the user in New York (#358)', async () => {
      // At 02:00 UTC on the 30th from 30 April 2026, which New York reads
      // at 22:00 on the 29th; July's dragged into the band on the 30th.
      user.zone = YORK
      const july = timed('20260730T020000', 'UTC')
      const { master } = await run(
        [
          vevent(
            'Rent',
            plain('DTSTART', '20260430T020000Z'),
            plain('DTEND', '20260430T030000Z'),
            plain('RRULE', 'FREQ=MONTHLY')
          ),
        ],
        [july],
        (current) => current.toAllday(july, '2026-07-30')('all')
      )
      expect(propertyValue(master, 'DTSTART')).toBe('20260430')
    })

    describe('a series in Tokyo with an override all day, the user in UTC (#359, #360)', () => {
      // Daily at 08:00 in Tokyo from 14 September 2026, drawn at 23:00 the
      // day before; the 16th's made all day on the 16th.
      const tokyo = zoned(TOKYO)
      const components = [
        vevent(
          'Standup',
          tokyo('DTSTART', '20260914T080000'),
          tokyo('DTEND', '20260914T090000'),
          plain('RRULE', 'FREQ=DAILY')
        ),
        vevent(
          'Standup, all day',
          tokyo('RECURRENCE-ID', '20260916T080000'),
          date('DTSTART', '20260916'),
          date('DTEND', '20260917')
        ),
      ]
      const first = timed('20260914T080000', TOKYO)
      const away = () => whole('20260916', instant('20260916T080000', TOKYO))

      it.each([
        [
          'into the band two days on as it is drawn',
          (current: Move) => current.toAllday(first, '2026-09-15')('all'),
        ],
        [
          'two hours later in the grid',
          (current: Move) =>
            current.toTime(
              first,
              first.start + 7200,
              first.finish + 7200,
              undefined,
              { day: '2026-09-14', minutes: 60 }
            )('all'),
        ],
      ])(
        'draws the override on the day it is written on, the series dragged %s',
        async (_, drag) => {
          const { override, early, view } = await run(
            components,
            [first, away()],
            drag
          )
          const written = propertyValue(override!, 'DTSTART')
          expect(day(early)).toBe(written)
          await waitFor(() => expect(day(listed(view))).toBe(written))
        }
      )

      it('moves the series as far as the write does, dragged onto the grid by the override', async () => {
        // Dropped at 05:00 UTC on the 17th.
        const override = away()
        const { master, early } = await run(
          components,
          [first, override],
          (current) =>
            current.toTime(
              override,
              at('20260917T050000'),
              at('20260917T060000'),
              undefined,
              { day: '2026-09-17', minutes: 300 }
            )('all')
        )
        expect(early.find((o) => !o.exception)!.start).toBe(starts(master))
      })
    })

    describe('a series in another zone with an override all day, the user in London (#359, #369)', () => {
      const days = (value: string) =>
        `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`
      const band = (on: string) => (first: Instance) => (current: Move) =>
        current.toAllday(first, days(on))('all')
      const grid = (value: string) => (first: Instance) => (current: Move) =>
        current.toTime(
          first,
          instant(value, LONDON),
          instant(value, LONDON) + 3600,
          undefined,
          {
            day: days(value),
            minutes: Number(value.slice(9, 11)) * 60,
          }
        )('all')

      it.each([
        // Tuesdays at 22:00 in New York from 7 January 2025, read in London
        // at 03:00 the next day; 14 January's all day on its day.
        [
          'in New York into the band on 9 January',
          YORK,
          '20250107T220000',
          '20250114',
          band('20250109'),
          '20250116',
        ],
        [
          'in New York to 23:00 in London',
          YORK,
          '20250107T220000',
          '20250114',
          grid('20250107T230000'),
          '20250114',
        ],
        // Mondays at 07:00 in Tokyo from 6 January 2025, read in London at
        // 22:00 the day before; 13 January's all day on its day.
        [
          'in Tokyo into the band on 7 January',
          TOKYO,
          '20250106T070000',
          '20250113',
          band('20250107'),
          '20250114',
        ],
        [
          'in Tokyo to midnight in London',
          TOKYO,
          '20250106T070000',
          '20250113',
          grid('20250106T000000'),
          '20250113',
        ],
      ])(
        'writes and draws the override on one day, a series %s',
        async (_, zone, start, allday, drag, now) => {
          user.zone = LONDON
          const own = zoned(zone)
          const replaced = `${allday}${start.slice(8)}`
          const first = timed(start, zone)
          const { override, early, view } = await run(
            [
              vevent(
                'Standup',
                own('DTSTART', start),
                plain('DURATION', 'PT1H'),
                plain('RRULE', 'FREQ=WEEKLY')
              ),
              vevent(
                'Standup, all day',
                own('RECURRENCE-ID', replaced),
                date('DTSTART', allday),
                plain('DURATION', 'P1D')
              ),
            ],
            [first, whole(allday, instant(replaced, zone))],
            drag(first)
          )
          expect([
            propertyValue(override!, 'DTSTART'),
            day(early),
            day(listed(view)),
          ]).toEqual([now, now, now])
        }
      )
    })

    it('moves a series by months by its override of a reading the clocks skip, read as it names it (#362)', async () => {
      // Monthly on the 10th at 02:30 in New York from 10 February 2024; 10
      // March's, which the clocks skip, moved to 15:00 and dragged to 10
      // April: a month on, from 10 March.
      user.zone = YORK
      const york = zoned(YORK)
      const moved: Instance = {
        ...timed('20240310T150000', YORK),
        exception: true,
        occurrence: instant('20240310T023000', YORK),
      }
      const { master, override } = await run(
        [
          vevent(
            'Rent',
            york('DTSTART', '20240210T023000'),
            york('DTEND', '20240210T033000'),
            plain('RRULE', 'FREQ=MONTHLY')
          ),
          vevent(
            'Rent, later',
            york('RECURRENCE-ID', '20240310T023000'),
            york('DTSTART', '20240310T150000'),
            york('DTEND', '20240310T160000')
          ),
        ],
        [moved],
        (current) => current.toDay(moved, '2024-04-10')('all')
      )
      expect([
        propertyValue(master, 'DTSTART'),
        override && propertyValue(override, 'DTSTART'),
      ]).toEqual(['20240310T023000', '20240410T150000'])
    })

    it('moves an all-day series by months by its timed override dragged in the grid (#365)', async () => {
      // All day on the 30th from 30 April 2026, July's at 10:00 on its day,
      // dragged to 10:00 on the 31st: from 31 May, and the override on the
      // 31st.
      const moved: Instance = {
        ...occurrence(at('20260730T100000'), true),
        exception: true,
        occurrence: at('20260730T000000'),
      }
      const { master, override } = await run(
        [
          vevent(
            'Rent',
            date('DTSTART', '20260430'),
            date('DTEND', '20260501'),
            plain('RRULE', 'FREQ=MONTHLY')
          ),
          vevent(
            'Rent, at 10:00',
            date('RECURRENCE-ID', '20260730'),
            zoned(ZONE)('DTSTART', '20260730T100000'),
            zoned(ZONE)('DTEND', '20260730T110000')
          ),
        ],
        [moved],
        (current) =>
          current.toTime(
            moved,
            at('20260731T100000'),
            at('20260731T110000'),
            undefined,
            { day: '2026-07-31', minutes: 600 }
          )('all')
      )
      expect([
        read(master, 'DTSTART'),
        override && read(override, 'DTSTART'),
      ]).toEqual(['20260531T000000', '20260731T100000'])
    })

    describe('a series at 09:00:30, dragged (#372, #373)', () => {
      // Mondays at 09:00:30 in London from 5 January 2026.
      const london = zoned(LONDON)
      const master = vevent(
        'Standup',
        london('DTSTART', '20260105T090030'),
        london('DTEND', '20260105T100030'),
        plain('RRULE', 'FREQ=WEEKLY;BYDAY=MO')
      )
      const monday = (value: string): Instance => ({
        ...timed(value, LONDON),
        start: instant(value, LONDON) + 30,
        finish: instant(value, LONDON) + 3630,
      })
      const mondays = () =>
        ['20260105', '20260112', '20260119'].map((value) =>
          monday(`${value}T090000`)
        )

      it.each([
        [
          'by the time, the 12th to 10:00',
          (instance: Instance) => (current: Move) =>
            current.toTime(
              instance,
              instant('20260112T100000', LONDON),
              instant('20260112T110000', LONDON),
              undefined,
              { day: '2026-01-12', minutes: 600 }
            )('all'),
          ['20260105T100000', '20260112T100000', '20260119T100000'],
          '20260105T100030',
        ],
        [
          'by the day, the 12th to the 13th',
          (instance: Instance) => (current: Move) =>
            current.toDay(instance, '2026-01-13')('all'),
          ['20260106T090000', '20260113T090000', '20260120T090000'],
          '20260106T090030',
        ],
      ])(
        'writes and draws its occurrences with its seconds, moved %s',
        async (_, drag, drawn, written) => {
          user.zone = LONDON
          const shown = mondays()
          const { master: head, early } = await run(
            [master],
            shown,
            drag(shown[1])
          )
          expect([
            propertyValue(head, 'DTSTART'),
            early.map((o) => o.start),
          ]).toEqual([
            written,
            drawn.map((value) => instant(value, LONDON) + 30),
          ])
        }
      )

      it('writes and draws the series with its seconds, dropped on the grid by an override all day', async () => {
        // The 12th's made all day on its day, dropped at 15:00 on the 13th.
        user.zone = LONDON
        const away = whole('20260112', instant('20260112T090000', LONDON) + 30)
        const shown = [monday('20260105T090000'), away]
        const { master: head, early } = await run(
          [
            master,
            vevent(
              'Standup, all day',
              london('RECURRENCE-ID', '20260112T090030'),
              date('DTSTART', '20260112'),
              date('DTEND', '20260113')
            ),
          ],
          shown,
          (current) =>
            current.toTime(
              away,
              instant('20260113T150000', LONDON),
              instant('20260113T160000', LONDON),
              undefined,
              { day: '2026-01-13', minutes: 900 }
            )('all')
        )
        expect([
          propertyValue(head, 'DTSTART'),
          early.find((o) => !o.exception)!.start,
        ]).toEqual(['20260106T150030', instant('20260106T150000', LONDON) + 30])
      })
    })

    describe('as the round-8 rulings have them', () => {
      // The listings once the write has drawn what it puts where.
      const settled = async () =>
        act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 50))
        })

      describe('a timed series with a date listed earlier in the day than its start, dragged into the band (#376)', () => {
        // Mondays at 09:00 UTC from 14 September 2026, Wednesday the 16th
        // listed at 06:00.
        const utc = zoned(ZONE)
        const components = [
          vevent(
            'Standup',
            utc('DTSTART', '20260914T090000'),
            utc('DTEND', '20260914T100000'),
            plain('RRULE', 'FREQ=WEEKLY;BYDAY=MO'),
            utc('RDATE', '20260916T060000')
          ),
        ]

        it.each([
          [
            'Monday into the band on its day',
            0,
            '2026-09-14',
            ['20260914', ['20260916'], ['2026-09-14', '2026-09-16']],
          ],
          [
            'the date listed into the band on Friday',
            1,
            '2026-09-18',
            ['20260916', ['20260918'], ['2026-09-16', '2026-09-18']],
          ],
          [
            'Monday into the band a day on',
            0,
            '2026-09-15',
            ['20260915', ['20260917'], ['2026-09-15', '2026-09-17']],
          ],
        ] as const)(
          'writes and draws the date listed on its own day, %s',
          async (_, index, on, now) => {
            const shown = [
              timed('20260914T090000', ZONE),
              timed('20260916T060000', ZONE),
            ]
            const { master, early } = await run(components, shown, (current) =>
              current.toAllday(shown[index], on)('all')
            )
            expect([
              propertyValue(master, 'DTSTART'),
              master.properties
                .filter((item) => item.name === 'RDATE')
                .map((item) => item.value),
              early
                .filter((o) => o.allday)
                .map((o) => o.date)
                .sort(),
            ]).toEqual(now)
          }
        )
      })

      describe('a series in Tokyo dragged by its override in the grid, across a change of the user clocks (#377)', () => {
        // Daily at 09:00 in Tokyo from 20 March 2026, which is midnight in
        // London until its clocks go forward on the 29th; the 27th's
        // overridden.
        const tokyo = zoned(TOKYO)
        const london = zoned(LONDON)
        const daily = vevent(
          'Standup',
          tokyo('DTSTART', '20260320T090000'),
          tokyo('DTEND', '20260320T100000'),
          plain('RRULE', 'FREQ=DAILY')
        )

        it('draws the series where the write starts it, the override all day dropped at 10:00 on the 30th', async () => {
          user.zone = LONDON
          const first = timed('20260320T090000', TOKYO)
          const away = whole('20260327', instant('20260327T090000', TOKYO))
          const { master, early } = await run(
            [
              daily,
              vevent(
                'Standup, all day',
                tokyo('RECURRENCE-ID', '20260327T090000'),
                date('DTSTART', '20260327'),
                date('DTEND', '20260328')
              ),
            ],
            [first, away],
            (current) =>
              current.toTime(
                away,
                instant('20260330T100000', LONDON),
                instant('20260330T110000', LONDON),
                undefined,
                { day: '2026-03-30', minutes: 600 }
              )('all')
          )
          expect(early.find((o) => !o.exception)!.start).toBe(starts(master))
        })

        // The override at 02:00 in London, 11:00 in Tokyo.
        const moved = vevent(
          'Standup, moved',
          tokyo('RECURRENCE-ID', '20260327T090000'),
          london('DTSTART', '20260327T020000'),
          london('DTEND', '20260327T030000')
        )
        const aside = (): Instance => ({
          ...timed('20260327T020000', LONDON),
          exception: true,
          occurrence: instant('20260327T090000', TOKYO),
        })

        it('draws the series where the write starts it, the override timed in London dropped at 12:00 on the 30th', async () => {
          user.zone = LONDON
          const first = timed('20260320T090000', TOKYO)
          const away = aside()
          const { master, early } = await run(
            [daily, moved],
            [first, away],
            (current) =>
              current.toTime(
                away,
                instant('20260330T120000', LONDON),
                instant('20260330T130000', LONDON),
                undefined,
                { day: '2026-03-30', minutes: 720 }
              )('all')
          )
          expect(early.find((o) => !o.exception)!.start).toBe(starts(master))
        })

        it('draws the override timed in London where the write puts it, the series dragged in the month view', async () => {
          // The 20th's dropped on the 31st: eleven days on Tokyo's clock.
          user.zone = LONDON
          const first = timed('20260320T090000', TOKYO)
          const { override, early } = await run(
            [daily, moved],
            [first, aside()],
            (current) => current.toDay(first, '2026-03-31')('all')
          )
          expect([
            read(override!, 'DTSTART'),
            early.find((o) => o.exception)!.start,
          ]).toEqual(['20260407T030000', instant('20260407T030000', LONDON)])
        })
      })

      describe('a drop on the 02:30 row of the day New York skips, by a block all day (#378)', () => {
        const york = zoned(YORK)
        const drop = (instance: Instance) => (current: Move) =>
          current.toTime(
            instance,
            instant('20240310T023000', YORK),
            instant('20240310T023000', YORK) + 3600,
            undefined,
            { day: '2024-03-10', minutes: 150 }
          )('all')

        it('moves a timed series to 02:30 by its override all day, and draws it there', async () => {
          user.zone = YORK
          const first = timed('20240301T090000', YORK)
          const away = whole('20240305', instant('20240305T090000', YORK))
          const { master, early } = await run(
            [
              vevent(
                'Standup',
                york('DTSTART', '20240301T090000'),
                york('DTEND', '20240301T100000'),
                plain('RRULE', 'FREQ=DAILY')
              ),
              vevent(
                'Standup, all day',
                york('RECURRENCE-ID', '20240305T090000'),
                date('DTSTART', '20240305'),
                date('DTEND', '20240306')
              ),
            ],
            [first, away],
            drop(away)
          )
          expect([
            propertyValue(master, 'DTSTART'),
            early.find((o) => !o.exception)!.start,
          ]).toEqual(['20240306T023000', starts(master)])
        })

        it('moves a series all day to 02:30, and draws it there', async () => {
          user.zone = YORK
          const all = (value: string): Instance => {
            const start = instant(`${value}T000000`, YORK)
            return {
              ...occurrence(start, true),
              finish: start + 86400,
              allday: true,
              date: `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`,
            }
          }
          const shown = [all('20240301'), all('20240305')]
          const { master, early } = await run(
            [
              vevent(
                'Standup',
                date('DTSTART', '20240301'),
                date('DTEND', '20240302'),
                plain('RRULE', 'FREQ=DAILY')
              ),
            ],
            shown,
            drop(shown[1])
          )
          expect([
            propertyValue(master, 'DTSTART'),
            Math.min(...early.map((o) => o.start)),
          ]).toEqual(['20240306T023000', starts(master)])
        })
      })

      it('draws an override all day where the write puts it once the stored event is read, no other occurrence listed (#379)', async () => {
        // Wednesdays at 08:00 in Tokyo from 16 September 2026; the 23rd's
        // all day on its day, the one occurrence listed, dropped at 05:00
        // UTC on the 24th: the series goes to 14:00 there, and the override
        // stays on the 23rd.
        const tokyo = zoned(TOKYO)
        const away = whole('20260923', instant('20260923T080000', TOKYO))
        const { override, view } = await run(
          [
            vevent(
              'Standup',
              tokyo('DTSTART', '20260916T080000'),
              tokyo('DTEND', '20260916T090000'),
              plain('RRULE', 'FREQ=WEEKLY')
            ),
            vevent(
              'Standup, all day',
              tokyo('RECURRENCE-ID', '20260923T080000'),
              date('DTSTART', '20260923'),
              date('DTEND', '20260924')
            ),
          ],
          [away],
          (current) =>
            current.toTime(
              away,
              at('20260924T050000'),
              at('20260924T060000'),
              undefined,
              { day: '2026-09-24', minutes: 300 }
            )('all')
        )
        await settled()
        expect([
          propertyValue(override!, 'DTSTART'),
          day(listed(view)),
        ]).toEqual(['20260923', '20260923'])
      })

      it.each([
        // The 15th at 08:00 in Tokyo from 10 January 2026, drawn on the
        // 14th in London's winter; March's dragged to 14 April, in its
        // summer, where the 14th's is drawn.
        [
          'the 15th in Tokyo, March to 14 April',
          TOKYO,
          'FREQ=MONTHLY;BYMONTHDAY=15',
          '20260110T080000',
          '20260315T080000',
          '2026-04-14',
          ['20260214T080000', 'FREQ=MONTHLY;BYMONTHDAY=14', '20260414T080000'],
        ],
        // From 15 September 2026, drawn on the 15th in London's summer;
        // October's dragged to 15 November, in its winter, where the 16th's
        // is drawn.
        [
          'the 15th in Tokyo, October to 15 November',
          TOKYO,
          'FREQ=MONTHLY;BYMONTHDAY=15',
          '20260915T080000',
          '20261015T080000',
          '2026-11-15',
          ['20261016T080000', 'FREQ=MONTHLY;BYMONTHDAY=16', '20261116T080000'],
        ],
        // Sundays at 19:30 in New York from 1 March 2026, drawn on Mondays
        // in London until New York's clocks go forward on the 8th; the 1st
        // dragged to Monday the 9th.
        [
          'Sundays in New York, the 1st to Monday the 9th',
          YORK,
          'FREQ=WEEKLY;BYDAY=SU',
          '20260301T193000',
          '20260301T193000',
          '2026-03-09',
          ['20260309T193000', 'FREQ=WEEKLY;BYDAY=MO', '20260309T193000'],
        ],
      ] as const)(
        'lands where it was dropped in the month view, %s, across a change of offset (#390)',
        async (_, zone, rule, start, value, on, [now, turned, lands]) => {
          user.zone = LONDON
          const own = zoned(zone)
          const dragged = timed(value, zone)
          const { master, early } = await run(
            [
              vevent(
                'Standup',
                own('DTSTART', start),
                plain('DURATION', 'PT1H'),
                plain('RRULE', rule)
              ),
            ],
            [dragged],
            (current) => current.toDay(dragged, on)('all')
          )
          expect([
            propertyValue(master, 'DTSTART'),
            propertyValue(master, 'RRULE'),
            early[0].start,
          ]).toEqual([now, turned, instant(lands, zone)])
        }
      )

      it('draws an override of a reading the clocks skip where the write puts it, dragged in the month view (#391)', async () => {
        // As #362: 10 March's override at 15:00 dragged to 10 April.
        user.zone = YORK
        const york = zoned(YORK)
        const moved: Instance = {
          ...timed('20240310T150000', YORK),
          exception: true,
          occurrence: instant('20240310T023000', YORK),
        }
        const { override, view } = await run(
          [
            vevent(
              'Rent',
              york('DTSTART', '20240210T023000'),
              york('DTEND', '20240210T033000'),
              plain('RRULE', 'FREQ=MONTHLY')
            ),
            vevent(
              'Rent, later',
              york('RECURRENCE-ID', '20240310T023000'),
              york('DTSTART', '20240310T150000'),
              york('DTEND', '20240310T160000')
            ),
          ],
          [moved],
          (current) => current.toDay(moved, '2024-04-10')('all')
        )
        await settled()
        expect([
          propertyValue(override!, 'DTSTART'),
          listed(view).find((o) => o.exception)!.start,
        ]).toEqual(['20240410T150000', instant('20240410T150000', YORK)])
      })

      it('draws a time its rule names where the write puts it, moved by months from a start the rule does not give (#385)', async () => {
        // The 15th at 09:00 and 17:00 in London from 12:00 on 15 January
        // 2025, which the rule does not give; February's 09:00 dropped at
        // 09:00 on 16 March: its 17:00 on 16 March at 17:00.
        user.zone = LONDON
        const london = zoned(LONDON)
        const shown = [
          timed('20250215T090000', LONDON),
          timed('20250215T170000', LONDON),
        ]
        const { master, view } = await run(
          [
            vevent(
              'Standup',
              london('DTSTART', '20250115T120000'),
              london('DTEND', '20250115T130000'),
              plain('RRULE', 'FREQ=MONTHLY;BYMONTHDAY=15;BYHOUR=9,17')
            ),
          ],
          shown,
          (current) =>
            current.toTime(
              shown[0],
              instant('20250316T090000', LONDON),
              instant('20250316T100000', LONDON),
              undefined,
              { day: '2025-03-16', minutes: 540 }
            )('all')
        )
        await settled()
        expect([
          propertyValue(master, 'RRULE'),
          listed(view)
            .map((o) => o.start)
            .sort(),
        ]).toEqual([
          'FREQ=MONTHLY;BYMONTHDAY=16;BYHOUR=9,17',
          [
            instant('20250316T090000', LONDON),
            instant('20250316T170000', LONDON),
          ],
        ])
      })

      it('writes and draws one occurrence moved alone with its seconds (#394)', async () => {
        // Mondays at 09:00:30 in London from 5 January 2026; the 12th's
        // dragged to 10:00 for itself alone.
        user.zone = LONDON
        const london = zoned(LONDON)
        const monday = {
          ...timed('20260112T090000', LONDON),
          start: instant('20260112T090000', LONDON) + 30,
          finish: instant('20260112T100000', LONDON) + 30,
        }
        const { override, early } = await run(
          [
            vevent(
              'Standup',
              london('DTSTART', '20260105T090030'),
              london('DTEND', '20260105T100030'),
              plain('RRULE', 'FREQ=WEEKLY;BYDAY=MO')
            ),
          ],
          [monday],
          (current) =>
            current.toTime(
              monday,
              instant('20260112T100000', LONDON),
              instant('20260112T110000', LONDON),
              undefined,
              { day: '2026-01-12', minutes: 600 }
            )('one')
        )
        expect([propertyValue(override!, 'DTSTART'), early[0].start]).toEqual([
          '20260112T100030',
          instant('20260112T100000', LONDON) + 30,
        ])
      })

      it('draws one bar for two occurrences that land at one instant all day (#396)', async () => {
        // Monthly at 09:00 UTC from 15 January 2025, 15 February listed
        // besides at 09:00:30; that date dragged into the band on 16 March.
        const utc = zoned(ZONE)
        const shown = [
          timed('20250215T090000', ZONE),
          {
            ...timed('20250215T090000', ZONE),
            start: at('20250215T090000') + 30,
            finish: at('20250215T100000') + 30,
          },
        ]
        const { view } = await run(
          [
            vevent(
              'Standup',
              utc('DTSTART', '20250115T090000'),
              utc('DTEND', '20250115T100000'),
              plain('RRULE', 'FREQ=MONTHLY'),
              utc('RDATE', '20250215T090030')
            ),
          ],
          shown,
          (current) => current.toAllday(shown[1], '2025-03-16')('all')
        )
        await settled()
        expect(listed(view).filter((o) => o.date === '2025-03-16').length).toBe(
          1
        )
      })
    })

    describe('as the round-9 rulings have them', () => {
      it('keeps the weekdays of a monthly series from a start its rule does not give, dragged an hour later (#400)', async () => {
        // Mondays and Wednesdays at 09:00 in London from Sunday 5 January
        // 2025; Monday the 13th's dragged to 10:00.
        user.zone = LONDON
        const london = zoned(LONDON)
        const shown = [
          timed('20250113T090000', LONDON),
          timed('20250115T090000', LONDON),
        ]
        const { master } = await run(
          [
            vevent(
              'Standup',
              london('DTSTART', '20250105T090000'),
              london('DTEND', '20250105T100000'),
              plain('RRULE', 'FREQ=MONTHLY;BYDAY=MO,WE')
            ),
          ],
          shown,
          (current) =>
            current.toTime(
              shown[0],
              instant('20250113T100000', LONDON),
              instant('20250113T110000', LONDON),
              undefined,
              { day: '2025-01-13', minutes: 600 }
            )('all')
        )
        expect([
          toasts.error.mock.calls,
          propertyValue(master, 'RRULE'),
        ]).toEqual([[], 'FREQ=MONTHLY;BYDAY=MO,WE'])
      })

      it('counts the days in the view where no count lands on the day dropped on (#404)', async () => {
        // Mondays at 08:00 in Tokyo from 2 March 2026, drawn on Sundays in
        // London until its clocks go forward on the 29th; the 16th's, drawn
        // on the 15th, dropped on the 29th, which no Monday of Tokyo's falls
        // on in London: fourteen days on, as the view counts them.
        user.zone = LONDON
        const tokyo = zoned(TOKYO)
        const dragged = timed('20260316T080000', TOKYO)
        const { master, early } = await run(
          [
            vevent(
              'Standup',
              tokyo('DTSTART', '20260302T080000'),
              tokyo('DTEND', '20260302T090000'),
              plain('RRULE', 'FREQ=WEEKLY')
            ),
          ],
          [dragged],
          (current) => current.toDay(dragged, '2026-03-29')('all')
        )
        expect([propertyValue(master, 'DTSTART'), early[0].start]).toEqual([
          '20260316T080000',
          instant('20260330T080000', TOKYO),
        ])
      })
    })
  })

  describe('a series whose rule cannot be moved that way, dragged', () => {
    // The 28th of each month from 28 September 2026, dragged two days on:
    // the 30th is past the 28 days every month has.
    const plain = (name: string, value: string) => ({ name, params: {}, value })
    const tzid = (name: string, value: string) => ({
      name,
      params: { TZID: [ZONE] },
      value,
    })
    const master: Component = {
      name: 'VEVENT',
      properties: [
        plain('UID', 'uid-1@mochi'),
        plain('SUMMARY', 'Standup'),
        tzid('DTSTART', '20260928T090000'),
        tzid('DTEND', '20260928T100000'),
        plain('RRULE', 'FREQ=MONTHLY;BYMONTHDAY=28'),
      ],
      components: [],
    }
    const range = ['20260901T000000', '20261201T000000'] as const
    const days = ['20260928T090000', '20261028T090000', '20261128T090000']

    it.each([
      ['for every occurrence', 0, '2026-09-30', 'all', false],
      ['from one on', 1, '2026-10-30', 'following', false],
      ['as a copy', 0, '2026-09-30', 'all', true],
    ] as const)(
      'snaps back %s, writing nothing, and says why',
      async (_, index, day, scope, copy) => {
        const listed = days.map((value) => ({
          ...occurrence(at(value), true),
          zone: { start: ZONE, finish: ZONE },
        }))
        const client = held(listed, range)
        const view = shows(client, range)
        const answer = pending()
        const { current } = mover(undefined, false, client)
        act(() => {
          void current.toDay(
            listed[index],
            day,
            copy ? { copy } : undefined
          )(scope)
        })
        await waitFor(() => expect(api.get).toHaveBeenCalled())
        answer(stored([master], true))
        await waitFor(() =>
          expect(toasts.error).toHaveBeenCalledWith(
            "This series can't be moved that way. Change its repeat in the editor."
          )
        )
        await waitFor(() => expect(starts(view)).toEqual(days.map(at)))
        for (const write of [api.update, api.split, api.create])
          expect(write).not.toHaveBeenCalled()
      }
    )
  })

  describe('a series on a fourth weekday, dragged to a fifth', () => {
    // The fourth Thursday from 28 May 2026, dragged to Friday the 29th, the
    // fifth: June has four Fridays, and July's 23rd goes to the 31st.
    const plain = (name: string, value: string) => ({ name, params: {}, value })
    const tzid = (name: string, value: string) => ({
      name,
      params: { TZID: [ZONE] },
      value,
    })
    const master: Component = {
      name: 'VEVENT',
      properties: [
        plain('UID', 'uid-1@mochi'),
        plain('SUMMARY', 'Standup'),
        tzid('DTSTART', '20260528T090000'),
        tzid('DTEND', '20260528T100000'),
        plain('RRULE', 'FREQ=MONTHLY;BYDAY=4TH'),
      ],
      components: [],
    }

    it('draws none where the written series has none, once the event is read', async () => {
      const range = ['20260501T000000', '20260801T000000'] as const
      const listed = [
        '20260528T090000',
        '20260625T090000',
        '20260723T090000',
      ].map((day) => ({
        ...occurrence(at(day), true),
        zone: { start: ZONE, finish: ZONE },
      }))
      const client = held(listed, range)
      const view = shows(client, range)
      const answer = pending()
      api.update.mockImplementation(() => new Promise(() => {}))
      const { current } = mover(undefined, false, client)
      act(() => {
        void current.toDay(listed[0], '2026-05-29')('all')
      })
      await waitFor(() => expect(api.get).toHaveBeenCalled())
      answer(stored([master], true))
      await waitFor(() => expect(api.update).toHaveBeenCalled())
      const body = api.update.mock.calls[0][0] as { components: Component[] }
      expect(propertyValue(body.components[0], 'RRULE')).toBe(
        'FREQ=MONTHLY;BYDAY=5FR'
      )
      await waitFor(() =>
        expect(starts(view)).toEqual(
          ['20260529T090000', '20260731T090000'].map(at)
        )
      )
    })
  })

  it('draws a series cut at a date listed at another time where the write puts it once the event is read', async () => {
    // Daily at 09:00 in London, with 15:00 on Sunday 27 October 2024 listed,
    // dragged to 16:00 from there on: the series goes on at 16:00.
    user.zone = 'Europe/London'
    const utc = (text: string) => Date.parse(text) / 1000
    const tzid = (name: string, value: string) => ({
      name,
      params: { TZID: ['Europe/London'] },
      value,
    })
    const series: Component = {
      name: 'VEVENT',
      properties: [
        { name: 'UID', params: {}, value: 'uid-1@mochi' },
        { name: 'SUMMARY', params: {}, value: 'Standup' },
        tzid('DTSTART', '20241021T090000'),
        tzid('DTEND', '20241021T100000'),
        { name: 'RRULE', params: {}, value: 'FREQ=DAILY' },
        tzid('RDATE', '20241027T150000'),
      ],
      components: [],
    }
    const days = [
      '2024-10-27T09:00:00Z',
      '2024-10-27T15:00:00Z',
      '2024-10-28T09:00:00Z',
    ].map((text) => ({
      ...occurrence(utc(text), true),
      zone: { start: 'Europe/London', finish: 'Europe/London' },
    }))
    const range = ['20241021T000000', '20241104T000000'] as const
    const client = held(days, range)
    const view = shows(client, range)
    const answer = pending()
    api.split.mockImplementation(() => new Promise(() => {}))
    const { current } = mover(undefined, false, client)
    act(() => {
      void current.toTime(
        days[1],
        utc('2024-10-27T16:00:00Z'),
        utc('2024-10-27T17:00:00Z')
      )('following')
    })
    await waitFor(() => expect(api.get).toHaveBeenCalled())
    answer(stored([series], true))
    await waitFor(() => expect(api.split).toHaveBeenCalled())
    await waitFor(() =>
      expect(starts(view)).toEqual(
        [
          '2024-10-27T09:00:00Z',
          '2024-10-27T16:00:00Z',
          '2024-10-28T16:00:00Z',
        ].map(utc)
      )
    )
  })

  describe('an event written at a time the clocks skip, dragged to another day', () => {
    // New York's clocks go from 02:00 to 03:00 on 10 March 2024: an event
    // written at 02:30 that day is listed at 03:30 in summer time, with its
    // reading. Dhaka's went from 23:00 to midnight on 19 June 2009: one
    // written at 23:30 is listed at 00:30 on the 20th. Written in its own
    // component, it moves from its reading, wherever it is drawn.
    const YORK = 'America/New_York'
    const DHAKA = 'Asia/Dhaka'
    const utc = (text: string) => Date.parse(text) / 1000
    const plain = (name: string, value: string) => ({ name, params: {}, value })
    const tzid = (zone: string, name: string, value: string) => ({
      name,
      params: { TZID: [zone] },
      value,
    })
    const event = (zone: string, start: string, finish: string): Component => ({
      name: 'VEVENT',
      properties: [
        plain('UID', 'uid-1@mochi'),
        plain('SUMMARY', 'Night shift'),
        tzid(zone, 'DTSTART', start),
        tzid(zone, 'DTEND', finish),
      ],
      components: [],
    })
    const listing = (
      zone: string,
      start: string,
      reading: string,
      recurring = false
    ): Instance => ({
      ...occurrence(utc(start), recurring),
      zone: { start: zone, finish: zone },
      reading,
    })
    const york = {
      component: event(YORK, '20240310T023000', '20240310T033000'),
      instance: listing(YORK, '2024-03-10T07:30:00Z', '20240310T023000'),
      range: ['20240303T000000', '20240324T000000'] as const,
    }
    const dhaka = {
      component: event(DHAKA, '20090619T233000', '20090620T003000'),
      instance: listing(DHAKA, '2009-06-19T17:30:00Z', '20090619T233000'),
      range: ['20090614T000000', '20090705T000000'] as const,
    }

    /** The drag of `instance` onto `day`: what is written, and drawn. */
    async function drag(
      { component, instance, range }: typeof york | typeof dhaka,
      day: string,
      zone: string
    ) {
      user.zone = zone
      const client = held([instance], range)
      const view = shows(client, range)
      const answer = pending()
      api.update.mockImplementation(() => new Promise(() => {}))
      const { current } = mover(undefined, false, client)
      act(() => {
        void current.toDay(instance, day)('all')
      })
      const drawn = starts(view)
      await waitFor(() => expect(api.get).toHaveBeenCalled())
      answer(stored([component], false))
      await waitFor(() => expect(api.update).toHaveBeenCalled())
      const body = api.update.mock.calls[0][0] as { components: Component[] }
      return {
        written: propertyValue(body.components[0], 'DTSTART'),
        drawn,
      }
    }

    it('goes on at its reading the next day', async () => {
      expect(await drag(york, '2024-03-11', YORK)).toEqual({
        written: '20240311T023000',
        drawn: [utc('2024-03-11T06:30:00Z')],
      })
    })

    it('reaches the day it is dropped on from a day its reading is not on', async () => {
      expect(await drag(dhaka, '2009-06-22', DHAKA)).toEqual({
        written: '20090622T233000',
        drawn: [utc('2009-06-22T16:30:00Z')],
      })
    })

    it('reaches the day it is dropped on in a zone whose day is not its own', async () => {
      // 07:30Z is 21:30 on the 9th in Honolulu: dropped on the 11th, it goes
      // to 02:30 on the 12th in New York, 20:30 on the 11th there.
      expect(await drag(york, '2024-03-11', 'Pacific/Honolulu')).toEqual({
        written: '20240312T023000',
        drawn: [utc('2024-03-12T06:30:00Z')],
      })
    })

    it('goes on at its reading as an override, dragged alone', async () => {
      // The 10th's 09:00, overridden to 02:30.
      user.zone = YORK
      const series: Component = {
        ...event(YORK, '20240301T090000', '20240301T100000'),
        properties: [
          ...event(YORK, '20240301T090000', '20240301T100000').properties,
          plain('RRULE', 'FREQ=DAILY'),
        ],
      }
      const override: Component = {
        ...york.component,
        properties: [
          ...york.component.properties,
          tzid(YORK, 'RECURRENCE-ID', '20240310T090000'),
        ],
      }
      const instance = {
        ...listing(YORK, '2024-03-10T07:30:00Z', '20240310T023000', true),
        exception: true,
        occurrence: utc('2024-03-10T13:00:00Z'),
      }
      const client = held([instance], york.range)
      const view = shows(client, york.range)
      const answer = pending()
      api.update.mockImplementation(() => new Promise(() => {}))
      const { current } = mover(undefined, false, client)
      act(() => {
        void current.toDay(instance, '2024-03-11')('one')
      })
      expect(starts(view)).toEqual([utc('2024-03-11T06:30:00Z')])
      await waitFor(() => expect(api.get).toHaveBeenCalled())
      answer(stored([series, override], true))
      await waitFor(() => expect(api.update).toHaveBeenCalled())
      const body = api.update.mock.calls[0][0] as { components: Component[] }
      expect([
        propertyValue(body.components[1], 'DTSTART'),
        propertyValue(body.components[1], 'RECURRENCE-ID'),
      ]).toEqual(['20240311T023000', '20240310T090000'])
    })

    it('is drawn from where it was drawn as an occurrence its series writes, dragged alone', () => {
      // As "This event" writes it: 03:30 on the 11th.
      user.zone = YORK
      const instance = {
        ...listing(YORK, '2024-03-10T07:30:00Z', '20240310T023000', true),
      }
      const client = held([instance], york.range)
      const view = shows(client, york.range)
      pending()
      const { current } = mover(undefined, false, client)
      act(() => {
        void current.toDay(instance, '2024-03-11')('one')
      })
      expect(starts(view)).toEqual([utc('2024-03-11T07:30:00Z')])
    })

    it('goes on from where it is drawn when it is written in UTC, dragged again while that is written', () => {
      // 07:30Z on the 9th, 02:30 in New York, dropped on the 10th, whose
      // 02:30 it skips, at 07:30Z, then onto the 11th: 03:30 there.
      user.zone = YORK
      const ninth = {
        ...occurrence(utc('2024-03-09T07:30:00Z'), false),
        zone: { start: 'UTC', finish: 'UTC' },
      }
      const client = held([ninth], york.range)
      const view = shows(client, york.range)
      pending()
      const { current } = mover(undefined, false, client)
      act(() => {
        void current.toDay(ninth, '2024-03-10')('all')
      })
      act(() => {
        void current.toDay(listed(view)[0], '2024-03-11')('all')
      })
      expect(starts(view)).toEqual([utc('2024-03-11T07:30:00Z')])
    })

    it('goes on from the time it was dropped at, dragged again while that is written', () => {
      // Dropped at 05:00 on the 10th, then onto the 11th: 05:00 there.
      user.zone = YORK
      const client = held([york.instance], york.range)
      const view = shows(client, york.range)
      pending()
      const { current } = mover(undefined, false, client)
      const five = utc('2024-03-10T09:00:00Z')
      act(() => {
        void current.toTime(york.instance, five, five + 3600)('all')
      })
      act(() => {
        void current.toDay(listed(view)[0], '2024-03-11')('all')
      })
      expect(starts(view)).toEqual([utc('2024-03-11T09:00:00Z')])
    })

    it('goes on from the reading it was dragged onto, dragged again while that is written', () => {
      // At 02:30 on the 9th, dropped on the 10th, whose 02:30 is skipped,
      // then onto the 11th: 02:30 there.
      user.zone = YORK
      const ninth = {
        ...occurrence(utc('2024-03-09T07:30:00Z'), false),
        zone: { start: YORK, finish: YORK },
      }
      const client = held([ninth], york.range)
      const view = shows(client, york.range)
      pending()
      const { current } = mover(undefined, false, client)
      act(() => {
        void current.toDay(ninth, '2024-03-10')('all')
      })
      expect(starts(view)).toEqual([utc('2024-03-10T07:30:00Z')])
      act(() => {
        void current.toDay(listed(view)[0], '2024-03-11')('all')
      })
      expect(starts(view)).toEqual([utc('2024-03-11T06:30:00Z')])
    })
  })

  describe('a series at 02:30 dragged from a day the clocks skip to the next', () => {
    // Daily at 02:30 in New York from 1 March 2024: the server lists the
    // 10th's occurrence after the gap, at 03:30 in summer time, with the
    // reading it is written at, as the clocks go from 02:00 to 03:00, and
    // the 11th's at 02:30 in summer time.
    const YORK = 'America/New_York'
    const utc = (text: string) => Date.parse(text) / 1000
    const nightly: Component = {
      name: 'VEVENT',
      properties: [
        { name: 'UID', params: {}, value: 'uid-1@mochi' },
        { name: 'SUMMARY', params: {}, value: 'Night shift' },
        { name: 'DTSTART', params: { TZID: [YORK] }, value: '20240301T023000' },
        { name: 'DTEND', params: { TZID: [YORK] }, value: '20240301T033000' },
        { name: 'RRULE', params: {}, value: 'FREQ=DAILY' },
      ],
      components: [],
    }

    // The 10th's occurrence and the 11th's as the server lists them.
    const days = [
      {
        ...occurrence(utc('2024-03-10T07:30:00Z'), true),
        zone: { start: YORK, finish: YORK },
        reading: '20240310T023000',
      },
      {
        ...occurrence(utc('2024-03-11T06:30:00Z'), true),
        zone: { start: YORK, finish: YORK },
      },
    ]
    // The 10th's occurrence dragged a day on, or to 04:30 that day.
    const drag = (
      current: ReturnType<typeof mover>['current'],
      occurrence: Instance,
      how: 'toDay' | 'toTime',
      scope: 'all' | 'following'
    ) =>
      act(() => {
        void (
          how === 'toDay'
            ? current.toDay(occurrence, '2024-03-11')
            : current.toTime(
                occurrence,
                utc('2024-03-10T08:30:00Z'),
                utc('2024-03-10T09:30:00Z')
              )
        )(scope)
      })
    const range = ['20240309T000000', '20240316T000000'] as const
    const moved = {
      toDay: [utc('2024-03-11T06:30:00Z'), utc('2024-03-12T06:30:00Z')],
      toTime: [utc('2024-03-10T08:30:00Z'), utc('2024-03-11T08:30:00Z')],
    }

    it.each([
      ['following', 'toDay'],
      ['all', 'toDay'],
      ['following', 'toTime'],
      ['all', 'toTime'],
    ] as const)(
      'draws the 10th\'s occurrence for "%s" (%s) where the write puts it from the first frame',
      (scope, how) => {
        user.zone = YORK
        const client = held(days, range)
        const listing = shows(client, range)
        pending()
        const { current } = mover(undefined, false, client)
        drag(current, days[0], how, scope)
        expect(api.get).not.toHaveBeenCalled()
        expect(starts(listing)).toEqual(moved[how])
      }
    )

    it.each([
      [
        'following',
        [utc('2024-03-10T08:30:00Z'), utc('2024-03-11T08:30:00Z')],
        '20240310T043000',
      ],
      [
        'all',
        [utc('2024-03-10T08:30:00Z'), utc('2024-03-11T08:30:00Z')],
        '20240301T043000',
      ],
      [
        'one',
        [utc('2024-03-10T08:30:00Z'), utc('2024-03-11T06:30:00Z')],
        '20240310T043000',
      ],
    ] as const)(
      'moves the 10th\'s occurrence for "%s" from its reading, and draws the series so',
      async (scope, drawn, written) => {
        // Written at 02:30, drawn at 03:30 and dropped at 04:30: the series
        // goes two hours on, not one.
        user.zone = YORK
        const client = held(days, range)
        const listing = shows(client, range)
        const answer = pending()
        api.update.mockImplementation(() => new Promise(() => {}))
        api.split.mockImplementation(() => new Promise(() => {}))
        const { current } = mover(undefined, false, client)
        const drop = utc('2024-03-10T08:30:00Z')
        act(() => {
          void current.toTime(days[0], drop, drop + 3600)(scope)
        })
        await waitFor(() => expect(api.get).toHaveBeenCalled())
        answer(stored([nightly], true))
        const sent = scope === 'following' ? api.split : api.update
        await waitFor(() => expect(sent).toHaveBeenCalled())
        const body = sent.mock.calls[0][0] as {
          components: Component[]
          following?: Component[]
        }
        const tree = body.following ?? body.components
        const moved =
          scope === 'one'
            ? tree.find((item) =>
                item.properties.some((p) => p.name === 'RECURRENCE-ID')
              )!
            : tree[0]
        expect(propertyValue(moved, 'DTSTART')).toBe(written)
        await waitFor(() => expect(starts(listing)).toEqual(drawn))
      }
    )

    it("draws the series with every start kept when the 10th's occurrence is resized", () => {
      // Its end dragged from 04:30 to 05:30 in summer time.
      user.zone = YORK
      const client = held(days, range)
      const listing = shows(client, range)
      pending()
      const { current } = mover(undefined, false, client)
      act(() => {
        void current.toTime(
          days[0],
          days[0].start,
          utc('2024-03-10T09:30:00Z')
        )('all')
      })
      expect(shown(listing).map(([start, finish]) => [start, finish])).toEqual([
        [utc('2024-03-10T07:30:00Z'), utc('2024-03-10T09:30:00Z')],
        [utc('2024-03-11T06:30:00Z'), utc('2024-03-11T08:30:00Z')],
      ])
    })

    it.each([
      ["the user's, the event's too", YORK, undefined, '2024-03-11T06:30:00Z'],
      ["the event's", 'America/Panama', YORK, '2024-03-11T06:30:00Z'],
      ["the user's own", 'America/Panama', undefined, '2024-03-11T07:30:00Z'],
    ])(
      'draws a series dropped on a row the clocks skip at its reading where the grid reads its clock: on %s',
      (_, zone, shown, eleventh) => {
        // Daily at 09:00 in New York, the 10th's occurrence dropped on the
        // 02:30 row. New York's own names 07:30Z, as its 03:30 does, and
        // the 11th's goes to 02:30 too; Panama's is 07:30Z, New York's
        // 03:30, and the 11th's goes there.
        user.zone = zone
        const days = ['2024-03-10T13:00:00Z', '2024-03-11T13:00:00Z'].map(
          (text) => ({
            ...occurrence(utc(text), true),
            zone: { start: YORK, finish: YORK },
          })
        )
        const client = held(days, range)
        const listing = shows(client, range)
        pending()
        const { current } = mover(undefined, false, client)
        act(() => {
          void current.toTime(
            days[0],
            utc('2024-03-10T07:30:00Z'),
            utc('2024-03-10T08:30:00Z'),
            undefined,
            { day: '2024-03-10', minutes: 150, zone: shown }
          )('all')
        })
        expect(starts(listing)).toEqual([
          utc('2024-03-10T07:30:00Z'),
          utc(eleventh),
        ])
      }
    )
  })

  it('moves an all-day occurrence on a midnight the clocks skip as its own date', async () => {
    // Havana's clocks go from midnight to 01:00 on 9 March 2025, where that
    // day's occurrence of a daily series starts. Moved alone to the 10th.
    user.zone = 'America/Havana'
    const date = (name: string, value: string) => ({
      name,
      params: { VALUE: ['DATE'] },
      value,
    })
    api.get.mockResolvedValue(
      stored(
        [
          {
            name: 'VEVENT',
            properties: [
              { name: 'UID', params: {}, value: 'uid-1@mochi' },
              { name: 'SUMMARY', params: {}, value: 'Holiday' },
              date('DTSTART', '20250301'),
              date('DTEND', '20250302'),
              { name: 'RRULE', params: {}, value: 'FREQ=DAILY' },
            ],
            components: [],
          },
        ],
        true
      )
    )
    const start = Date.parse('2025-03-09T05:00:00Z') / 1000
    const ninth = {
      ...occurrence(start, true),
      allday: true,
      date: '2025-03-09',
      finish: start + 86400,
    }
    const { current } = mover()
    await act(() => current.toDay(ninth, '2025-03-10')('one'))
    const written = api.update.mock.calls[0][0] as {
      components: Component[]
    }
    const moved = written.components.find((item) =>
      item.properties.some((p) => p.name === 'RECURRENCE-ID')
    )!
    expect([
      propertyValue(moved, 'RECURRENCE-ID'),
      propertyValue(moved, 'DTSTART'),
    ]).toEqual(['20250309', '20250310'])
  })

  it('takes an all-day occurrence to another calendar as the date the listing gives it, whose start the next day shares', async () => {
    // Kiritimati skipped 31 December 1994 whole: that day's midnight and 1
    // January's name one instant, and only the date tells which occurrence
    // of a daily series it is.
    const KIRITIMATI = 'Pacific/Kiritimati'
    user.zone = KIRITIMATI
    const date = (name: string, value: string) => ({
      name,
      params: { VALUE: ['DATE'] },
      value,
    })
    api.get.mockResolvedValue(
      stored(
        [
          {
            name: 'VEVENT',
            properties: [
              { name: 'UID', params: {}, value: 'uid-1@mochi' },
              { name: 'SUMMARY', params: {}, value: 'Holiday' },
              date('DTSTART', '19941229'),
              date('DTEND', '19941230'),
              { name: 'RRULE', params: {}, value: 'FREQ=DAILY' },
            ],
            components: [],
          },
        ],
        true
      )
    )
    const start = Date.parse('1994-12-31T10:00:00Z') / 1000
    const last = {
      ...occurrence(start, true),
      allday: true,
      date: '1994-12-31',
      finish: start + 86400,
    }
    const { current } = mover()
    await act(() => current.toCalendar(last, 'cal2')('one'))
    const created = api.create.mock.calls[0][0] as { components: Component[] }
    const written = api.update.mock.calls[0][0] as { components: Component[] }
    expect([
      propertyValue(created.components[0], 'DTSTART'),
      propertyValue(written.components[0], 'EXDATE'),
    ]).toEqual(['19941231', '19941231'])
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
      '20260917T090000Z'
    )
    expect(propertyValue(components[1], 'DTSTART')).toBe('20260917T160000Z')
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
      expect(propertyValue(written, 'DTSTART')).toBe('20260916T120000Z')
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
      expect(propertyValue(written, 'RECURRENCE-ID')).toBe('20260916T090000Z')
      expect(propertyValue(written, 'DTSTART')).toBe('20260916T120000Z')
    })

    it('writes a chip on the day it was dropped on', async () => {
      const written = await queued(
        false,
        'all',
        (mover, instance) => mover.toDay(instance, '2026-09-17')('all'),
        at('20260917T090000'),
        (mover, instance) => mover.toDay(instance, '2026-09-19')('all')
      )
      expect(propertyValue(written, 'DTSTART')).toBe('20260919T090000Z')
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
