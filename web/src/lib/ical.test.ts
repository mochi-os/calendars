// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { timestampAt } from '@mochi/web'
import { describe, expect, it, vi } from 'vitest'
import {
  alldayDraft,
  beneath,
  clockedDraft,
  creationDay,
  defaultCalendar,
  defaultStart,
  draftInstants,
  emptyRepeat,
  endAfterStart,
  expressible,
  instanceDraft,
  newDraft,
  nextReminder,
  regional,
  REMEMBERED,
  remembered,
  repeatRule,
  savedStart,
  shiftedStart,
  spannedDraft,
  startZone,
  zonedDraft,
  type EventDraft,
} from './ical'

const ZONE = 'Europe/London'

const daily = { ...emptyRepeat(), frequency: 'daily' as const }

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
    colour: '',
    url: '',
    tentative: false,
    description: '',
    original: '',
    repeat: emptyRepeat(),
    reminders: [15],
    ...overrides,
  }
}

describe('regional', () => {
  it('builds one formatter per zone name, however often it is asked', () => {
    const built = vi.spyOn(Intl, 'DateTimeFormat')
    try {
      expect(regional('Asia/Kathmandu')).toBe('Asia/Kathmandu')
      expect(regional('Asia/Kathmandu')).toBe('Asia/Kathmandu')
      expect(built).toHaveBeenCalledTimes(1)
    } finally {
      built.mockRestore()
    }
  })

  it('answers no zone for UTC under any of its names, asked again too', () => {
    for (const zone of ['UTC', 'Etc/UTC', 'Etc/Zulu', 'UTC', 'Etc/Zulu'])
      expect(regional(zone)).toBeUndefined()
    expect(regional(undefined)).toBeUndefined()
  })

  it('keeps a zone the runtime does not know, asked again too', () => {
    expect(regional('Nowhere/Atlantis')).toBe('Nowhere/Atlantis')
    expect(regional('Nowhere/Atlantis')).toBe('Nowhere/Atlantis')
  })
})

describe('repeat rules', () => {
  it('writes the frequency, interval and weekdays', () => {
    expect(
      repeatRule(
        {
          ...emptyRepeat(),
          frequency: 'weekly',
          interval: 2,
          weekdays: [1, 3],
        },
        ZONE
      )
    ).toBe('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE')
    expect(repeatRule({ ...emptyRepeat(), frequency: 'daily' }, ZONE)).toBe(
      'FREQ=DAILY'
    )
    expect(repeatRule(emptyRepeat(), ZONE)).toBe('')
  })

  it('writes an end date that includes the whole last day', () => {
    const rule = repeatRule(
      {
        ...emptyRepeat(),
        frequency: 'daily',
        ending: 'until',
        until: '2026-09-30',
      },
      ZONE
    )
    expect(rule).toBe('FREQ=DAILY;UNTIL=20260930T225959Z')
  })

  it('writes a count', () => {
    expect(
      repeatRule(
        { ...emptyRepeat(), frequency: 'monthly', ending: 'count', count: 5 },
        ZONE
      )
    ).toBe('FREQ=MONTHLY;COUNT=5')
  })

  it('ends a floating series on a day as the clock reads, as its start does', () => {
    expect(
      repeatRule(
        {
          ...emptyRepeat(),
          frequency: 'weekly',
          ending: 'until',
          until: '2026-10-20',
        },
        'America/New_York',
        false,
        true
      )
    ).toBe('FREQ=WEEKLY;UNTIL=20261020T235959')
  })
})

