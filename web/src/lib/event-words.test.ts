// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
//
// An event in words, as a share of it says it: name, when, how it repeats,
// where, then the description, each a paragraph of its own.
import { i18n } from '@lingui/core'
import {
  formatClock,
  formatDate,
  formatDayRange,
  formatList,
  formatLongDate,
  formatMonthName,
  formatNumber,
  formatWeekday,
  timestampAt,
} from '@mochi/web'
import { beforeEach, describe, expect, it } from 'vitest'
import type { EventDraft } from '@/lib/ical'
import { eventAddress, eventWords } from './event-words'

// The user's formats as useFormat gives them, for a user in Tokyo with a
// 24-hour clock: an event's own zone, not the user's, says when it is.
const format = {
  formatLongDate: (date: Date, zone?: string) =>
    formatLongDate(date, zone || 'Asia/Tokyo'),
  formatClock: (date: Date, zone?: string) =>
    formatClock(date, '24h', zone || 'Asia/Tokyo'),
  formatDayRange: (from: Date, to: Date) =>
    formatDayRange(from, to, 'Asia/Tokyo'),
  timestampAt: (day: string, minutes: number, zone?: string) =>
    timestampAt(day, minutes, zone || 'Asia/Tokyo'),
  formatDate: (date: Date) => formatDate(date, 'D MMM YYYY', 'Asia/Tokyo'),
  formatList: (items: string[]) => formatList(items, 'en'),
  formatMonthName: (date: Date, options?: { inline?: boolean }) =>
    formatMonthName(date, 'Asia/Tokyo', options),
  formatNumber: (value: number) => formatNumber(value, '1,000.00'),
  formatWeekday: (date: Date) => formatWeekday(date, 'Asia/Tokyo'),
}

const draft: EventDraft = {
  title: 'Launch party',
  calendar: 'c1',
  allday: false,
  start: '2026-09-25',
  startTime: 18 * 60,
  finish: '2026-09-25',
  finishTime: 21 * 60,
  zone: { start: 'Europe/London', finish: 'Europe/London' },
  location: 'The Old Library',
  url: 'https://example.org/launch',
  description: 'Bring a friend.',
  original: 'Bring a friend.',
  repeat: {
    frequency: 'never',
    interval: 1,
    weekdays: [],
    ending: 'never',
    until: '',
    count: 1,
    rule: '',
  },
  reminders: [],
}

describe('eventWords', () => {
  beforeEach(() => {
    i18n.load('en', {})
    i18n.activate('en')
  })

  it('says the name, the day and clocks in the zone, the place, then the description, a blank line between each', () => {
    // THE POINT: a feed's post is Markdown, which joins lines a single
    // newline parts, so each field is a paragraph of its own.
    expect(eventWords(draft, format)).toBe(
      'Launch party\n\n' +
        'Friday, September 25, 2026, 18:00 to 21:00 (London)\n\n' +
        'The Old Library\n\n' +
        'Bring a friend.'
    )
  })

  it('leaves out a place and a description the event has none of', () => {
    expect(
      eventWords({ ...draft, location: ' ', description: '' }, format)
    ).toBe('Launch party\n\nFriday, September 25, 2026, 18:00 to 21:00 (London)')
  })

  it('says how a series repeats, after when the occurrence shared is', () => {
    const weekly = {
      ...draft,
      location: '',
      description: '',
      repeat: {
        ...draft.repeat,
        frequency: 'weekly' as const,
        weekdays: [5],
        ending: 'until' as const,
        until: '2026-12-18',
      },
    }
    expect(eventWords(weekly, format)).toBe(
      'Launch party\n\n' +
        'Friday, September 25, 2026, 18:00 to 21:00 (London)\n\n' +
        'Every week, on Friday, until 18 Dec 2026'
    )
  })

  it('says only that a series repeats where its rule has parts the summary cannot say', () => {
    const repeat = {
      ...draft.repeat,
      frequency: 'monthly' as const,
      rule: 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1',
    }
    expect(
      eventWords({ ...draft, location: '', description: '', repeat }, format)
    ).toBe(
      'Launch party\n\n' +
        'Friday, September 25, 2026, 18:00 to 21:00 (London)\n\n' +
        'Repeats'
    )
  })

  it('names the day of each end of an event over several days', () => {
    expect(
      eventWords(
        {
          ...draft,
          finish: '2026-09-26',
          finishTime: 2 * 60,
          location: '',
          description: '',
        },
        format
      )
    ).toBe(
      'Launch party\n\n' +
        'Friday, September 25, 2026 18:00 to Saturday, September 26, 2026 02:00 (London)'
    )
  })

  it('names the city at each end when the ends are in different zones', () => {
    expect(
      eventWords(
        {
          ...draft,
          title: 'Flight',
          startTime: 10 * 60,
          finishTime: 13 * 60,
          zone: { start: 'Europe/London', finish: 'America/New_York' },
          location: '',
          description: '',
        },
        format
      )
    ).toBe(
      'Flight\n\nFriday, September 25, 2026, 10:00 London to 13:00 New York'
    )
  })

  it('says only the days of an all-day event', () => {
    const allday = { ...draft, allday: true, location: '', description: '' }
    expect(eventWords(allday, format)).toBe(
      'Launch party\n\nFriday, September 25, 2026'
    )
    expect(eventWords({ ...allday, finish: '2026-09-27' }, format)).toBe(
      // Intl's range sets its dash between thin spaces.
      'Launch party\n\nSeptember 25\u2009–\u200927, 2026'
    )
  })

  it('names an untitled event as untitled', () => {
    expect(
      eventWords(
        { ...draft, title: ' ', location: '', description: '' },
        format
      )
    ).toBe(
      '(No title)\n\nFriday, September 25, 2026, 18:00 to 21:00 (London)'
    )
  })
})

describe('eventAddress', () => {
  it('is the address the event holds, where a link may open it', () => {
    expect(eventAddress(draft)).toBe('https://example.org/launch')
    expect(eventAddress({ ...draft, url: '' })).toBeUndefined()
    expect(
      eventAddress({ ...draft, url: 'javascript:alert(1)' })
    ).toBeUndefined()
  })
})