describe('a rule the editor cannot express', () => {
  const second = 'FREQ=MONTHLY;BYDAY=2TU'
  const lastSunday = 'FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU'

  it('is kept as written while the settings are untouched', () => {
    expect(repeatRule({ ...emptyRepeat(), rule: second }, ZONE)).toBe(second)
    expect(repeatRule({ ...emptyRepeat(), rule: lastSunday }, ZONE)).toBe(
      lastSunday
    )
  })

  it('has its end rewritten in the form a series made all day or timed again takes', () => {
    const kept = {
      ...emptyRepeat(),
      frequency: 'monthly' as const,
      ending: 'until' as const,
      until: '2026-12-31',
      rule: 'FREQ=MONTHLY;BYDAY=2TU;UNTIL=20261231T235959Z',
    }
    expect(repeatRule(kept, ZONE)).toBe(kept.rule)
    expect(repeatRule(kept, ZONE, true)).toBe(
      'FREQ=MONTHLY;BYDAY=2TU;UNTIL=20261231'
    )
  })

  it('is written from the settings once they change', () => {
    const read = {
      ...emptyRepeat(),
      frequency: 'monthly' as const,
      weekdays: [2],
      rule: second,
    }
    expect(repeatRule({ ...read, rule: '', frequency: 'weekly' }, ZONE)).toBe(
      'FREQ=WEEKLY;BYDAY=TU'
    )
  })

  it('tells a rule the settings can say from one they cannot', () => {
    expect(expressible('')).toBe(true)
    expect(expressible('FREQ=DAILY')).toBe(true)
    expect(expressible('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE')).toBe(true)
    expect(expressible('FREQ=MONTHLY;COUNT=5')).toBe(true)
    expect(expressible('FREQ=DAILY;UNTIL=20261231T235959Z')).toBe(true)
    expect(expressible(second)).toBe(false)
    expect(expressible(lastSunday)).toBe(false)
    expect(expressible('FREQ=MONTHLY;BYMONTHDAY=15')).toBe(false)
    expect(expressible('FREQ=MONTHLY;BYDAY=TU')).toBe(false)
    expect(expressible('FREQ=WEEKLY;BYDAY=MO;BYSETPOS=1')).toBe(false)
    expect(expressible('FREQ=WEEKLY;BYDAY=MON')).toBe(false)
    expect(expressible('FREQ=HOURLY')).toBe(false)
    expect(expressible('FREQ=DAILY;COUNT=3;UNTIL=20261231T235959Z')).toBe(false)
  })
})

describe('adding a reminder', () => {
  it('starts at the time of the event and each further one is longer', () => {
    const added: number[] = []
    for (let step = 0; step < 6; step++) added.push(nextReminder(added))
    expect(added).toEqual([0, 5, 15, 30, 60, 1440])
  })

  it('takes the shortest the event lacks beside a default reminder', () => {
    expect(nextReminder([15])).toBe(0)
    expect(nextReminder([15, 0])).toBe(5)
    expect(nextReminder([15, 0, 5])).toBe(30)
  })

  it('offers the longest again once every one is taken', () => {
    expect(nextReminder([0, 5, 15, 30, 60, 1440])).toBe(1440)
  })
})

describe('a zone per end', () => {
  const flight: EventDraft = {
    ...draft(),
    allday: false,
    start: '2026-09-25',
    startTime: 600,
    finish: '2026-09-25',
    finishTime: 780,
    zone: { start: 'Europe/London', finish: 'America/New_York' },
  }

  it('tells an end that precedes its start as an instant from one that only reads earlier', () => {
    // Monday 10:00 Auckland to Sunday 15:00 Tahiti reads backwards but is four hours on.
    const hop = {
      ...flight,
      start: '2026-09-28',
      finish: '2026-09-27',
      finishTime: 900,
      zone: { start: 'Pacific/Auckland', finish: 'Pacific/Tahiti' },
    }
    expect(draftInstants(hop).finish - draftInstants(hop).start).toBe(4 * 3600)
    const wrong = {
      ...flight,
      finishTime: 540,
      zone: { start: 'Europe/London', finish: 'Europe/London' },
    }
    expect(draftInstants(wrong).finish < draftInstants(wrong).start).toBe(true)
  })
})

// The tests run on Node, whose zone data names zones as Chrome does:
// Asia/Calcutta for Asia/Kolkata.
describe('one zone under two names', () => {
  it('keeps the end following the start while the two agree under any names', () => {
    expect(
      startZone(
        { start: 'Asia/Calcutta', finish: 'Asia/Kolkata' },
        'Asia/Tokyo'
      )
    ).toEqual({ start: 'Asia/Tokyo', finish: 'Asia/Tokyo' })
    expect(
      startZone({ start: 'Asia/Calcutta', finish: 'Europe/Kyiv' }, 'Asia/Tokyo')
    ).toEqual({ start: 'Asia/Tokyo', finish: 'Europe/Kyiv' })
  })
})

// London's 01:00 to 02:00 comes round twice on 27 October 2024: the first
// 01:30 is 00:30Z, the second 01:30Z, which the reading alone names the
// first of.
describe('the day the clocks go back', () => {
  const at = (text: string) => Date.parse(text) / 1000
  const first = at('2024-10-27T00:30:00Z')
  const second = at('2024-10-27T01:30:00Z')

  describe('a new event made at the second 01:30', () => {
    // 21:30 on the 26th in New York, the user's zone, the last new event
    // having been in London: 01:30Z to 02:30Z, 01:30 to 02:30 there.
    const made = newDraft(second, second + 3600, {
      allday: false,
      calendar: 'cal1',
      reminder: -1,
      user: 'America/New_York',
      zone: { start: ZONE, finish: ZONE },
    })
    const weekly = { ...emptyRepeat(), frequency: 'weekly' as const }

    it('starts and ends there', () => {
      expect(draftInstants(made)).toEqual({
        start: second,
        finish: second + 3600,
      })
    })

    it('repeats from the first with the hour it lasts', () => {
      const series = { ...made, repeat: weekly }
      expect(draftInstants(series)).toEqual({ start: first, finish: second })
    })

    it('keeps its start there, and its end at its reading, when its end alone is moved to another zone', () => {
      // 02:30 in New York is 06:30Z.
      const YORK = 'America/New_York'
      const moved = zonedDraft(made, { start: ZONE, finish: YORK })
      expect([moved.start, moved.startTime]).toEqual(['2024-10-27', 90])
      expect([moved.finish, moved.finishTime]).toEqual(['2024-10-27', 150])
      expect(draftInstants(moved)).toEqual({
        start: second,
        finish: at('2024-10-27T06:30:00Z'),
      })
    })

    it('keeps its start there when an end at the second 01:45 is moved to another zone with the time it lasts', () => {
      // A quarter of an hour, to 01:45Z, which Paris reads 02:45, the
      // second time it comes round there.
      const PARIS = 'Europe/Paris'
      const short = spannedDraft(made, second, second + 900)
      const moved = zonedDraft(short, { start: ZONE, finish: PARIS })
      expect([moved.start, moved.startTime]).toEqual(['2024-10-27', 90])
      expect([moved.finish, moved.finishTime]).toEqual(['2024-10-27', 165])
      expect(draftInstants(moved)).toEqual({
        start: second,
        finish: second + 900,
      })
    })
  })

  describe("a daily series' occurrence from the first 01:30 to the second", () => {
    // The 27th's occurrence of a series daily from 01:30 to 02:30, as the
    // editor opens it: an hour, from the first 01:30 to the second.
    const opened = () =>
      spannedDraft(
        draft({
          title: 'Night shift',
          start: '2024-10-27',
          startTime: 90,
          finish: '2024-10-27',
          finishTime: 150,
          repeat: daily,
        }),
        first,
        second
      )

    it('holds the second 01:30 it ends at', () => {
      const held = opened()
      expect([held.finish, held.finishTime]).toEqual(['2024-10-27', 90])
      expect(draftInstants(held)).toEqual({ start: first, finish: second })
    })

    it('moves a day on with the time it lasts', () => {
      const moved = clockedDraft(opened(), 1, ZONE)
      expect([
        moved.start,
        moved.startTime,
        moved.finish,
        moved.finishTime,
      ]).toEqual(['2024-10-28', 90, '2024-10-28', 150])
      expect(draftInstants(moved)).toEqual({
        start: at('2024-10-28T01:30:00Z'),
        finish: at('2024-10-28T02:30:00Z'),
      })
    })

    it('moves into another zone with the time it lasts', () => {
      // Paris reads 01:30 once that day, at 23:30Z on the 26th: the end
      // follows an hour later, at 02:30 there, the first time it comes round.
      const PARIS = 'Europe/Paris'
      const moved = zonedDraft(opened(), { start: PARIS, finish: PARIS })
      expect([
        moved.start,
        moved.startTime,
        moved.finish,
        moved.finishTime,
      ]).toEqual(['2024-10-27', 90, '2024-10-27', 150])
      expect(draftInstants(moved)).toEqual({
        start: at('2024-10-26T23:30:00Z'),
        finish: at('2024-10-27T00:30:00Z'),
      })
    })

    it('keeps its end at the second 01:30 there when its start alone is moved to another zone', () => {
      // 01:30 in Helsinki is 22:30Z on the 26th.
      const moved = zonedDraft(opened(), {
        start: 'Europe/Helsinki',
        finish: ZONE,
      })
      expect([moved.finish, moved.finishTime]).toEqual(['2024-10-27', 90])
      expect(draftInstants(moved)).toEqual({
        start: at('2024-10-26T22:30:00Z'),
        finish: second,
      })
    })
  })

  describe('an occurrence opened at the second 01:30', () => {
    // A daily series' occurrence held at the second 01:30, as the listing
    // gives a date listed there.
    const edited = () =>
      spannedDraft(
        draft({
          start: '2024-10-27',
          startTime: 90,
          finish: '2024-10-27',
          finishTime: 150,
          repeat: daily,
        }),
        second,
        second + 3600
      )

    it('is where the save puts it, but for "All events", whose series repeats at the reading', () => {
      expect(savedStart(edited(), 'one')).toBe(second)
      expect(savedStart(edited(), 'following')).toBe(second)
      expect(savedStart(edited(), 'all')).toBe(first)
    })
  })
})

describe('the all-day switch', () => {
  // Wednesday 7 January 2026, 09:00 to 10:00 in Tokyo.
  const TOKYO = 'Asia/Tokyo'
  const opened = draft({
    start: '2026-01-07',
    finish: '2026-01-07',
    zone: { start: TOKYO, finish: TOKYO },
    repeat: daily,
  })

  it("puts both ends in the user's zone, where the listing has the day's midnight", () => {
    const made = alldayDraft(opened, true, ZONE)
    expect(made.zone).toEqual({ start: ZONE, finish: ZONE })
    const midnight = timestampAt('2026-01-07', 0, ZONE)
    expect([savedStart(made, 'one'), savedStart(made, 'all')]).toEqual([
      midnight,
      midnight,
    ])
  })

  it('takes back the zones it had when made timed again', () => {
    expect(
      alldayDraft(alldayDraft(opened, true, ZONE), false, ZONE, opened.zone)
    ).toEqual(opened)
  })

  it('leaves a draft already so as it is', () => {
    expect(alldayDraft(opened, false, ZONE)).toBe(opened)
  })
})

describe('the draft a copy of a listed occurrence opens on', () => {
  it('reads a listed occurrence into a single event in the user zone', () => {
    const start = Date.UTC(2026, 8, 25, 9) / 1000
    const copied = instanceDraft(
      {
        summary: 'Flight',
        location: 'LHR',
        description: 'Gate 12',
        start,
        finish: start + 8 * 3600,
        allday: false,
      },
      'cal1',
      15,
      'UTC'
    )
    expect(copied.title).toBe('Flight')
    expect(copied.start).toBe('2026-09-25')
    expect(copied.startTime).toBe(9 * 60)
    expect(copied.finish).toBe('2026-09-25')
    expect(copied.finishTime).toBe(17 * 60)
    expect(copied.zone).toEqual({ start: 'UTC', finish: 'UTC' })
    expect(copied.reminders).toEqual([15])
    expect(copied.repeat.frequency).toBe('never')
  })

  describe('a listed occurrence written in zones of its own', () => {
    // Leaves New York at 18:00 and lands in London at 07:00 the next day.
    const start = Date.UTC(2026, 8, 25, 22) / 1000
    const flight = (zone: { start: string; finish: string }) =>
      instanceDraft(
        {
          summary: 'Flight',
          location: 'JFK',
          description: '',
          start,
          finish: start + 8 * 3600,
          allday: false,
          zone,
        },
        'cal1',
        15,
        'Asia/Tokyo'
      )

    it('keeps each end in its own zone, not the user zone', () => {
      const copied = flight({
        start: 'America/New_York',
        finish: 'Europe/London',
      })
      expect(copied.zone).toEqual({
        start: 'America/New_York',
        finish: 'Europe/London',
      })
      expect(copied.start).toBe('2026-09-25')
      expect(copied.startTime).toBe(18 * 60)
      expect(copied.finish).toBe('2026-09-26')
      expect(copied.finishTime).toBe(7 * 60)
    })

    it('ends in the start zone when the end names none', () => {
      const copied = flight({ start: 'America/New_York', finish: '' })
      expect(copied.zone).toEqual({
        start: 'America/New_York',
        finish: 'America/New_York',
      })
      expect(copied.finish).toBe('2026-09-26')
      expect(copied.finishTime).toBe(2 * 60)
    })

    it.each([
      ['floating', ''],
      ['in UTC', 'UTC'],
      ['in UTC, by another of its names', 'Etc/UTC'],
    ])('reads ends written %s in the user zone', (_, zone) => {
      const copied = flight({ start: zone, finish: zone })
      expect(copied.zone).toEqual({
        start: 'Asia/Tokyo',
        finish: 'Asia/Tokyo',
      })
      expect(copied.start).toBe('2026-09-26')
      expect(copied.startTime).toBe(7 * 60)
    })

    it('reads an end written in UTC in the user zone, not the start zone', () => {
      const copied = flight({ start: 'America/New_York', finish: 'UTC' })
      expect(copied.zone).toEqual({
        start: 'America/New_York',
        finish: 'Asia/Tokyo',
      })
      expect(copied.finish).toBe('2026-09-26')
      expect(copied.finishTime).toBe(15 * 60)
    })
  })

  it('reads a listed all-day occurrence with its last day, not the exclusive end', () => {
    const start = Date.UTC(2026, 8, 24) / 1000
    const copied = instanceDraft(
      {
        summary: 'Retreat',
        location: '',
        description: '',
        start,
        finish: start + 3 * 86400,
        allday: true,
        date: '2026-09-24',
      },
      'cal1',
      -1,
      'UTC'
    )
    expect(copied.reminders).toEqual([])
    expect(copied.allday).toBe(true)
    expect(copied.start).toBe('2026-09-24')
    expect(copied.finish).toBe('2026-09-26')
  })
})

describe('what a new event starts from', () => {
  const nine = Date.UTC(2026, 8, 25, 9) / 1000

  it('reads the span in the zones the last new event used, keeping the instants', () => {
    const draft = newDraft(nine, nine + 3600, {
      allday: false,
      calendar: 'cal1',
      reminder: 15,
      zone: { start: 'Asia/Tokyo', finish: 'Asia/Tokyo' },
      user: 'UTC',
    })
    // 09:00 UTC is 18:00 in Tokyo, the same instant.
    expect(draft.start).toBe('2026-09-25')
    expect(draft.startTime).toBe(18 * 60)
    expect(draft.finishTime).toBe(19 * 60)
    expect(draft.zone).toEqual({ start: 'Asia/Tokyo', finish: 'Asia/Tokyo' })
    expect(draftInstants(draft)).toEqual({ start: nine, finish: nine + 3600 })
    expect(draft.calendar).toBe('cal1')
    expect(draft.reminders).toEqual([15])
    expect(draft.title).toBe('')
    expect(draft.repeat.frequency).toBe('never')
  })

  it('takes the all-day switch it is given', () => {
    const draft = newDraft(nine, nine + 3600, {
      allday: true,
      calendar: 'cal1',
      reminder: -1,
      zone: { start: 'UTC', finish: 'UTC' },
      user: 'UTC',
    })
    expect(draft.allday).toBe(true)
    expect(draft.start).toBe('2026-09-25')
  })

  it("puts an all-day event on the day clicked in the user's zone, whatever zone was remembered", () => {
    // 08:00 on the 25th in Los Angeles is already the 26th in Tokyo.
    const eight = Date.UTC(2026, 8, 25, 15) / 1000
    const draft = newDraft(eight, eight + 3600, {
      allday: true,
      calendar: 'cal1',
      reminder: -1,
      zone: { start: 'Asia/Tokyo', finish: 'Asia/Tokyo' },
      user: 'America/Los_Angeles',
    })
    expect(draft.start).toBe('2026-09-25')
    expect(draft.finish).toBe('2026-09-25')
  })

  it('keeps a timed event in the remembered zone, at the same instant', () => {
    const eight = Date.UTC(2026, 8, 25, 15) / 1000
    const draft = newDraft(eight, eight + 3600, {
      allday: false,
      calendar: 'cal1',
      reminder: -1,
      zone: { start: 'Asia/Tokyo', finish: 'Asia/Tokyo' },
      user: 'America/Los_Angeles',
    })
    expect(draft.start).toBe('2026-09-26')
    expect(draft.startTime).toBe(0)
  })

  it('leaves the all-day switch and both zones of a saved event for the next', () => {
    const saved = draft({
      title: 'Flight',
      allday: false,
      zone: { start: 'Europe/London', finish: 'America/New_York' },
      location: 'LHR',
    })
    expect(remembered(saved)).toEqual({
      allday: false,
      zone: { start: 'Europe/London', finish: 'America/New_York' },
    })
    expect(remembered({ ...saved, allday: true })).toEqual({
      allday: true,
      zone: { start: 'Europe/London', finish: 'America/New_York' },
    })
    expect(REMEMBERED).toEqual({ allday: false, zone: null })
  })
})

describe('an end that falls before its start after a zone change', () => {
  const london = draft({
    start: '2026-09-24',
    startTime: 11 * 60,
    finish: '2026-09-24',
    finishTime: 12 * 60,
    zone: { start: 'Europe/London', finish: 'Europe/London' },
  })

  it('moves the end on to the next day when its zone is east of the start', () => {
    const tokyo = endAfterStart({
      ...london,
      zone: { start: 'Europe/London', finish: 'Asia/Tokyo' },
    })
    // 12:00 Tokyo on the 24th is 03:00Z, before 11:00 London; the 25th follows.
    expect(tokyo.finish).toBe('2026-09-25')
    expect(tokyo.finishTime).toBe(12 * 60)
    expect(draftInstants(tokyo).finish).toBeGreaterThan(
      draftInstants(tokyo).start
    )
  })

  it('leaves an end that still follows alone, as one west of the start does', () => {
    const newYork = {
      ...london,
      zone: { start: 'Europe/London', finish: 'America/New_York' },
    }
    expect(endAfterStart(newYork)).toBe(newYork)
    expect(endAfterStart(london)).toBe(london)
  })

  it('moves by as many days as the gap needs', () => {
    const far = endAfterStart({
      ...london,
      finish: '2026-09-18',
      zone: { start: 'Europe/London', finish: 'Asia/Tokyo' },
    })
    expect(far.finish).toBe('2026-09-25')
  })

  it('never touches an all-day draft, even one that ends before it starts', () => {
    const whole = { ...london, allday: true, finish: '2026-09-20' }
    expect(endAfterStart(whole)).toBe(whole)
  })
})

describe('when a new event starts', () => {
  const hours = { start: 8, finish: 17 }
  const today = '2026-09-28'

  it('starts today at the next whole hour', () => {
    expect(defaultStart(today, today, 14 * 60 + 37, hours)).toEqual({
      day: today,
      minutes: 15 * 60,
    })
    expect(defaultStart(today, today, 22 * 60 + 59, hours)).toEqual({
      day: today,
      minutes: 23 * 60,
    })
  })

  it('starts on another day at the start of the working hours', () => {
    expect(defaultStart('2026-10-02', today, 14 * 60 + 37, hours)).toEqual({
      day: '2026-10-02',
      minutes: 8 * 60,
    })
    expect(defaultStart('2026-10-02', today, 0, { start: 7 })).toEqual({
      day: '2026-10-02',
      minutes: 7 * 60,
    })
  })

  it("starts at tomorrow's working hours once today has no whole hour left", () => {
    expect(defaultStart(today, today, 23 * 60 + 10, hours)).toEqual({
      day: '2026-09-29',
      minutes: 8 * 60,
    })
  })

  it('holds beneath an all-day event the times a new event on its first day would have', () => {
    // Today: the next whole hour, for the default length.
    expect(beneath(today, today, 14 * 60 + 37, hours, 60)).toEqual({
      start: 15 * 60,
      finish: 16 * 60,
    })
    // Another day: the working hours.
    expect(beneath('2026-10-02', today, 14 * 60 + 37, hours, 90)).toEqual({
      start: 8 * 60,
      finish: 9 * 60 + 30,
    })
  })

  it('keeps the day an all-day event is on, where a new event would move to tomorrow', () => {
    expect(beneath(today, today, 23 * 60 + 10, hours, 60)).toEqual({
      start: 8 * 60,
      finish: 9 * 60,
    })
  })

  it("stops the end at the day's last minute", () => {
    expect(beneath(today, today, 22 * 60 + 5, hours, 120)).toEqual({
      start: 23 * 60,
      finish: 24 * 60 - 1,
    })
  })

  it('lands on today when today is on screen, else on the day the view is on', () => {
    // A week from Monday the 28th, today inside it.
    expect(creationDay(today, '2026-09-30', '2026-09-28', 7)).toBe(today)
    // The next week, paged to.
    expect(creationDay(today, '2026-10-07', '2026-10-05', 7)).toBe('2026-10-07')
    // A day view of tomorrow.
    expect(creationDay(today, '2026-09-29', '2026-09-29', 1)).toBe('2026-09-29')
    // The week before.
    expect(creationDay(today, '2026-09-23', '2026-09-21', 7)).toBe('2026-09-23')
  })
})

describe('the calendar a new event goes in', () => {
  // The built-in default is not first, as nothing orders it so.
  const calendars = [
    { id: 'work', readonly: false, default: false },
    { id: 'birthdays', readonly: true, default: false },
    { id: 'standard', readonly: false, default: true },
    { id: 'google', readonly: true, default: false },
  ]

  it('is the one the preferences name', () => {
    expect(defaultCalendar(calendars, 'work')).toBe('work')
  })

  it('is the built-in default when none is named, or the one named is gone or read-only', () => {
    expect(defaultCalendar(calendars, '')).toBe('standard')
    expect(defaultCalendar(calendars, 'deleted')).toBe('standard')
    expect(defaultCalendar(calendars, 'google')).toBe('standard')
    expect(defaultCalendar(calendars, 'birthdays')).toBe('standard')
  })

  it('is the first the user can write to without a built-in default, and none without one at all', () => {
    expect(
      defaultCalendar(
        calendars.filter((calendar) => !calendar.default),
        ''
      )
    ).toBe('work')
    expect(
      defaultCalendar(
        calendars.filter((calendar) => calendar.readonly),
        ''
      )
    ).toBe('')
  })
})

describe('moving the start in the editor', () => {
  it('keeps the length when the end is pushed past midnight', () => {
    const moved = shiftedStart(
      draft({
        start: '2026-09-16',
        startTime: 22 * 60,
        finish: '2026-09-16',
        finishTime: 23 * 60,
      }),
      '2026-09-16',
      23 * 60 + 30
    )
    expect(moved.finish).toBe('2026-09-17')
    expect(moved.finishTime).toBe(30)
  })

  it('brings an end past midnight back a day when the start moves earlier', () => {
    const moved = shiftedStart(
      draft({
        start: '2026-09-16',
        startTime: 23 * 60,
        finish: '2026-09-17',
        finishTime: 30,
      }),
      '2026-09-16',
      22 * 60
    )
    expect(moved.finish).toBe('2026-09-16')
    expect(moved.finishTime).toBe(23 * 60 + 30)
  })

  it('moves the end by as many days as the start', () => {
    const moved = shiftedStart(
      draft({
        start: '2026-09-16',
        startTime: 9 * 60,
        finish: '2026-09-16',
        finishTime: 10 * 60,
      }),
      '2026-09-18',
      9 * 60
    )
    expect(moved.finish).toBe('2026-09-18')
    expect(moved.finishTime).toBe(10 * 60)
  })

  // London's 01:00 to 02:00 comes round twice on 27 October 2024.
  const at = (text: string) => Date.parse(text) / 1000

  it('keeps a start held at the second 01:30 that is set to the same day and time', () => {
    const second = at('2024-10-27T01:30:00Z')
    const held = spannedDraft(
      draft({
        start: '2024-10-27',
        startTime: 90,
        finish: '2024-10-27',
        finishTime: 150,
      }),
      second,
      second + 3600
    )
    expect(
      draftInstants(shiftedStart(held, held.start, held.startTime)).start
    ).toBe(second)
  })

  it('keeps the time an event lasted when its start moves on the day the clocks go back', () => {
    // From the first 01:30, 00:30Z, to the second, 01:30Z, moved to start
    // at 00:30, 23:30Z: it ends an hour later, at the first 01:30.
    const opened = instanceDraft(
      {
        summary: 'Night shift',
        location: '',
        description: '',
        start: at('2024-10-27T00:30:00Z'),
        finish: at('2024-10-27T01:30:00Z'),
        allday: false,
      },
      'cal1',
      -1,
      ZONE
    )
    const moved = shiftedStart(opened, '2024-10-27', 30)
    expect([moved.finish, moved.finishTime]).toEqual(['2024-10-27', 90])
    expect(draftInstants(moved)).toEqual({
      start: at('2024-10-26T23:30:00Z'),
      finish: at('2024-10-27T00:30:00Z'),
    })
  })

  it('holds the second 01:30 an end moves onto with its start', () => {
    // From 00:00 to 01:00, an hour, moved to start at the first 01:30.
    const moved = shiftedStart(
      draft({
        start: '2024-10-27',
        startTime: 0,
        finish: '2024-10-27',
        finishTime: 60,
      }),
      '2024-10-27',
      90
    )
    expect([moved.finish, moved.finishTime]).toEqual(['2024-10-27', 90])
    expect(draftInstants(moved).finish).toBe(at('2024-10-27T01:30:00Z'))
  })
})
