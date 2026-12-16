// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { addDays, timestampAt, zonedDay, zonedMinutes } from '@mochi/web'
import { describe, expect, it, vi } from 'vitest'
import type { Component, Property } from '@/api/types/events'
import {
  alarmMinutes,
  alldayDraft,
  beneath,
  carriedDraft,
  clockedDraft,
  creationDay,
  defaultCalendar,
  defaultStart,
  nextReminder,
  componentDraft,
  copyDraft,
  formCopy,
  landing,
  deletedOccurrence,
  draftComponent,
  draftInstants,
  droppedDraft,
  editedComponents,
  endAfterStart,
  expressible,
  emptyRepeat,
  following,
  instanceDraft,
  masterComponent,
  movedDraft,
  newDraft,
  shiftedStart,
  occurrenceDraft,
  openedDraft,
  property,
  propertyInstant,
  propertyValue,
  regional,
  REMEMBERED,
  remembered,
  reminderTrigger,
  repeatRule,
  resizedDraft,
  ruleRepeat,
  savedComponents,
  savedDraft,
  savedSplit,
  savedStart,
  spannedDraft,
  splitSeries,
  startZone,
  triggerMinutes,
  truncatedSeries,
  Unmovable,
  utcValue,
  zonedDraft,
  type EventDraft,
} from './ical'

const ZONE = 'Europe/London'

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

/** Every EXDATE of a component, in order. */
function exdates(component: Component): Property[] {
  return component.properties.filter((item) => item.name === 'EXDATE')
}

function valarm(
  trigger: string,
  params: Record<string, string[]> = {}
): Component {
  return {
    name: 'VALARM',
    properties: [
      { name: 'ACTION', params: {}, value: 'DISPLAY' },
      { name: 'TRIGGER', params, value: trigger },
    ],
    components: [],
  }
}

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

describe('property values', () => {
  it('reads and writes an event colour and URL without duplicating properties', () => {
    const original = draftComponent(draft())
    original.properties.push(
      { name: 'COLOR', params: {}, value: '#ff8800' },
      { name: 'URL', params: {}, value: 'https://example.com/meeting' }
    )
    const read = componentDraft(original, 'cal1', ZONE)
    expect(read.colour).toBe('#ff8800')
    expect(read.url).toBe('https://example.com/meeting')
    const saved = draftComponent(
      { ...read, colour: '#00aaff', url: 'https://example.com/new' },
      original
    )
    expect(saved.properties.filter((item) => item.name === 'COLOR')).toEqual([
      { name: 'COLOR', params: {}, value: '#00aaff' },
    ])
    expect(saved.properties.filter((item) => item.name === 'URL')).toEqual([
      { name: 'URL', params: {}, value: 'https://example.com/new' },
    ])
  })

  it('reads a whole-day value as the start of that day in the zone', () => {
    const instant = propertyInstant(
      { name: 'DTSTART', params: { VALUE: ['DATE'] }, value: '20260916' },
      ZONE
    )
    expect(instant?.allday).toBe(true)
    // 2026-09-16 is British Summer Time, an hour ahead of UTC.
    expect(utcValue(instant!.seconds)).toBe('20260915T230000Z')
  })

  it('reads a zoned value through its TZID', () => {
    const instant = propertyInstant(
      {
        name: 'DTSTART',
        params: { TZID: ['Europe/London'] },
        value: '20260916T090000',
      },
      'UTC'
    )
    expect(utcValue(instant!.seconds)).toBe('20260916T080000Z')
    expect(instant?.zone).toBe('Europe/London')
  })

  it('reads a UTC value as written, whatever the user zone', () => {
    const instant = propertyInstant(
      { name: 'DTSTART', params: {}, value: '20260916T080000Z' },
      'Asia/Tokyo'
    )
    expect(utcValue(instant!.seconds)).toBe('20260916T080000Z')
  })

  it('reads a floating value in the user zone', () => {
    const instant = propertyInstant(
      { name: 'DTSTART', params: {}, value: '20260916T090000' },
      'Europe/London'
    )
    expect(utcValue(instant!.seconds)).toBe('20260916T080000Z')
  })

  it('answers nothing for a value it cannot read', () => {
    expect(propertyInstant(undefined, ZONE)).toBeNull()
    expect(
      propertyInstant({ name: 'DTSTART', params: {}, value: 'soon' }, ZONE)
    ).toBeNull()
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

  it('ends a whole-day series on a date, as its start is one', () => {
    const until = { ...emptyRepeat(), frequency: 'daily' as const }
    expect(
      repeatRule({ ...until, ending: 'until', until: '2026-09-30' }, ZONE, true)
    ).toBe('FREQ=DAILY;UNTIL=20260930')
    const saved = draftComponent(
      draft({
        allday: true,
        start: '2026-09-16',
        finish: '2026-09-16',
        repeat: { ...until, ending: 'until', until: '2026-09-30' },
      })
    )
    expect(propertyValue(saved, 'RRULE')).toBe('FREQ=DAILY;UNTIL=20260930')
  })

  it('gives a kept rule the end form its start takes when it turns all day or back', () => {
    const timed = ruleRepeat(
      'FREQ=WEEKLY;BYDAY=MO;UNTIL=20260930T225959Z',
      ZONE
    )
    expect(repeatRule(timed, ZONE, true)).toBe(
      'FREQ=WEEKLY;BYDAY=MO;UNTIL=20260930'
    )
    const whole = ruleRepeat('FREQ=MONTHLY;BYDAY=2TU;UNTIL=20261110', ZONE)
    expect(repeatRule(whole, ZONE, false)).toBe(
      'FREQ=MONTHLY;BYDAY=2TU;UNTIL=20261110T235959Z'
    )
    // A rule already in the right form goes back as it came.
    expect(repeatRule(timed, ZONE, false)).toBe(
      'FREQ=WEEKLY;BYDAY=MO;UNTIL=20260930T225959Z'
    )
    expect(repeatRule(whole, ZONE, true)).toBe(
      'FREQ=MONTHLY;BYDAY=2TU;UNTIL=20261110'
    )
    // Turned all day in the editor or dropped in the all-day band.
    const saved = draftComponent(draft({ allday: true, repeat: timed }))
    expect(propertyValue(saved, 'RRULE')).toBe(
      'FREQ=WEEKLY;BYDAY=MO;UNTIL=20260930'
    )
  })

  it('reads a cut series as ending the day before the cut, so touching its repeat brings nothing back', () => {
    // 09:00 London, an hour ahead of UTC.
    const start = Date.UTC(2026, 8, 1, 8, 0) / 1000
    // Cut at the 18th's occurrence: it ends a second before it.
    const cut = ruleRepeat('FREQ=DAILY;UNTIL=20260918T075959Z', ZONE, start)
    expect(cut.until).toBe('2026-09-17')
    expect(repeatRule({ ...cut, rule: '' }, ZONE)).toBe(
      'FREQ=DAILY;UNTIL=20260917T225959Z'
    )
    // The editor's end, the day's last second, and one on the last
    // occurrence's own start, as Apple writes it, read as their own day.
    expect(
      ruleRepeat('FREQ=DAILY;UNTIL=20260917T225959Z', ZONE, start).until
    ).toBe('2026-09-17')
    expect(
      ruleRepeat('FREQ=DAILY;UNTIL=20260917T080000Z', ZONE, start).until
    ).toBe('2026-09-17')
    expect(ruleRepeat('FREQ=DAILY;UNTIL=20260917', ZONE, start).until).toBe(
      '2026-09-17'
    )
    // Opened in the editor, the series reads by its own start.
    const stored = draftComponent(
      draft({
        repeat: {
          ...emptyRepeat(),
          frequency: 'daily',
          rule: 'FREQ=DAILY;UNTIL=20260918T075959Z',
        },
      })
    )
    expect(componentDraft(stored, 'cal1', ZONE).repeat.until).toBe('2026-09-17')
  })

  it('writes a count', () => {
    expect(
      repeatRule(
        { ...emptyRepeat(), frequency: 'monthly', ending: 'count', count: 5 },
        ZONE
      )
    ).toBe('FREQ=MONTHLY;COUNT=5')
  })

  it('reads a rule back into the same settings', () => {
    const repeat = ruleRepeat('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE', ZONE)
    expect(repeat.frequency).toBe('weekly')
    expect(repeat.interval).toBe(2)
    expect(repeat.weekdays).toEqual([1, 3])
    expect(repeat.ending).toBe('never')
  })

  it('reads an end date and a count', () => {
    expect(ruleRepeat('FREQ=DAILY;UNTIL=20260930T225959Z', ZONE)).toMatchObject(
      {
        ending: 'until',
        until: '2026-09-30',
      }
    )
    expect(ruleRepeat('FREQ=DAILY;COUNT=3', ZONE)).toMatchObject({
      ending: 'count',
      count: 3,
    })
  })

  it('reads an ordinal weekday as its weekday', () => {
    expect(ruleRepeat('FREQ=MONTHLY;BYDAY=2TU', ZONE).weekdays).toEqual([2])
  })

  it('ignores a rule it does not understand', () => {
    expect(ruleRepeat('FREQ=HOURLY', ZONE).frequency).toBe('never')
    expect(ruleRepeat('', ZONE).frequency).toBe('never')
  })
})

describe('reminders', () => {
  it('writes the shortest duration that says it', () => {
    expect(reminderTrigger(0)).toBe('PT0M')
    expect(reminderTrigger(15)).toBe('-PT15M')
    expect(reminderTrigger(60)).toBe('-PT1H')
    expect(reminderTrigger(1440)).toBe('-P1D')
  })

  it('reads a trigger back as minutes before the start', () => {
    expect(triggerMinutes('-PT15M')).toBe(15)
    expect(triggerMinutes('-PT1H')).toBe(60)
    expect(triggerMinutes('-P1D')).toBe(1440)
    expect(triggerMinutes('PT0M')).toBe(0)
    // A trigger after the start is a negative lead, not a reminder before it.
    expect(triggerMinutes('PT30M')).toBe(-30)
    expect(triggerMinutes('nonsense')).toBeNull()
  })

  it('reads only the alarms the reminder setting can say', () => {
    expect(alarmMinutes(valarm('-PT15M'))).toBe(15)
    expect(alarmMinutes(valarm('PT0M'))).toBe(0)
    expect(alarmMinutes(valarm('-PT15M', { RELATED: ['END'] }))).toBeNull()
    expect(
      alarmMinutes(valarm('20260927T120000Z', { VALUE: ['DATE-TIME'] }))
    ).toBeNull()
    expect(alarmMinutes(valarm('PT10M'))).toBeNull()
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

describe('draftComponent', () => {
  it('writes a timed event with its zone', () => {
    const component = draftComponent(draft())
    expect(propertyValue(component, 'SUMMARY')).toBe('Standup')
    expect(property(component, 'DTSTART')).toEqual({
      name: 'DTSTART',
      params: { TZID: [ZONE] },
      value: '20260916T090000',
    })
    expect(property(component, 'DTEND')?.value).toBe('20260916T100000')
  })

  it('writes an all-day event with an exclusive end', () => {
    const component = draftComponent(
      draft({ allday: true, start: '2026-09-16', finish: '2026-09-17' })
    )
    expect(property(component, 'DTSTART')).toEqual({
      name: 'DTSTART',
      params: { VALUE: ['DATE'] },
      value: '20260916',
    })
    expect(property(component, 'DTEND')?.value).toBe('20260918')
  })

  it('leaves out an empty location and description', () => {
    const component = draftComponent(draft())
    expect(property(component, 'LOCATION')).toBeUndefined()
    expect(property(component, 'DESCRIPTION')).toBeUndefined()
  })

  it('writes each reminder as an alarm and none when there are none', () => {
    const withAlarm = draftComponent(draft({ reminders: [30] }))
    expect(withAlarm.components).toHaveLength(1)
    expect(propertyValue(withAlarm.components[0], 'TRIGGER')).toBe('-PT30M')
    const two = draftComponent(draft({ reminders: [30, 1440] }))
    expect(
      two.components.map((item) => propertyValue(item, 'TRIGGER'))
    ).toEqual(['-PT30M', '-P1D'])
    expect(draftComponent(draft({ reminders: [] })).components).toHaveLength(0)
  })

  it("keeps an event's every reminder through a save that changed something else", () => {
    const previous: Component = {
      name: 'VEVENT',
      properties: [],
      components: [valarm('-PT10M'), valarm('-PT1H')],
    }
    const read = componentDraft(
      { ...draftComponent(draft()), components: previous.components },
      'cal1',
      'UTC'
    )
    const saved = draftComponent({ ...read, title: 'Renamed' }, previous)
    expect(
      saved.components.map((item) => propertyValue(item, 'TRIGGER'))
    ).toEqual(['-PT10M', '-PT1H'])
  })

  it('keeps the alarms the reminder setting cannot say, replacing the rest', () => {
    const previous: Component = {
      name: 'VEVENT',
      properties: [],
      components: [
        valarm('-PT15M'),
        valarm('-PT30M', { RELATED: ['END'] }),
        valarm('20260927T120000Z', { VALUE: ['DATE-TIME'] }),
        valarm('PT10M'),
      ],
    }
    const component = draftComponent(draft({ reminders: [5] }), previous)
    expect(
      component.components.map((item) => [
        propertyValue(item, 'TRIGGER'),
        property(item, 'TRIGGER')?.params,
      ])
    ).toEqual([
      ['-PT30M', { RELATED: ['END'] }],
      ['20260927T120000Z', { VALUE: ['DATE-TIME'] }],
      ['PT10M', {}],
      ['-PT5M', {}],
    ])
  })

  it('carries over properties the editor does not own', () => {
    const previous: Component = {
      name: 'VEVENT',
      properties: [
        { name: 'SUMMARY', params: {}, value: 'Old' },
        { name: 'TRANSP', params: {}, value: 'TRANSPARENT' },
        { name: 'CLASS', params: {}, value: 'PRIVATE' },
      ],
      components: [
        { name: 'VALARM', properties: [], components: [] },
        { name: 'VOTHER', properties: [], components: [] },
      ],
    }
    const component = draftComponent(draft({ reminders: [] }), previous)
    expect(propertyValue(component, 'SUMMARY')).toBe('Standup')
    expect(propertyValue(component, 'TRANSP')).toBe('TRANSPARENT')
    expect(propertyValue(component, 'CLASS')).toBe('PRIVATE')
    expect(component.components.map((item) => item.name)).toEqual(['VOTHER'])
  })
})

describe('tentative', () => {
  function event(status?: string): Component {
    const component = draftComponent(draft())
    if (status) {
      component.properties.push({ name: 'STATUS', params: {}, value: status })
    }
    return component
  }

  function statuses(component: Component): string[] {
    return component.properties
      .filter((item) => item.name === 'STATUS')
      .map((item) => item.value)
  }

  it('reads an event as tentative only when its status says so', () => {
    expect(componentDraft(event('TENTATIVE'), 'cal1', ZONE).tentative).toBe(
      true
    )
    expect(componentDraft(event('CONFIRMED'), 'cal1', ZONE).tentative).toBe(
      false
    )
    expect(componentDraft(event(), 'cal1', ZONE).tentative).toBe(false)
  })

  it('writes the status once when set, in place of any other', () => {
    const on = draft({ tentative: true })
    expect(statuses(draftComponent(on))).toEqual(['TENTATIVE'])
    expect(statuses(draftComponent(on, event('CONFIRMED')))).toEqual([
      'TENTATIVE',
    ])
    expect(statuses(draftComponent(on, event('TENTATIVE')))).toEqual([
      'TENTATIVE',
    ])
  })

  it('clears it when turned off, leaving a confirmed or cancelled status alone', () => {
    const off = draft({ tentative: false })
    expect(statuses(draftComponent(off, event('TENTATIVE')))).toEqual([])
    expect(statuses(draftComponent(off, event('CANCELLED')))).toEqual([
      'CANCELLED',
    ])
    expect(statuses(draftComponent(off, event('CONFIRMED')))).toEqual([
      'CONFIRMED',
    ])
    expect(statuses(draftComponent(off))).toEqual([])
  })

  it('keeps the status of an event whose draft says nothing of it', () => {
    const silent = draft({ tentative: undefined })
    expect(statuses(draftComponent(silent, event('TENTATIVE')))).toEqual([
      'TENTATIVE',
    ])
    expect(statuses(draftComponent(silent, event('CANCELLED')))).toEqual([
      'CANCELLED',
    ])
  })
})

describe('componentDraft', () => {
  it('reads every alarm the reminder setting can say, once each', () => {
    const component = draftComponent(draft({ reminders: [] }))
    component.components = [
      valarm('-PT15M', { RELATED: ['END'] }),
      valarm('-PT30M'),
      valarm('-P1D'),
      valarm('-PT30M'),
    ]
    expect(componentDraft(component, 'cal1', 'UTC').reminders).toEqual([
      30, 1440,
    ])
    component.components = [valarm('-PT15M', { RELATED: ['END'] })]
    expect(componentDraft(component, 'cal1', 'UTC').reminders).toEqual([])
  })

  it('reads a timed event back into the same draft', () => {
    const original = draft({
      location: 'Room 1',
      description: 'Notes',
      original: 'Notes',
    })
    const read = componentDraft(draftComponent(original), 'cal1', 'UTC')
    expect(read).toEqual(original)
  })

  it('reads an all-day event back with its last day, not the exclusive end', () => {
    const original = draft({
      allday: true,
      start: '2026-09-16',
      finish: '2026-09-18',
      startTime: 0,
      finishTime: 0,
    })
    const read = componentDraft(draftComponent(original), 'cal1', ZONE)
    expect(read.allday).toBe(true)
    expect(read.start).toBe('2026-09-16')
    expect(read.finish).toBe('2026-09-18')
  })

  it('reads a repeating event back into the same rule', () => {
    const original = draft({
      repeat: {
        ...emptyRepeat(),
        frequency: 'weekly',
        interval: 1,
        weekdays: [1, 3, 5],
      },
    })
    const read = componentDraft(draftComponent(original), 'cal1', 'UTC')
    expect(read.repeat.frequency).toBe('weekly')
    expect(read.repeat.weekdays).toEqual([1, 3, 5])
  })

  it('treats an event with no end as ending where it starts', () => {
    const component: Component = {
      name: 'VEVENT',
      properties: [
        { name: 'SUMMARY', params: {}, value: 'Point' },
        { name: 'DTSTART', params: { TZID: [ZONE] }, value: '20260916T090000' },
      ],
      components: [],
    }
    const read = componentDraft(component, 'cal1', ZONE)
    expect(read.start).toBe('2026-09-16')
    expect(read.startTime).toBe(540)
    expect(read.finishTime).toBe(540)
  })

  describe('an event written with a DURATION in place of a DTEND', () => {
    const lasting = (start: Property, duration: string): Component => ({
      name: 'VEVENT',
      properties: [
        { name: 'SUMMARY', params: {}, value: 'Standup' },
        start,
        { name: 'DURATION', params: {}, value: duration },
      ],
      components: [],
    })
    const at = (value: string): Property => ({
      name: 'DTSTART',
      params: { TZID: [ZONE] },
      value,
    })

    it('ends that long after it starts', () => {
      const read = componentDraft(
        lasting(at('20260916T090000'), 'PT1H30M'),
        'cal1',
        ZONE
      )
      expect(read.finish).toBe('2026-09-16')
      expect(read.finishTime).toBe(10 * 60 + 30)
      expect(read.zone.finish).toBe(ZONE)
    })

    it('counts a day as a calendar day across a change of clocks', () => {
      // London's clocks go back an hour early on 25 October 2026.
      const read = componentDraft(
        lasting(at('20261024T090000'), 'P1D'),
        'cal1',
        ZONE
      )
      expect(read.finish).toBe('2026-10-25')
      expect(read.finishTime).toBe(9 * 60)
    })

    it('covers whole days when it is all day', () => {
      const read = componentDraft(
        lasting(
          { name: 'DTSTART', params: { VALUE: ['DATE'] }, value: '20260916' },
          'P2D'
        ),
        'cal1',
        ZONE
      )
      expect(read.allday).toBe(true)
      expect(read.start).toBe('2026-09-16')
      expect(read.finish).toBe('2026-09-17')
    })

    it('keeps its length when saved, as a DTEND', () => {
      const stored = lasting(at('20260916T090000'), 'PT1H30M')
      const saved = draftComponent(componentDraft(stored, 'cal1', ZONE), stored)
      expect(propertyValue(saved, 'DTEND')).toBe('20260916T103000')
      expect(property(saved, 'DURATION')).toBeUndefined()
    })
  })
})

describe('editing one occurrence of a series', () => {
  const series = draftComponent(
    draft({ repeat: { ...emptyRepeat(), frequency: 'daily' } })
  )
  // The second occurrence, 2026-09-17 09:00 London.
  const occurrence = propertyInstant(
    { name: 'DTSTART', params: { TZID: [ZONE] }, value: '20260917T090000' },
    ZONE
  )!.seconds

  it('rewrites the master for "All events"', () => {
    const components = editedComponents(
      [series],
      draft({
        title: 'Renamed',
        repeat: { ...emptyRepeat(), frequency: 'daily' },
      }),
      'all',
      occurrence,
      ZONE
    )
    expect(components).toHaveLength(1)
    expect(propertyValue(components[0], 'SUMMARY')).toBe('Renamed')
    expect(propertyValue(components[0], 'RRULE')).toBe('FREQ=DAILY')
  })

  it('adds an override carrying a matching RECURRENCE-ID for "This event"', () => {
    const components = editedComponents(
      [series],
      draft({
        title: 'Just once',
        start: '2026-09-17',
        startTime: 11 * 60,
        finish: '2026-09-17',
        finishTime: 12 * 60,
      }),
      'one',
      occurrence,
      ZONE
    )
    expect(components).toHaveLength(2)
    const override = components[1]
    expect(propertyValue(override, 'SUMMARY')).toBe('Just once')
    expect(property(override, 'RECURRENCE-ID')).toEqual({
      name: 'RECURRENCE-ID',
      params: { TZID: [ZONE] },
      value: '20260917T090000',
    })
    // The override describes one occurrence, so it carries no rule of its own.
    expect(property(override, 'RRULE')).toBeUndefined()
    expect(propertyValue(components[0], 'RRULE')).toBe('FREQ=DAILY')
  })

  it('replaces an earlier override of the same occurrence', () => {
    const first = editedComponents(
      [series],
      draft({ title: 'First' }),
      'one',
      occurrence,
      ZONE
    )
    const second = editedComponents(
      first,
      draft({ title: 'Second' }),
      'one',
      occurrence,
      ZONE
    )
    expect(second).toHaveLength(2)
    expect(propertyValue(second[1], 'SUMMARY')).toBe('Second')
  })

  it('keeps the series own rule and exception dates off the override', () => {
    const withException = deletedOccurrence([series], occurrence, ZONE)!
    const components = editedComponents(
      withException,
      draft({ title: 'Just once' }),
      'one',
      propertyInstant(
        { name: 'DTSTART', params: { TZID: [ZONE] }, value: '20260918T090000' },
        ZONE
      )!.seconds,
      ZONE
    )
    const override = components[components.length - 1]
    expect(property(override, 'RRULE')).toBeUndefined()
    expect(property(override, 'EXDATE')).toBeUndefined()
    expect(propertyValue(components[0], 'EXDATE')).toBe('20260917T090000')
  })

  it('names the master by date when the series is all-day', () => {
    const allday = draftComponent(
      draft({
        allday: true,
        start: '2026-09-16',
        finish: '2026-09-16',
        repeat: { ...emptyRepeat(), frequency: 'daily' },
      })
    )
    const day = propertyInstant(
      { name: 'DTSTART', params: { VALUE: ['DATE'] }, value: '20260917' },
      ZONE
    )!.seconds
    const components = editedComponents(
      [allday],
      draft({ allday: true, start: '2026-09-17', finish: '2026-09-17' }),
      'one',
      day,
      ZONE
    )
    expect(property(components[1], 'RECURRENCE-ID')).toEqual({
      name: 'RECURRENCE-ID',
      params: { VALUE: ['DATE'] },
      value: '20260917',
    })
  })
})

describe('deleting one occurrence of a series', () => {
  const series = draftComponent(
    draft({ repeat: { ...emptyRepeat(), frequency: 'daily' } })
  )
  const occurrence = propertyInstant(
    { name: 'DTSTART', params: { TZID: [ZONE] }, value: '20260917T090000' },
    ZONE
  )!.seconds

  it('adds the occurrence to the master exception list', () => {
    const components = deletedOccurrence([series], occurrence, ZONE)!
    expect(property(components[0], 'EXDATE')).toEqual({
      name: 'EXDATE',
      params: { TZID: [ZONE] },
      value: '20260917T090000',
    })
  })

  it('writes a second exception as a property of its own', () => {
    const once = deletedOccurrence([series], occurrence, ZONE)!
    const later = propertyInstant(
      { name: 'DTSTART', params: { TZID: [ZONE] }, value: '20260918T090000' },
      ZONE
    )!.seconds
    const twice = deletedOccurrence(once, later, ZONE)!
    expect(exdates(twice[0])).toEqual([
      { name: 'EXDATE', params: { TZID: [ZONE] }, value: '20260917T090000' },
      { name: 'EXDATE', params: { TZID: [ZONE] }, value: '20260918T090000' },
    ])
  })

  it('leaves an exception another client wrote in UTC as it was', () => {
    const utc = {
      ...series,
      properties: [
        ...series.properties,
        { name: 'EXDATE', params: {}, value: '20260919T080000Z' },
      ],
    }
    const components = deletedOccurrence([utc], occurrence, ZONE)!
    expect(exdates(components[0])).toEqual([
      { name: 'EXDATE', params: {}, value: '20260919T080000Z' },
      { name: 'EXDATE', params: { TZID: [ZONE] }, value: '20260917T090000' },
    ])
  })

  it('drops an override of the occurrence it excludes', () => {
    const withOverride = editedComponents(
      [series],
      draft({ title: 'Moved' }),
      'one',
      occurrence,
      ZONE
    )
    const components = deletedOccurrence(withOverride, occurrence, ZONE)!
    expect(components).toHaveLength(1)
    expect(propertyValue(components[0], 'EXDATE')).toBe('20260917T090000')
  })

  it('answers nothing when there is no master to change', () => {
    expect(deletedOccurrence([], occurrence, ZONE)).toBeNull()
  })
})

describe('masterComponent', () => {
  it('picks the component with no RECURRENCE-ID', () => {
    const master: Component = {
      name: 'VEVENT',
      properties: [{ name: 'SUMMARY', params: {}, value: 'Series' }],
      components: [],
    }
    const override: Component = {
      name: 'VEVENT',
      properties: [
        { name: 'RECURRENCE-ID', params: {}, value: '20260917T080000Z' },
      ],
      components: [],
    }
    expect(masterComponent([override, master])).toBe(master)
    expect(masterComponent([])).toBeUndefined()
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

  it('writes each end with its own TZID', () => {
    const component = draftComponent(flight)
    expect(property(component, 'DTSTART')?.params.TZID).toEqual([
      'Europe/London',
    ])
    expect(property(component, 'DTEND')?.params.TZID).toEqual([
      'America/New_York',
    ])
    // 10:00 London is 09:00Z, 13:00 New York is 17:00Z: eight hours.
    const { start, finish } = draftInstants(flight)
    expect(finish - start).toBe(8 * 3600)
  })

  it('reads each end back in its own zone', () => {
    const read = componentDraft(draftComponent(flight), 'cal', 'UTC')
    expect(read.zone).toEqual({
      start: 'Europe/London',
      finish: 'America/New_York',
    })
    expect([read.startTime, read.finishTime]).toEqual([600, 780])
  })

  it('gives a DTEND without a zone the start zone, a start in UTC UTC, and a floating one the user zone', () => {
    const one = componentDraft(
      {
        name: 'VEVENT',
        properties: [
          {
            name: 'DTSTART',
            params: { TZID: ['Asia/Tokyo'] },
            value: '20260925T090000',
          },
          { name: 'DTEND', params: {}, value: '20260925T003000Z' },
        ],
        components: [],
      },
      'cal',
      'Europe/London'
    )
    expect(one.zone).toEqual({ start: 'Asia/Tokyo', finish: 'Asia/Tokyo' })
    const read = (start: string, finish: string) =>
      componentDraft(
        {
          name: 'VEVENT',
          properties: [
            { name: 'DTSTART', params: {}, value: start },
            { name: 'DTEND', params: {}, value: finish },
          ],
          components: [],
        },
        'cal',
        'Europe/London'
      ).zone
    expect([
      read('20260925T090000Z', '20260925T100000Z'),
      read('20260925T090000', '20260925T100000'),
    ]).toEqual([
      { start: 'UTC', finish: 'UTC' },
      { start: 'Europe/London', finish: 'Europe/London' },
    ])
  })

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

describe('cutting a series at an occurrence', () => {
  const daily = { ...emptyRepeat(), frequency: 'daily' as const }
  const series = draftComponent(draft({ repeat: daily }))
  const at = (value: string) =>
    propertyInstant({ name: 'DTSTART', params: { TZID: [ZONE] }, value }, ZONE)!
      .seconds
  // The third occurrence, 2026-09-18 09:00 London.
  const third = at('20260918T090000')

  it('ends the old series just before the occurrence, in UTC, dropping any COUNT', () => {
    const counted = draftComponent(
      draft({ repeat: { ...daily, ending: 'count', count: 10 } })
    )
    const before = truncatedSeries([counted], third, ZONE)!
    // 09:00 BST is 08:00 UTC; the last moment before it.
    expect(propertyValue(before[0], 'RRULE')).toBe(
      'FREQ=DAILY;UNTIL=20260918T075959Z'
    )
  })

  it('names the day before for an all-day series', () => {
    const allday = draftComponent(
      draft({
        allday: true,
        start: '2026-09-16',
        finish: '2026-09-16',
        repeat: daily,
      })
    )
    const day = propertyInstant(
      { name: 'DTSTART', params: { VALUE: ['DATE'] }, value: '20260918' },
      ZONE
    )!.seconds
    const before = truncatedSeries([allday], day, ZONE)!
    expect(propertyValue(before[0], 'RRULE')).toBe('FREQ=DAILY;UNTIL=20260917')
  })

  it('keeps the overrides and listed dates before the cut on the old series and drops the rest', () => {
    const earlier = editedComponents(
      [series],
      draft({ title: 'Earlier' }),
      'one',
      at('20260917T090000'),
      ZONE
    )
    const both = editedComponents(
      earlier,
      draft({ title: 'Later' }),
      'one',
      at('20260920T090000'),
      ZONE
    )
    const excluded = deletedOccurrence(both, at('20260919T090000'), ZONE)!
    const before = truncatedSeries(excluded, third, ZONE)!
    expect(before.map((item) => propertyValue(item, 'SUMMARY'))).toEqual([
      'Standup',
      'Earlier',
    ])
    expect(property(before[0], 'EXDATE')).toBeUndefined()
  })

  it('answers nothing for the first occurrence, or for an event that does not repeat', () => {
    expect(truncatedSeries([series], at('20260916T090000'), ZONE)).toBeNull()
    expect(
      truncatedSeries([draftComponent(draft())], at('20260916T090000'), ZONE)
    ).toBeNull()
  })

  it('starts the new series where the occurrence now lands, carrying later overrides and dates along', () => {
    const later = editedComponents(
      [series],
      draft({
        title: 'Later',
        start: '2026-09-20',
        startTime: 14 * 60,
        finish: '2026-09-20',
        finishTime: 15 * 60,
      }),
      'one',
      at('20260920T090000'),
      ZONE
    )
    const excluded = deletedOccurrence(later, at('20260919T090000'), ZONE)!
    // The occurrence dragged an hour later: 10:00 on the 18th.
    const moved = draft({
      start: '2026-09-18',
      startTime: 10 * 60,
      finish: '2026-09-18',
      finishTime: 11 * 60,
      repeat: daily,
    })
    const split = splitSeries(excluded, moved, third, ZONE)!
    expect(propertyValue(split.after[0], 'DTSTART')).toBe('20260918T100000')
    expect(propertyValue(split.after[0], 'RRULE')).toBe('FREQ=DAILY')
    // The excluded 19th moves an hour with the series.
    expect(propertyValue(split.after[0], 'EXDATE')).toBe('20260919T100000')
    // The 20th's override keeps its own title and length, an hour later,
    // and names the occurrence the new series has there.
    const carried = split.after[1]
    expect(propertyValue(carried, 'SUMMARY')).toBe('Later')
    expect(propertyValue(carried, 'DTSTART')).toBe('20260920T150000')
    expect(propertyValue(carried, 'DTEND')).toBe('20260920T160000')
    expect(property(carried, 'RECURRENCE-ID')).toEqual({
      name: 'RECURRENCE-ID',
      params: { TZID: [ZONE] },
      value: '20260920T100000',
    })
    expect(propertyValue(split.before[0], 'RRULE')).toBe(
      'FREQ=DAILY;UNTIL=20260918T075959Z'
    )
    expect(split.before).toHaveLength(1)
  })

  it('reads the series as it stands at a later occurrence', () => {
    const read = occurrenceDraft(series, third, 'cal1', ZONE)
    expect(read.start).toBe('2026-09-18')
    expect(read.startTime).toBe(9 * 60)
    expect(read.repeat.frequency).toBe('daily')
  })

  it('moves an all-day draft by whole days without losing its last day', () => {
    const whole = draft({
      allday: true,
      start: '2026-09-16',
      finish: '2026-09-17',
    })
    const moved = movedDraft(whole, 2 * 86400)
    expect(moved.start).toBe('2026-09-18')
    expect(moved.finish).toBe('2026-09-19')
  })
})

describe('moving a whole series', () => {
  const daily = { ...emptyRepeat(), frequency: 'daily' as const }
  const series = draftComponent(draft({ repeat: daily }))
  const at = (value: string) =>
    propertyInstant({ name: 'DTSTART', params: { TZID: [ZONE] }, value }, ZONE)!
      .seconds

  it('takes the overrides and exception dates along when the master moves', () => {
    const withOverride = editedComponents(
      [series],
      draft({
        title: 'Once',
        start: '2026-09-17',
        startTime: 14 * 60,
        finish: '2026-09-17',
        finishTime: 15 * 60,
      }),
      'one',
      at('20260917T090000'),
      ZONE
    )
    const excluded = deletedOccurrence(
      withOverride,
      at('20260918T090000'),
      ZONE
    )!
    const moved = editedComponents(
      excluded,
      draft({ startTime: 10 * 60, finishTime: 11 * 60, repeat: daily }),
      'all',
      at('20260917T090000'),
      ZONE
    )
    expect(propertyValue(moved[0], 'DTSTART')).toBe('20260916T100000')
    expect(propertyValue(moved[0], 'EXDATE')).toBe('20260918T100000')
    const override = moved[1]
    expect(propertyValue(override, 'SUMMARY')).toBe('Once')
    expect(propertyValue(override, 'DTSTART')).toBe('20260917T150000')
    expect(propertyValue(override, 'RECURRENCE-ID')).toBe('20260917T100000')
  })

  it('leaves the overrides alone when only the title changes', () => {
    const withOverride = editedComponents(
      [series],
      draft({ title: 'Once' }),
      'one',
      at('20260917T090000'),
      ZONE
    )
    const renamed = editedComponents(
      withOverride,
      draft({ title: 'Renamed', repeat: daily }),
      'all',
      at('20260917T090000'),
      ZONE
    )
    expect(renamed[1]).toBe(withOverride[1])
  })

  // Another client may write several dates into one EXDATE; the moved series
  // writes each as its own.
  const listed = {
    ...series,
    properties: [
      ...series.properties,
      {
        name: 'EXDATE',
        params: { TZID: [ZONE] },
        value: '20260917T090000,20260919T090000',
      },
    ],
  }

  it('writes each exception date of a moved series as a property of its own', () => {
    const moved = editedComponents(
      [listed],
      draft({ startTime: 10 * 60, finishTime: 11 * 60, repeat: daily }),
      'all',
      at('20260916T090000'),
      ZONE
    )
    expect(exdates(moved[0])).toEqual([
      { name: 'EXDATE', params: { TZID: [ZONE] }, value: '20260917T100000' },
      { name: 'EXDATE', params: { TZID: [ZONE] }, value: '20260919T100000' },
    ])
  })

  it('writes each exception date as a property of its own on both sides of a cut', () => {
    const more = {
      ...listed,
      properties: [
        ...listed.properties,
        {
          name: 'EXDATE',
          params: { TZID: [ZONE] },
          value: '20260921T090000,20260922T090000',
        },
      ],
    }
    // The occurrence of the 20th dragged an hour later.
    const moved = draft({
      start: '2026-09-20',
      startTime: 10 * 60,
      finish: '2026-09-20',
      finishTime: 11 * 60,
      repeat: daily,
    })
    const split = splitSeries([more], moved, at('20260920T090000'), ZONE)!
    expect(exdates(split.before[0])).toEqual([
      { name: 'EXDATE', params: { TZID: [ZONE] }, value: '20260917T090000' },
      { name: 'EXDATE', params: { TZID: [ZONE] }, value: '20260919T090000' },
    ])
    expect(exdates(split.after[0])).toEqual([
      { name: 'EXDATE', params: { TZID: [ZONE] }, value: '20260921T100000' },
      { name: 'EXDATE', params: { TZID: [ZONE] }, value: '20260922T100000' },
    ])
  })
})

describe('opening an occurrence of a series', () => {
  const daily = { ...emptyRepeat(), frequency: 'daily' as const }
  const series = draftComponent(draft({ repeat: daily }))
  const at = (value: string) =>
    propertyInstant({ name: 'DTSTART', params: { TZID: [ZONE] }, value }, ZONE)!
      .seconds
  // The third occurrence, 2026-09-18 09:00 London.
  const third = at('20260918T090000')
  const opened = () => openedDraft([series], third, 'cal1', ZONE, true)!

  it('reads a plain occurrence on its own day', () => {
    const read = opened()
    expect(read.start).toBe('2026-09-18')
    expect(read.startTime).toBe(9 * 60)
    expect(read.finish).toBe('2026-09-18')
    expect(read.repeat.frequency).toBe('daily')
  })

  it('reads an occurrence that has an override from the override', () => {
    const changed = editedComponents(
      [series],
      draft({
        title: 'Once',
        start: '2026-09-18',
        startTime: 14 * 60,
        finish: '2026-09-18',
        finishTime: 15 * 60,
      }),
      'one',
      third,
      ZONE
    )
    const read = openedDraft(changed, third, 'cal1', ZONE, true)!
    expect(read.title).toBe('Once')
    expect(read.start).toBe('2026-09-18')
    expect(read.startTime).toBe(14 * 60)
  })

  // The 17th's occurrence and every later one moved to 10:00 and renamed by
  // an override for this and future occurrences.
  const second = at('20260917T090000')
  const ranged = () =>
    editedComponents(
      [series],
      draft({
        title: 'Later',
        start: '2026-09-17',
        startTime: 10 * 60,
        finish: '2026-09-17',
        finishTime: 11 * 60,
      }),
      'one',
      second,
      ZONE
    ).map((item) => ({
      ...item,
      properties: item.properties.map((entry) =>
        entry.name === 'RECURRENCE-ID'
          ? { ...entry, params: { ...entry.params, RANGE: ['THISANDFUTURE'] } }
          : entry
      ),
    }))

  it('reads an occurrence a range override governs from it, where it is listed', () => {
    const governing = { override: second, start: at('20260918T100000') }
    const read = openedDraft(ranged(), third, 'cal1', ZONE, true, undefined, governing)!
    expect(read.title).toBe('Later')
    expect(read.start).toBe('2026-09-18')
    expect(read.startTime).toBe(10 * 60)
    expect(read.finishTime).toBe(11 * 60)
    expect(read.repeat.frequency).toBe('daily')
    expect(openedDraft(ranged(), third, 'cal1', ZONE, true)!.title).not.toBe(
      'Later'
    )
  })

  it('keeps an override\'s range when a move of the series carries it', () => {
    const first = at('20260916T090000')
    const components = ranged()
    const written = savedComponents(
      components,
      {
        ...openedDraft(components, first, 'cal1', ZONE, true)!,
        start: '2026-09-17',
        finish: '2026-09-17',
      },
      'all',
      first,
      ZONE
    )
    const named = written
      .flatMap((item) => item.properties)
      .find((entry) => entry.name === 'RECURRENCE-ID')!
    expect(named.value).toBe('20260918T090000')
    expect(named.params?.RANGE).toEqual(['THISANDFUTURE'])
  })

  /** Each override's RECURRENCE-ID with its RANGE, start, end and title. */
  const overrides = (components: Component[]) =>
    components
      .filter((item) => property(item, 'RECURRENCE-ID'))
      .map((item) => {
        const id = property(item, 'RECURRENCE-ID')!
        return [
          id.value,
          id.params?.RANGE?.[0] ?? '',
          propertyValue(item, 'DTSTART'),
          propertyValue(item, 'DTEND'),
          propertyValue(item, 'SUMMARY'),
        ]
      })
  /** `components` with the master's rule replaced by `rule`. */
  const ruled = (components: Component[], rule: string) =>
    components.map((item) =>
      property(item, 'RECURRENCE-ID')
        ? item
        : {
            ...item,
            properties: item.properties.map((entry) =>
              entry.name === 'RRULE' ? { ...entry, value: rule } : entry
            ),
          }
    )

  it('writes "This event" of an occurrence whose override governs those after it for that one alone, the range going on from the next', () => {
    const written = editedComponents(
      ranged(),
      { ...openedDraft(ranged(), second, 'cal1', ZONE, true)!, title: 'Once' },
      'one',
      second,
      ZONE
    )
    expect(overrides(written)).toEqual([
      ['20260917T090000', '', '20260917T100000', '20260917T110000', 'Once'],
      [
        '20260918T090000',
        'THISANDFUTURE',
        '20260918T100000',
        '20260918T110000',
        'Later',
      ],
    ])
  })

  it('deletes an occurrence whose override governs those after it alone, the range going on from the next', () => {
    const written = deletedOccurrence(ranged(), second, ZONE)!
    expect(propertyValue(written[0], 'EXDATE')).toBe('20260917T090000')
    expect(overrides(written)).toEqual([
      [
        '20260918T090000',
        'THISANDFUTURE',
        '20260918T100000',
        '20260918T110000',
        'Later',
      ],
    ])
  })

  it('moves the range past an occurrence an override of its own names', () => {
    const own = editedComponents(
      ranged(),
      draft({
        title: 'Alone',
        start: '2026-09-18',
        startTime: 12 * 60,
        finish: '2026-09-18',
        finishTime: 13 * 60,
      }),
      'one',
      third,
      ZONE
    )
    const written = deletedOccurrence(own, second, ZONE)!
    expect(overrides(written)).toEqual([
      ['20260918T090000', '', '20260918T120000', '20260918T130000', 'Alone'],
      [
        '20260919T090000',
        'THISANDFUTURE',
        '20260919T100000',
        '20260919T110000',
        'Later',
      ],
    ])
  })

  it('drops the range where the series has no occurrence after it', () => {
    const ended = ruled(ranged(), 'FREQ=DAILY;COUNT=2')
    expect(overrides(deletedOccurrence(ended, second, ZONE)!)).toEqual([])
  })

  describe('an occurrence a range override governs, saved for "All events"', () => {
    const governing = { override: second, start: at('20260918T100000') }
    const opened = () =>
      openedDraft(ranged(), third, 'cal1', ZONE, true, undefined, governing)!
    const save = (draft: EventDraft) =>
      savedComponents(ranged(), draft, 'all', third, ZONE, undefined, governing)

    it('writes the series as it was when nothing was changed', () => {
      expect(save(opened())).toEqual(ranged())
      expect(
        savedDraft(ranged(), opened(), third, ZONE, undefined, governing)
      ).toEqual(opened())
    })

    it('moves the series and the range as far as the form moved, once', () => {
      const written = save({
        ...opened(),
        startTime: 11 * 60,
        finishTime: 12 * 60,
      })
      expect(propertyValue(written[0], 'DTSTART')).toBe('20260916T100000')
      expect(propertyValue(written[0], 'SUMMARY')).toBe('Standup')
      expect(overrides(written)).toEqual([
        [
          '20260917T100000',
          'THISANDFUTURE',
          '20260917T110000',
          '20260917T120000',
          'Later',
        ],
      ])
    })

    it('takes a field the form changed onto the series, and leaves the rest', () => {
      const written = save({ ...opened(), title: 'Renamed' })
      expect(propertyValue(written[0], 'SUMMARY')).toBe('Renamed')
      expect(propertyValue(written[0], 'DTSTART')).toBe('20260916T090000')
      expect(overrides(written)).toEqual([
        [
          '20260917T090000',
          'THISANDFUTURE',
          '20260917T100000',
          '20260917T110000',
          'Later',
        ],
      ])
    })
  })

  it.each([
    ['as it was opened', 10, '20260919T100000', '20260919T140000'],
    ['moved an hour later', 11, '20260919T110000', '20260919T150000'],
  ])(
    'writes "This and following" of a governed occurrence %s from the range override, an override after it keeping its own time but for the move',
    (_, hour, named, starts) => {
      // The 19th's own override, at 14:00.
      const own = editedComponents(
        ranged(),
        draft({
          title: 'Afternoon',
          start: '2026-09-19',
          startTime: 14 * 60,
          finish: '2026-09-19',
          finishTime: 15 * 60,
        }),
        'one',
        at('20260919T090000'),
        ZONE
      )
      const governing = { override: second, start: at('20260918T100000') }
      const opened = openedDraft(
        own,
        third,
        'cal1',
        ZONE,
        true,
        undefined,
        governing
      )!
      const split = savedSplit(
        own,
        { ...opened, startTime: hour * 60, finishTime: (hour + 1) * 60 },
        third,
        ZONE,
        undefined,
        governing
      )!
      expect([
        propertyValue(split.after[0], 'DTSTART'),
        propertyValue(split.after[0], 'SUMMARY'),
      ]).toEqual([`20260918T${hour}0000`, 'Later'])
      expect(overrides(split.after)).toEqual([
        [named, '', starts, starts.replace(/T(\d\d)/, (_, h) => `T${Number(h) + 1}`), 'Afternoon'],
      ])
    }
  )

  it('writes "This event" of a governed occurrence keeping what its form does not hold from the range override', () => {
    const tagged = ranged().map((item) =>
      property(item, 'RECURRENCE-ID')
        ? {
            ...item,
            properties: [
              ...item.properties,
              { name: 'CATEGORIES', params: {}, value: 'Late' },
            ],
          }
        : item
    )
    const governing = { override: second, start: at('20260918T100000') }
    const opened = openedDraft(
      tagged,
      third,
      'cal1',
      ZONE,
      true,
      undefined,
      governing
    )!
    const written = savedComponents(
      tagged,
      opened,
      'one',
      third,
      ZONE,
      undefined,
      governing
    )
    const single = written.find(
      (item) => propertyValue(item, 'RECURRENCE-ID') === '20260918T090000'
    )!
    expect(propertyValue(single, 'SUMMARY')).toBe('Later')
    expect(propertyValue(single, 'CATEGORIES')).toBe('Late')
    expect(propertyValue(single, 'DTSTART')).toBe('20260918T100000')
  })

  it('leaves an override of one occurrence to that one', () => {
    const single = editedComponents(
      [series],
      draft({
        title: 'Once',
        start: '2026-09-17',
        startTime: 10 * 60,
        finish: '2026-09-17',
        finishTime: 11 * 60,
      }),
      'one',
      second,
      ZONE
    )
    expect(overrides(deletedOccurrence(single, second, ZONE)!)).toEqual([])
  })

  it('reads an event that does not repeat as it is', () => {
    const single = draftComponent(draft())
    const read = openedDraft([single], third, 'cal1', ZONE, false)!
    expect(read.start).toBe('2026-09-16')
    expect(read.startTime).toBe(9 * 60)
  })

  it('writes "This event" on the occurrence\'s own day', () => {
    const written = savedComponents(
      [series],
      { ...opened(), title: 'Renamed' },
      'one',
      third,
      ZONE
    )
    expect(written[0]).toBe(series)
    const override = written[1]
    expect(propertyValue(override, 'SUMMARY')).toBe('Renamed')
    expect(propertyValue(override, 'DTSTART')).toBe('20260918T090000')
    expect(propertyValue(override, 'DTEND')).toBe('20260918T100000')
    expect(propertyValue(override, 'RECURRENCE-ID')).toBe('20260918T090000')
  })

  it('keeps the series start when "All events" changes only the title', () => {
    const written = savedComponents(
      [series],
      { ...opened(), title: 'Renamed' },
      'all',
      third,
      ZONE
    )
    expect(written).toHaveLength(1)
    expect(propertyValue(written[0], 'SUMMARY')).toBe('Renamed')
    expect(propertyValue(written[0], 'DTSTART')).toBe('20260916T090000')
    expect(propertyValue(written[0], 'RRULE')).toBe('FREQ=DAILY')
  })

  it('moves every occurrence when "All events" changes the time', () => {
    const written = savedComponents(
      [series],
      { ...opened(), startTime: 11 * 60, finishTime: 12 * 60 },
      'all',
      third,
      ZONE
    )
    expect(propertyValue(written[0], 'DTSTART')).toBe('20260916T110000')
    expect(propertyValue(written[0], 'DTEND')).toBe('20260916T120000')
  })

  it('splits "This and following" at the occurrence', () => {
    const split = splitSeries([series], opened(), third, ZONE)!
    expect(propertyValue(split.after[0], 'DTSTART')).toBe('20260918T090000')
    expect(propertyValue(split.before[0], 'RRULE')).toBe(
      'FREQ=DAILY;UNTIL=20260918T075959Z'
    )
  })
})

describe('saving a changed occurrence', () => {
  const daily = { ...emptyRepeat(), frequency: 'daily' as const }
  const series = draftComponent(draft({ repeat: daily }))
  const at = (value: string) =>
    propertyInstant({ name: 'DTSTART', params: { TZID: [ZONE] }, value }, ZONE)!
      .seconds
  const third = at('20260918T090000')
  // The 18th renamed and moved to 14:00, and the 20th renamed.
  const changed = editedComponents(
    editedComponents(
      [series],
      draft({
        title: 'Once',
        start: '2026-09-18',
        startTime: 14 * 60,
        finish: '2026-09-18',
        finishTime: 15 * 60,
      }),
      'one',
      third,
      ZONE
    ),
    draft({ title: 'Later', start: '2026-09-20', finish: '2026-09-20' }),
    'one',
    at('20260920T090000'),
    ZONE
  )
  // The 18th opened in the editor and given a location.
  const edited = () => ({
    ...openedDraft(changed, third, 'cal1', ZONE, true)!,
    location: 'Room 2',
  })
  const summaries = (list: Component[]) =>
    list.map((item) => propertyValue(item, 'SUMMARY'))

  it("opens on the override's own values with the series' rule", () => {
    const read = openedDraft(changed, third, 'cal1', ZONE, true)!
    expect(read.title).toBe('Once')
    expect(read.startTime).toBe(14 * 60)
    expect(read.repeat.frequency).toBe('daily')
  })

  it('writes "This event" as the override, with no rule', () => {
    const written = savedComponents(changed, edited(), 'one', third, ZONE)
    expect(propertyValue(written[0], 'RRULE')).toBe('FREQ=DAILY')
    const override = written[written.length - 1]
    expect(propertyValue(override, 'LOCATION')).toBe('Room 2')
    expect(propertyValue(override, 'DTSTART')).toBe('20260918T140000')
    expect(propertyValue(override, 'RECURRENCE-ID')).toBe('20260918T090000')
    expect(property(override, 'RRULE')).toBeUndefined()
  })

  it('makes "All events" the form as shown, measured from the occurrence\'s place', () => {
    const written = savedComponents(changed, edited(), 'all', third, ZONE)
    const master = written[0]
    expect(propertyValue(master, 'RRULE')).toBe('FREQ=DAILY')
    expect(propertyValue(master, 'DTSTART')).toBe('20260916T140000')
    expect(propertyValue(master, 'SUMMARY')).toBe('Once')
    expect(propertyValue(master, 'LOCATION')).toBe('Room 2')
    // The 18th's override is what the form replaced; the 20th's stays,
    // moved the five hours the series moved.
    expect(summaries(written)).toEqual(['Once', 'Later'])
    expect(propertyValue(written[1], 'RECURRENCE-ID')).toBe('20260920T140000')
  })

  it('starts "This and following" from the form, still repeating, without the old override', () => {
    const split = savedSplit(changed, edited(), third, ZONE)!
    expect(propertyValue(split.before[0], 'RRULE')).toBe(
      'FREQ=DAILY;UNTIL=20260918T075959Z'
    )
    const head = split.after[0]
    expect(propertyValue(head, 'RRULE')).toBe('FREQ=DAILY')
    expect(propertyValue(head, 'DTSTART')).toBe('20260918T140000')
    expect(propertyValue(head, 'LOCATION')).toBe('Room 2')
    expect(summaries(split.after)).toEqual(['Once', 'Later'])
    expect(propertyValue(split.after[1], 'RECURRENCE-ID')).toBe(
      '20260920T140000'
    )
  })

  it("carries a dragged occurrence's override along, since a drag starts from the master", () => {
    const dragged = movedDraft(
      occurrenceDraft(series, third, 'cal1', ZONE),
      3600
    )
    const split = splitSeries(changed, dragged, third, ZONE)!
    expect(summaries(split.after)).toEqual(['Standup', 'Once', 'Later'])
  })
})

// London's clocks go back an hour at 02:00 on Sunday 27 October 2024 and on
// an hour at 01:00 on Sunday 30 March 2025. A series moved by whole days
// keeps the time of day of every occurrence, so what it carries along moves
// by the clock too: by the same seconds it would land an hour off.
describe('a series moved across a change of clocks', () => {
  const london = (value: string) =>
    propertyInstant({ name: 'DTSTART', params: { TZID: [ZONE] }, value }, ZONE)!
      .seconds
  const zoned = (name: string, value: string): Property => ({
    name,
    params: { TZID: [ZONE] },
    value,
  })
  const plain = (name: string, value: string): Property => ({
    name,
    params: {},
    value,
  })
  const event = (properties: Property[]): Component => ({
    name: 'VEVENT',
    properties: [plain('UID', 'uid-1@mochi'), ...properties],
    components: [],
  })

  /**
   * A daily London series at 09:00 from `from`, with the occurrence on `late`
   * moved to 14:00, the one on `excluded` taken out and 18:00 on `added`
   * added, each day as YYYYMMDD.
   */
  const daily = (
    from: string,
    late: string,
    excluded: string,
    added: string
  ): Component[] => [
    event([
      plain('SUMMARY', 'Standup'),
      zoned('DTSTART', `${from}T090000`),
      zoned('DTEND', `${from}T100000`),
      plain('RRULE', 'FREQ=DAILY'),
      zoned('EXDATE', `${excluded}T090000`),
      zoned('RDATE', `${added}T180000`),
    ]),
    event([
      plain('SUMMARY', 'Late'),
      zoned('RECURRENCE-ID', `${late}T090000`),
      zoned('DTSTART', `${late}T140000`),
      zoned('DTEND', `${late}T150000`),
    ]),
  ]

  /** What a written series carries: its override's dates and its listed ones. */
  const carried = (written: Component[]) => {
    const head = written.find((item) => !property(item, 'RECURRENCE-ID'))!
    const late = written.find((item) => property(item, 'RECURRENCE-ID'))!
    return {
      head: propertyValue(head, 'DTSTART'),
      occurrence: propertyValue(late, 'RECURRENCE-ID'),
      start: propertyValue(late, 'DTSTART'),
      finish: propertyValue(late, 'DTEND'),
      excluded: propertyValue(head, 'EXDATE'),
      added: propertyValue(head, 'RDATE'),
    }
  }

  /** The series' draft with its first day moved to `day`, YYYY-MM-DD. */
  const onto = (components: Component[], day: string): EventDraft => ({
    ...componentDraft(components[0], 'cal1', ZONE),
    start: day,
    finish: day,
  })

  it('carries what falls after the change by the clock when "All events" moves it there', () => {
    // From Wednesday 23 October to Saturday the 26th, both in summer time:
    // the override of the 24th, the 25th's exclusion and the 26th's added
    // date all land after the change.
    const components = daily('20241023', '20241024', '20241025', '20241026')
    const written = editedComponents(
      components,
      onto(components, '2024-10-26'),
      'all',
      london('20241023T090000'),
      ZONE
    )
    expect(carried(written)).toEqual({
      head: '20241026T090000',
      occurrence: '20241027T090000',
      start: '20241027T140000',
      finish: '20241027T150000',
      excluded: '20241028T090000',
      added: '20241029T180000',
    })
  })

  it('carries what stays after the change by the clock when "All events" moves the start across it', () => {
    // From Thursday 27 March, in winter time, to Sunday the 30th, in summer:
    // three days by the clock, an hour short of that in seconds.
    const components = daily('20250327', '20250403', '20250404', '20250405')
    const written = editedComponents(
      components,
      onto(components, '2025-03-30'),
      'all',
      london('20250327T090000'),
      ZONE
    )
    expect(carried(written)).toEqual({
      head: '20250330T090000',
      occurrence: '20250406T090000',
      start: '20250406T140000',
      finish: '20250406T150000',
      excluded: '20250407T090000',
      added: '20250408T180000',
    })
  })

  it('carries what follows the cut by the clock when "This and following" moves it across the change', () => {
    // Cut at Wednesday 23 October, which moves to Saturday the 26th.
    const components = daily('20241020', '20241024', '20241025', '20241026')
    const cut = london('20241023T090000')
    const draft = {
      ...occurrenceDraft(components[0], cut, 'cal1', ZONE),
      start: '2024-10-26',
      finish: '2024-10-26',
    }
    const split = splitSeries(components, draft, cut, ZONE)!
    expect(carried(split.after)).toEqual({
      head: '20241026T090000',
      occurrence: '20241027T090000',
      start: '20241027T140000',
      finish: '20241027T150000',
      excluded: '20241028T090000',
      added: '20241029T180000',
    })
    expect(split.before).toHaveLength(1)
  })

  it('moves the series start by the clock when "All events" saves an occurrence moved across the change', () => {
    // The Thursday 27 March occurrence, in winter time, moved to Sunday the
    // 30th, in summer, and saved to the series from Monday the 24th: three
    // days on, at 09:00 still.
    const components = daily('20250324', '20250403', '20250404', '20250405')
    const slot = london('20250327T090000')
    const draft = {
      ...openedDraft(components, slot, 'cal1', ZONE, true)!,
      start: '2025-03-30',
      finish: '2025-03-30',
    }
    expect(
      carried(savedComponents(components, draft, 'all', slot, ZONE))
    ).toEqual({
      head: '20250327T090000',
      occurrence: '20250406T090000',
      start: '20250406T140000',
      finish: '20250406T150000',
      excluded: '20250407T090000',
      added: '20250408T180000',
    })
  })

  describe('an override moved across the change from its place in the series', () => {
    // The Saturday 26 October occurrence, in summer time, moved to 09:00 on
    // Sunday the 27th, in winter, of a daily series from Wednesday the 23rd.
    const slot = london('20241026T090000')
    const components = [
      event([
        plain('SUMMARY', 'Standup'),
        zoned('DTSTART', '20241023T090000'),
        zoned('DTEND', '20241023T100000'),
        plain('RRULE', 'FREQ=DAILY'),
      ]),
      event([
        plain('SUMMARY', 'Moved'),
        zoned('RECURRENCE-ID', '20241026T090000'),
        zoned('DTSTART', '20241027T090000'),
        zoned('DTEND', '20241027T100000'),
      ]),
    ]
    const opened = () => ({
      ...openedDraft(components, slot, 'cal1', ZONE, true)!,
      title: 'Edited',
    })

    it('saves "All events" a day on from the series start, at the time the form shows', () => {
      const written = savedComponents(components, opened(), 'all', slot, ZONE)
      expect({
        start: propertyValue(written[0], 'DTSTART'),
        finish: propertyValue(written[0], 'DTEND'),
      }).toEqual({ start: '20241024T090000', finish: '20241024T100000' })
    })

    it('copies "All events" a day on from the series start, at the time the form shows', () => {
      const copied = formCopy(opened(), components, slot, ZONE, 'all', true)
      expect({
        start: copied.start,
        startTime: copied.startTime,
        finish: copied.finish,
        finishTime: copied.finishTime,
      }).toEqual({
        start: '2024-10-24',
        startTime: 9 * 60,
        finish: '2024-10-24',
        finishTime: 10 * 60,
      })
    })

    it('goes on a day after its place, at 09:00, when the series moves on a day', () => {
      const written = editedComponents(
        components,
        onto(components, '2024-10-24'),
        'all',
        london('20241023T090000'),
        ZONE
      )
      const { occurrence, start, finish } = carried(written)
      expect({ occurrence, start, finish }).toEqual({
        occurrence: '20241027T090000',
        start: '20241028T090000',
        finish: '20241028T100000',
      })
    })
  })

  it('places a date in the hour the change reads twice where the series itself falls', () => {
    // A daily series at 01:30 from Friday 25 October, whose exclusion of
    // Saturday's, written in UTC, moves with it to Sunday the 27th, when
    // 01:30 comes round twice: the server places that occurrence at the
    // first, in summer time.
    const components = [
      event([
        plain('SUMMARY', 'Night shift'),
        zoned('DTSTART', '20241025T013000'),
        zoned('DTEND', '20241025T023000'),
        plain('RRULE', 'FREQ=DAILY'),
        plain('EXDATE', '20241026T003000Z'),
      ]),
    ]
    const written = editedComponents(
      components,
      onto(components, '2024-10-26'),
      'all',
      london('20241025T013000'),
      ZONE
    )
    expect(propertyValue(written[0], 'EXDATE')).toBe('20241027T003000Z')
  })

  it('places a date in the hour the change skips where the series itself falls', () => {
    // A daily New York series at 02:30 from Friday 8 March 2024, whose
    // exclusion of Saturday's, written in UTC, moves with it to Sunday the
    // 10th, whose 02:30 the clocks skip: the server places that occurrence
    // after the gap, at 03:30 in summer time.
    const york = 'America/New_York'
    const components = [
      event([
        plain('SUMMARY', 'Night shift'),
        { name: 'DTSTART', params: { TZID: [york] }, value: '20240308T023000' },
        { name: 'DTEND', params: { TZID: [york] }, value: '20240308T033000' },
        plain('RRULE', 'FREQ=DAILY'),
        plain('EXDATE', '20240309T073000Z'),
      ]),
    ]
    const written = editedComponents(
      components,
      onto(components, '2024-03-09'),
      'all',
      propertyInstant(property(components[0], 'DTSTART'), ZONE)!.seconds,
      ZONE
    )
    expect(propertyValue(written[0], 'EXDATE')).toBe('20240310T073000Z')
  })

  describe('a series of whole days', () => {
    const date = (name: string, value: string): Property => ({
      name,
      params: { VALUE: ['DATE'] },
      value,
    })
    const day = (value: string) =>
      propertyInstant(date('DTSTART', value), ZONE)!.seconds

    it('opens a later occurrence with its last day, across the change', () => {
      // Saturday and Sunday every week from 26 October: the change falls in
      // the first, and the second runs 2 to 3 November.
      const series = event([
        plain('SUMMARY', 'Weekend'),
        date('DTSTART', '20241026'),
        date('DTEND', '20241028'),
        plain('RRULE', 'FREQ=WEEKLY'),
      ])
      const read = occurrenceDraft(series, day('20241102'), 'cal1', ZONE)
      expect({ start: read.start, finish: read.finish }).toEqual({
        start: '2024-11-02',
        finish: '2024-11-03',
      })
    })

    it('carries its dates by whole days in the zone it is read in', () => {
      // Every Monday from 28 October, in winter time, moved to Saturdays
      // from the 26th, in summer: two days back by the calendar.
      const components = [
        event([
          plain('SUMMARY', 'Off-site'),
          date('DTSTART', '20241028'),
          date('DTEND', '20241029'),
          plain('RRULE', 'FREQ=WEEKLY'),
          date('EXDATE', '20241104'),
        ]),
        event([
          plain('SUMMARY', 'Off-site, two days'),
          date('RECURRENCE-ID', '20241111'),
          date('DTSTART', '20241111'),
          date('DTEND', '20241113'),
        ]),
      ]
      const written = editedComponents(
        components,
        onto(components, '2024-10-26'),
        'all',
        day('20241028'),
        ZONE
      )
      expect(carried(written)).toEqual({
        head: '20241026',
        occurrence: '20241109',
        start: '20241109',
        finish: '20241111',
        excluded: '20241102',
        added: '',
      })
    })
  })
})

// London's clocks go back on Sunday 27 October 2024 and New York's on
// Sunday 3 November, so between the two the cities are four hours apart
// rather than five. A series set to another zone in the same save takes what
// it carries onto the new zone's clock: by the old zone's clock, a date in
// that week would land an hour off the occurrence it names.
describe('a series moved into another zone', () => {
  const YORK = 'America/New_York'
  const zoned = (name: string, value: string): Property => ({
    name,
    params: { TZID: [ZONE] },
    value,
  })
  const plain = (name: string, value: string): Property => ({
    name,
    params: {},
    value,
  })
  const event = (properties: Property[]): Component => ({
    name: 'VEVENT',
    properties: [plain('UID', 'uid-1@mochi'), ...properties],
    components: [],
  })
  const london = (value: string) =>
    propertyInstant(zoned('DTSTART', value), ZONE)!.seconds

  /**
   * A daily London series at 09:00 from `from`, YYYYMMDD, with Tuesday
   * 29 October's occurrence moved to 14:00, Wednesday the 30th's excluded
   * and 18:00 on Thursday the 31st added: each in the week between the two
   * cities' changes.
   */
  const daily = (from: string): Component[] => [
    event([
      plain('SUMMARY', 'Standup'),
      zoned('DTSTART', `${from}T090000`),
      zoned('DTEND', `${from}T100000`),
      plain('RRULE', 'FREQ=DAILY'),
      zoned('EXDATE', '20241030T090000'),
      zoned('RDATE', '20241031T180000'),
    ]),
    event([
      plain('SUMMARY', 'Late'),
      zoned('RECURRENCE-ID', '20241029T090000'),
      zoned('DTSTART', '20241029T140000'),
      zoned('DTEND', '20241029T150000'),
    ]),
  ]

  /** What a written series carries: its override's dates and its listed ones. */
  const carried = (written: Component[]) => {
    const head = written.find((item) => !property(item, 'RECURRENCE-ID'))!
    const late = written.find((item) => property(item, 'RECURRENCE-ID'))!
    return {
      head: propertyValue(head, 'DTSTART'),
      zone: property(head, 'DTSTART')?.params.TZID,
      occurrence: propertyValue(late, 'RECURRENCE-ID'),
      start: propertyValue(late, 'DTSTART'),
      finish: propertyValue(late, 'DTEND'),
      excluded: propertyValue(head, 'EXDATE'),
      added: propertyValue(head, 'RDATE'),
    }
  }

  /** The draft set to `day`, YYYY-MM-DD, at 09:00 to 10:00 in New York. */
  const york = (draft: EventDraft, day: string): EventDraft => ({
    ...draft,
    start: day,
    startTime: 9 * 60,
    finish: day,
    finishTime: 10 * 60,
    zone: { start: YORK, finish: YORK },
  })

  // The series at 09:00 in New York from the 23rd: the override still names
  // its occurrence's 09:00 and starts five hours on from it, at 14:00 New
  // York time, and the listed dates keep their New York times, each as
  // London's clock then reads. By London's clock all four land an hour later.
  const moved = {
    head: '20241023T090000',
    zone: [YORK],
    occurrence: '20241029T090000',
    start: '20241029T180000',
    finish: '20241029T190000',
    excluded: '20241030T130000',
    added: '20241031T220000',
  }

  it('carries its overrides and dates onto the new clock when "All events" moves it there', () => {
    const components = daily('20241023')
    const written = editedComponents(
      components,
      york(componentDraft(components[0], 'cal1', ZONE), '2024-10-23'),
      'all',
      london('20241023T090000'),
      ZONE
    )
    expect(carried(written)).toEqual(moved)
  })

  it('carries what follows the cut onto the new clock when "This and following" moves it there', () => {
    const components = daily('20241020')
    const cut = london('20241023T090000')
    const draft = york(
      occurrenceDraft(components[0], cut, 'cal1', ZONE),
      '2024-10-23'
    )
    expect(carried(splitSeries(components, draft, cut, ZONE)!.after)).toEqual(
      moved
    )
  })

  it('moves the series start by the new clock when "All events" saves an occurrence set to the new zone', () => {
    // Monday the 28th's occurrence, 09:00 in London, set to 09:00 in New
    // York: the series goes to 09:00 in New York from the 23rd, not 08:00.
    const components = daily('20241023')
    const slot = london('20241028T090000')
    const draft = york(
      openedDraft(components, slot, 'cal1', ZONE, true)!,
      '2024-10-28'
    )
    expect(
      carried(savedComponents(components, draft, 'all', slot, ZONE))
    ).toEqual(moved)
  })

  it('copies "All events" from an occurrence set to the new zone onto the series start by the new clock', () => {
    const components = daily('20241023')
    const slot = london('20241028T090000')
    const draft = york(
      openedDraft(components, slot, 'cal1', ZONE, true)!,
      '2024-10-28'
    )
    const copied = formCopy(draft, components, slot, ZONE, 'all', true)
    expect({
      start: copied.start,
      startTime: copied.startTime,
      finish: copied.finish,
      finishTime: copied.finishTime,
      zone: copied.zone,
    }).toEqual({
      start: '2024-10-23',
      startTime: 9 * 60,
      finish: '2024-10-23',
      finishTime: 10 * 60,
      zone: { start: YORK, finish: YORK },
    })
  })

  it('carries its overrides and dates onto the new clock when only the zone changes', () => {
    // 09:00 in London on the 23rd is 04:00 in New York: the series starts
    // where it did, but in the week between the changes its occurrences fall
    // an hour before London's 09:00, and what it carries goes with them.
    const components = daily('20241023')
    const draft = {
      ...york(componentDraft(components[0], 'cal1', ZONE), '2024-10-23'),
      startTime: 4 * 60,
      finishTime: 5 * 60,
    }
    expect(draftInstants(draft).start).toBe(london('20241023T090000'))
    expect(
      carried(
        editedComponents(
          components,
          draft,
          'all',
          london('20241023T090000'),
          ZONE
        )
      )
    ).toEqual({
      head: '20241023T040000',
      zone: [YORK],
      occurrence: '20241029T040000',
      start: '20241029T130000',
      finish: '20241029T140000',
      excluded: '20241030T080000',
      added: '20241031T170000',
    })
  })
})

// A series another client stored in UTC repeats in UTC: its occurrences keep
// their UTC times on either side of the user's changes of clocks.
describe('a series stored in UTC', () => {
  const plain = (name: string, value: string): Property => ({
    name,
    params: {},
    value,
  })
  const event = (properties: Property[]): Component => ({
    name: 'VEVENT',
    properties: [plain('UID', 'uid-1@mochi'), ...properties],
    components: [],
  })
  const instant = (item: Property | undefined) =>
    propertyInstant(item, ZONE)!.seconds

  // Weekly at 09:00 UTC from Tuesday 22 September 2026, 10:00 in London's
  // summer time, with 3 November, in its winter time, excluded and
  // 10 November moved to 14:00.
  const components = [
    event([
      plain('SUMMARY', 'Standup'),
      plain('DTSTART', '20260922T090000Z'),
      plain('DTEND', '20260922T100000Z'),
      plain('RRULE', 'FREQ=WEEKLY'),
      plain('EXDATE', '20261103T090000Z'),
    ]),
    event([
      plain('SUMMARY', 'Late'),
      plain('RECURRENCE-ID', '20261110T090000Z'),
      plain('DTSTART', '20261110T140000Z'),
      plain('DTEND', '20261110T150000Z'),
    ]),
  ]

  /**
   * What a written series says of when it happens: its start as written, the
   * instants of its first eight weeks less those it excludes, each a week on
   * by the clock of the zone its start is in, and its override's occurrence
   * and start.
   */
  const schedule = (written: Component[]) => {
    const head = written.find((item) => !property(item, 'RECURRENCE-ID'))!
    const late = written.find((item) => property(item, 'RECURRENCE-ID'))!
    const dtstart = property(head, 'DTSTART')!
    const zone =
      dtstart.params.TZID?.[0] ?? (dtstart.value.endsWith('Z') ? 'UTC' : ZONE)
    const first = new Date(instant(dtstart) * 1000)
    const excluded = new Set(exdates(head).map(instant))
    const weeks = Array.from({ length: 8 }, (_, week) =>
      timestampAt(
        addDays(zonedDay(first, zone), 7 * week),
        zonedMinutes(first, zone),
        zone
      )
    ).filter((seconds) => !excluded.has(seconds))
    return {
      dtstart,
      weeks,
      occurrence: instant(property(late, 'RECURRENCE-ID')),
      start: instant(property(late, 'DTSTART')),
    }
  }

  it('keeps its start in UTC and every occurrence when "All events" saves only a new title', () => {
    // The editor opened on 29 September and only the title changed.
    const slot = instant(plain('DTSTART', '20260929T090000Z'))
    const draft = {
      ...openedDraft(components, slot, 'cal1', ZONE, true)!,
      title: 'Standup, renamed',
    }
    const written = savedComponents(components, draft, 'all', slot, ZONE)
    expect({
      title: propertyValue(written[0], 'SUMMARY'),
      ...schedule(written),
    }).toEqual({ title: 'Standup, renamed', ...schedule(components) })
  })
})

// New York's clocks go from 02:00 to 03:00 on Sunday 10 March 2024, so no
// instant reads 02:30 there: the server places a series written at 02:30
// that day after the gap, at 03:30 in summer time, and repeats it at 02:30
// afterwards.
describe('a series written at a time the clocks skip', () => {
  const YORK = 'America/New_York'
  const zoned = (name: string, value: string): Property => ({
    name,
    params: { TZID: [YORK] },
    value,
  })
  const components: Component[] = [
    {
      name: 'VEVENT',
      properties: [
        { name: 'UID', params: {}, value: 'uid-1@mochi' },
        { name: 'SUMMARY', params: {}, value: 'Night shift' },
        zoned('DTSTART', '20240310T023000'),
        zoned('DTEND', '20240310T033000'),
        { name: 'RRULE', params: {}, value: 'FREQ=WEEKLY' },
      ],
      components: [],
    },
  ]
  const ends = (written: Component[]) => [
    property(written[0], 'DTSTART'),
    property(written[0], 'DTEND'),
  ]

  it.each([
    ['its first occurrence', '2024-03-10T07:30:00Z'],
    ['a later occurrence', '2024-03-17T06:30:00Z'],
  ])(
    'keeps its start as written when "All events" saves only a new title from %s',
    (_, at) => {
      const slot = Date.parse(at) / 1000
      const draft = {
        ...openedDraft(components, slot, 'cal1', ZONE, true)!,
        title: 'Night shift, renamed',
      }
      const written = savedComponents(components, draft, 'all', slot, ZONE)
      expect([propertyValue(written[0], 'SUMMARY'), ...ends(written)]).toEqual([
        'Night shift, renamed',
        zoned('DTSTART', '20240310T023000'),
        zoned('DTEND', '20240310T033000'),
      ])
    }
  )

  // Daily at 02:30 from 1 March: the 10th's occurrence is written at 02:30.
  const daily: Component = {
    name: 'VEVENT',
    properties: [
      { name: 'UID', params: {}, value: 'uid-2@mochi' },
      { name: 'SUMMARY', params: {}, value: 'Night shift' },
      zoned('DTSTART', '20240301T023000'),
      zoned('DTEND', '20240301T033000'),
      { name: 'RRULE', params: {}, value: 'FREQ=DAILY' },
    ],
    components: [],
  }

  it.each([
    ['given its reading', '20240310T023000'],
    ['read from the series', undefined],
  ])("opens the 10th's occurrence at its reading, %s", (_, reading) => {
    const slot = Date.parse('2024-03-10T07:30:00Z') / 1000
    const opened = occurrenceDraft(daily, slot, 'cal1', ZONE, reading)
    expect([opened.start, opened.startTime]).toEqual(['2024-03-10', 150])
    // "This and following" with only a new title keeps the series' time.
    const split = splitSeries(
      [daily],
      { ...opened, title: 'Night shift, renamed' },
      slot,
      ZONE,
      reading
    )!
    expect(property(split.after[0], 'DTSTART')).toEqual(
      zoned('DTSTART', '20240310T023000')
    )
  })

  it.each([
    ['given its reading', '20240310T023000'],
    ['read from the series', undefined],
  ])("names the 10th's occurrence by the series' reading, %s", (_, reading) => {
    const slot = Date.parse('2024-03-10T07:30:00Z') / 1000
    const deleted = deletedOccurrence([daily], slot, ZONE, reading)!
    expect(property(deleted[0], 'EXDATE')).toEqual(
      zoned('EXDATE', '20240310T023000')
    )
    const edited = savedComponents(
      [daily],
      openedDraft([daily], slot, 'cal1', ZONE, true, reading)!,
      'one',
      slot,
      ZONE,
      reading
    )
    expect(property(edited[1], 'RECURRENCE-ID')).toEqual(
      zoned('RECURRENCE-ID', '20240310T023000')
    )
  })

  it('names the occurrence of a series by its seconds too', () => {
    const exact: Component = {
      ...daily,
      properties: daily.properties.map((item) =>
        item.name === 'DTSTART' ? zoned('DTSTART', '20240301T023020') : item
      ),
    }
    const slot = Date.parse('2024-03-12T06:30:20Z') / 1000
    const deleted = deletedOccurrence([exact], slot, ZONE)!
    expect(property(deleted[0], 'EXDATE')).toEqual(
      zoned('EXDATE', '20240312T023020')
    )
  })

  it('opens an occurrence listed at 01:30 in a series at 01:30 as it is', () => {
    const early: Component = {
      ...daily,
      properties: daily.properties.map((item) =>
        item.name === 'DTSTART'
          ? zoned('DTSTART', '20240301T013000')
          : item.name === 'DTEND'
            ? zoned('DTEND', '20240301T023000')
            : item
      ),
    }
    const slot = Date.parse('2024-03-10T06:30:00Z') / 1000
    const opened = occurrenceDraft(early, slot, 'cal1', ZONE)
    expect([opened.start, opened.startTime]).toEqual(['2024-03-10', 90])
  })

  it('opens a date listed at 01:30 on a series at 02:30 at the date, not the series', () => {
    const listed: Component = {
      ...daily,
      properties: [...daily.properties, zoned('RDATE', '20240310T013000')],
    }
    const slot = Date.parse('2024-03-10T06:30:00Z') / 1000
    const opened = occurrenceDraft(listed, slot, 'cal1', ZONE)
    expect([opened.start, opened.startTime]).toEqual(['2024-03-10', 90])
  })

  it("opens a series' own occurrence at 01:30 beside an override of a date listed at 02:30", () => {
    // Daily at 01:30, with 02:30 on the 10th listed and overridden: 06:30Z
    // is the series' own 01:30 that day.
    const early: Component = {
      ...daily,
      properties: [
        ...daily.properties.map((item) =>
          item.name === 'DTSTART'
            ? zoned('DTSTART', '20240301T013000')
            : item.name === 'DTEND'
              ? zoned('DTEND', '20240301T023000')
              : item
        ),
        zoned('RDATE', '20240310T023000'),
      ],
    }
    const override: Component = {
      name: 'VEVENT',
      properties: [
        { name: 'UID', params: {}, value: 'uid-2@mochi' },
        { name: 'SUMMARY', params: {}, value: 'Night shift, late' },
        zoned('RECURRENCE-ID', '20240310T023000'),
        zoned('DTSTART', '20240310T050000'),
        zoned('DTEND', '20240310T060000'),
      ],
      components: [],
    }
    const slot = Date.parse('2024-03-10T06:30:00Z') / 1000
    expect(
      openedDraft([early, override], slot, 'cal1', ZONE, true)!.title
    ).toBe('Night shift')
  })

  // Another client's override of the 10th, written at the series' 02:30.
  const override: Component = {
    name: 'VEVENT',
    properties: [
      { name: 'UID', params: {}, value: 'uid-2@mochi' },
      { name: 'SUMMARY', params: {}, value: 'Night shift, renamed' },
      zoned('RECURRENCE-ID', '20240310T023000'),
      zoned('DTSTART', '20240310T023000'),
      zoned('DTEND', '20240310T033000'),
    ],
    components: [],
  }

  it('finds the override of the occurrence written at 02:30 where it is placed', () => {
    const slot = Date.parse('2024-03-10T07:30:00Z') / 1000
    expect(
      openedDraft([daily, override], slot, 'cal1', ZONE, true)!.title
    ).toBe('Night shift, renamed')
  })

  it("opens a rule's 01:30 as it is beside its 02:30 and an override of that", () => {
    // Daily at 01:30 and 02:30, the series' start its 02:30: 06:30Z is the
    // 10th's 01:30, an hour before its 02:30 is placed.
    const both: Component = {
      ...daily,
      properties: daily.properties.map((item) =>
        item.name === 'RRULE'
          ? { ...item, value: 'FREQ=DAILY;BYHOUR=1,2;BYMINUTE=30' }
          : item
      ),
    }
    const slot = Date.parse('2024-03-10T06:30:00Z') / 1000
    const opened = openedDraft([both, override], slot, 'cal1', ZONE, true)!
    expect([opened.title, opened.start, opened.startTime]).toEqual([
      'Night shift',
      '2024-03-10',
      90,
    ])
  })
})

// London's 01:00 to 02:00 comes round twice on Sunday 27 October 2024: the
// server places a series written at 01:30 that day at the first, 00:30Z in
// summer time, its second 01:30 being 01:30Z in winter time.
describe('a series written at a time the clocks repeat', () => {
  const zoned = (name: string, value: string): Property => ({
    name,
    params: { TZID: [ZONE] },
    value,
  })
  const daily: Component = {
    name: 'VEVENT',
    properties: [
      { name: 'UID', params: {}, value: 'uid-1@mochi' },
      { name: 'SUMMARY', params: {}, value: 'Night shift' },
      zoned('DTSTART', '20241020T013000'),
      zoned('DTEND', '20241020T023000'),
      { name: 'RRULE', params: {}, value: 'FREQ=DAILY' },
    ],
    components: [],
  }
  const at = (text: string) => Date.parse(text) / 1000

  it("opens the 27th's occurrence at its reading", () => {
    const opened = occurrenceDraft(
      daily,
      at('2024-10-27T00:30:00Z'),
      'cal1',
      ZONE
    )
    expect([opened.start, opened.startTime]).toEqual(['2024-10-27', 90])
  })

  // The 27th's occurrence starts at the first 01:30, 00:30Z, and ends an
  // hour on, at the second, 01:30Z, which its reading alone would name the
  // first of.
  const first = at('2024-10-27T00:30:00Z')
  const second = at('2024-10-27T01:30:00Z')
  const ends = (component: Component) =>
    component.properties.filter((item) =>
      ['DTSTART', 'DTEND', 'DURATION'].includes(item.name)
    )
  const lasting = (value: string): Property => ({
    name: 'DURATION',
    params: {},
    value,
  })
  const opened = () => ({
    ...openedDraft([daily], first, 'cal1', ZONE, true)!,
    title: 'Night shift, late',
  })

  it("holds the second 01:30 the 27th's occurrence ends at", () => {
    const draft = opened()
    expect([draft.finish, draft.finishTime]).toEqual(['2024-10-27', 90])
    expect(draftInstants(draft)).toEqual({ start: first, finish: second })
  })

  it('writes "This event" ending at the second 01:30 as the hour it lasts', () => {
    const written = savedComponents([daily], opened(), 'one', first, ZONE)
    expect(ends(written[1])).toEqual([
      zoned('DTSTART', '20241027T013000'),
      lasting('PT1H'),
    ])
  })

  it('writes "This and following" ending at the second 01:30 as the hour it lasts', () => {
    const split = savedSplit([daily], opened(), first, ZONE)!
    expect(ends(split.after[0])).toEqual([
      zoned('DTSTART', '20241027T013000'),
      lasting('PT1H'),
    ])
  })

  it('writes an end at the second time its reading comes round in another zone than the start, in UTC form', () => {
    // From 02:30 in Helsinki, 23:30Z on the 26th, to London's second 01:30,
    // 01:30Z, two hours on: as a length it would be opened in Helsinki.
    const HELSINKI = 'Europe/Helsinki'
    const copy = instanceDraft(
      {
        summary: 'Night flight',
        location: '',
        description: '',
        start: second - 7200,
        finish: second,
        allday: false,
        zone: { start: HELSINKI, finish: ZONE },
      },
      'cal1',
      -1,
      ZONE
    )
    expect(ends(draftComponent(copy))).toEqual([
      {
        name: 'DTSTART',
        params: { TZID: [HELSINKI] },
        value: '20241027T023000',
      },
      { name: 'DTEND', params: {}, value: '20241027T013000Z' },
    ])
  })

  it('writes "All events" from it at the series\' own readings', () => {
    const written = savedComponents([daily], opened(), 'all', first, ZONE)
    expect(ends(written[0])).toEqual([
      zoned('DTSTART', '20241020T013000'),
      zoned('DTEND', '20241020T023000'),
    ])
  })

  it('writes an end moved to another reading at that reading', () => {
    const written = savedComponents(
      [daily],
      { ...opened(), finishTime: 150 },
      'one',
      first,
      ZONE
    )
    expect(property(written[1], 'DTEND')).toEqual(
      zoned('DTEND', '20241027T023000')
    )
  })

  it.each([
    ['the length the event has', lasting('PT1H')],
    [
      'an instant in UTC',
      { name: 'DTEND', params: {}, value: '20241027T013000Z' },
    ],
  ])(
    "opens an end at the second 01:30 written as %s there again, in the event's zone, and keeps it",
    (_, end) => {
      const event: Component = {
        ...daily,
        properties: [zoned('DTSTART', '20241027T013000'), end],
      }
      // Read in New York, the user's zone, the event is London's.
      const read = componentDraft(event, 'cal1', 'America/New_York')
      expect([
        read.finish,
        read.finishTime,
        read.zone,
        draftInstants(read).finish,
      ]).toEqual(['2024-10-27', 90, { start: ZONE, finish: ZONE }, second])
      expect(ends(draftComponent(read, event))).toEqual([
        zoned('DTSTART', '20241027T013000'),
        lasting('PT1H'),
      ])
    }
  )

  it('starts a copy of an occurrence written in UTC at the second 01:30 there', () => {
    // A subscribed calendar's occurrence from 01:30Z to 02:30Z, written in
    // UTC and read in London: 01:30, the second time, to 02:30.
    const copy = instanceDraft(
      {
        summary: 'Night shift',
        location: '',
        description: '',
        start: second,
        finish: second + 3600,
        allday: false,
        zone: { start: 'UTC', finish: 'UTC' },
      },
      'cal1',
      -1,
      ZONE
    )
    expect(ends(draftComponent(copy))).toEqual([
      { name: 'DTSTART', params: {}, value: '20241027T013000Z' },
      zoned('DTEND', '20241027T023000'),
    ])
  })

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
      expect(ends(draftComponent(made))).toEqual([
        { name: 'DTSTART', params: {}, value: '20241027T013000Z' },
        zoned('DTEND', '20241027T023000'),
      ])
    })

    it('repeats from the first with the hour it lasts', () => {
      const series = { ...made, repeat: weekly }
      expect(draftInstants(series)).toEqual({ start: first, finish: second })
      expect(ends(draftComponent(series))).toEqual([
        zoned('DTSTART', '20241027T013000'),
        lasting('PT1H'),
      ])
    })

    it('repeats from the first with the time its end shows once that is moved', () => {
      // Ended at 03:15: an hour and three quarters, to 02:15.
      const series = { ...made, finishTime: 195, repeat: weekly }
      expect(ends(draftComponent(series))).toEqual([
        zoned('DTSTART', '20241027T013000'),
        zoned('DTEND', '20241027T021500'),
      ])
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

  describe('a date listed at the second 01:30', () => {
    // The 27th's second 01:30, 01:30Z, listed beside the rule's first.
    const both: Component = {
      ...daily,
      properties: [
        ...daily.properties,
        { name: 'RDATE', params: {}, value: '20241027T013000Z' },
      ],
    }
    const edited = () => ({
      ...openedDraft([both], second, 'cal1', ZONE, true)!,
      title: 'Night shift, late',
    })
    const excluded = (start: number) =>
      deletedOccurrence([both], start, ZONE)![0].properties.filter(
        (item) => item.name === 'EXDATE'
      )

    it('is deleted by its instant, as its reading names the first', () => {
      expect(excluded(second)).toEqual([
        { name: 'EXDATE', params: {}, value: '20241027T013000Z' },
      ])
    })

    it("leaves the rule's deleted by its reading", () => {
      expect(excluded(first)).toEqual([zoned('EXDATE', '20241027T013000')])
    })

    it('is named by its instant by "This event", and stays there', () => {
      const written = savedComponents([both], edited(), 'one', second, ZONE)
      expect(property(written[1], 'RECURRENCE-ID')).toEqual({
        name: 'RECURRENCE-ID',
        params: {},
        value: '20241027T013000Z',
      })
      expect(ends(written[1])).toEqual([
        { name: 'DTSTART', params: {}, value: '20241027T013000Z' },
        zoned('DTEND', '20241027T023000'),
      ])
      // Edited again, it is the override replaced, and not the first's.
      expect(openedDraft(written, second, 'cal1', ZONE, true)!.title).toBe(
        'Night shift, late'
      )
      expect(openedDraft(written, first, 'cal1', ZONE, true)!.title).toBe(
        'Night shift'
      )
    })

    it('keeps the series where it is when "All events" saves only its title', () => {
      const written = savedComponents([both], edited(), 'all', second, ZONE)
      expect(ends(written[0])).toEqual([
        zoned('DTSTART', '20241020T013000'),
        zoned('DTEND', '20241020T023000'),
      ])
    })

    it('keeps a series of listed dates alone where it is when "All events" saves only its title', () => {
      const listed: Component = {
        ...both,
        properties: both.properties.filter((item) => item.name !== 'RRULE'),
      }
      const written = savedComponents(
        [listed],
        {
          ...openedDraft([listed], second, 'cal1', ZONE, true)!,
          title: 'Night shift, late',
        },
        'all',
        second,
        ZONE
      )
      expect(ends(written[0])).toEqual([
        zoned('DTSTART', '20241020T013000'),
        zoned('DTEND', '20241020T023000'),
      ])
    })

    /** What a series says of when it happens. */
    const dates = (component: Component) =>
      component.properties.filter((item) =>
        ['DTSTART', 'DTEND', 'DURATION', 'RRULE', 'RDATE', 'EXDATE'].includes(
          item.name
        )
      )
    const plain = (name: string, value: string): Property => ({
      name,
      params: {},
      value,
    })

    it('begins the series "This and following" makes, which repeats on its clock', () => {
      // The series' start is its reading, the first 01:30, which the old
      // series keeps: it is left out, for the second listed beside it.
      const split = savedSplit([both], edited(), second, ZONE)!
      expect(dates(split.after[0])).toEqual([
        zoned('DTSTART', '20241027T013000'),
        lasting('PT1H'),
        plain('RRULE', 'FREQ=DAILY'),
        plain('RDATE', '20241027T013000Z'),
        zoned('EXDATE', '20241027T013000'),
      ])
      expect(dates(split.before[0])).toEqual([
        zoned('DTSTART', '20241020T013000'),
        zoned('DTEND', '20241020T023000'),
        plain('RRULE', 'FREQ=DAILY;UNTIL=20241027T012959Z'),
      ])
    })

    it('begins it there with the length the form gives it, where it was listed with its own', () => {
      const period: Component = {
        ...both,
        properties: [
          ...daily.properties,
          {
            name: 'RDATE',
            params: { VALUE: ['PERIOD'] },
            value: '20241027T013000Z/PT2H',
          },
        ],
      }
      const opened = openedDraft([period], second, 'cal1', ZONE, true)!
      const split = savedSplit([period], opened, second, ZONE)!
      expect(
        split.after[0].properties.filter((item) => item.name === 'RDATE')
      ).toEqual([plain('RDATE', '20241027T013000Z')])
    })

    it('begins it at its new reading alone once the form moves it', () => {
      const moved = shiftedStart(edited(), '2024-10-27', 180)
      const split = savedSplit([both], moved, second, ZONE)!
      expect(dates(split.after[0])).toEqual([
        zoned('DTSTART', '20241027T030000'),
        zoned('DTEND', '20241027T040000'),
        plain('RRULE', 'FREQ=DAILY'),
        plain('RDATE', '20241027T030000Z'),
      ])
    })

    it('is the one event "This and following" makes when it is made not to repeat', () => {
      const split = savedSplit(
        [both],
        { ...edited(), repeat: emptyRepeat() },
        second,
        ZONE
      )!
      expect(split.after).toHaveLength(1)
      expect(dates(split.after[0])).toEqual([
        plain('DTSTART', '20241027T013000Z'),
        zoned('DTEND', '20241027T023000'),
      ])
    })

    it('begins a series of listed dates alone there, which repeats on no clock', () => {
      const listed: Component = {
        ...both,
        properties: [
          ...both.properties.filter((item) => item.name !== 'RRULE'),
          zoned('RDATE', '20241029T013000'),
        ],
      }
      const opened = openedDraft([listed], second, 'cal1', ZONE, true)!
      const split = savedSplit([listed], opened, second, ZONE)!
      expect(dates(split.after[0])).toEqual([
        plain('DTSTART', '20241027T013000Z'),
        zoned('DTEND', '20241027T023000'),
        plain('RDATE', '20241027T013000Z'),
        zoned('RDATE', '20241029T013000'),
      ])
    })

    it('is where the save puts the occurrence, but for "All events"', () => {
      expect(savedStart(edited(), 'one')).toBe(second)
      expect(savedStart(edited(), 'following')).toBe(second)
      expect(savedStart(edited(), 'all')).toBe(first)
    })

    it('keeps its start when it is resized with those after it', () => {
      const resized = resizedDraft(edited(), 7200)
      const split = splitSeries([both], resized, second, ZONE)!
      expect(dates(split.after[0])).toEqual([
        zoned('DTSTART', '20241027T013000'),
        zoned('DTEND', '20241027T023000'),
        plain('RRULE', 'FREQ=DAILY'),
        plain('RDATE', '20241027T013000Z'),
        zoned('EXDATE', '20241027T013000'),
      ])
    })

    /** The new series "This and following" makes there of `master`. */
    const cut = (master: Component) =>
      savedSplit(
        [master],
        openedDraft([master], second, 'cal1', ZONE, true)!,
        second,
        ZONE
      )!
    const values = (component: Component, name: string) =>
      component.properties.filter((item) => item.name === name)

    it.each([
      ['daily', 'FREQ=DAILY;COUNT=10', 'FREQ=DAILY;COUNT=11'],
      [
        'weekly, on that day',
        'FREQ=WEEKLY;COUNT=10;BYDAY=SU',
        'FREQ=WEEKLY;COUNT=11;BYDAY=SU',
      ],
      [
        'weekly, on another day, which does not count it',
        'FREQ=WEEKLY;COUNT=10;BYDAY=MO',
        'FREQ=WEEKLY;COUNT=10;BYDAY=MO',
      ],
    ])(
      'begins a series that counts the start left out, so one more is let in: %s',
      (_, rule, counted) => {
        // The server takes from the COUNT the occurrences of the rule the
        // old series keeps, the first 01:30 that day among them.
        const split = cut({
          ...both,
          properties: both.properties.map((item) =>
            item.name === 'RRULE' ? { ...item, value: rule } : item
          ),
        })
        expect(values(split.after[0], 'RRULE')).toEqual([
          plain('RRULE', counted),
        ])
      }
    )

    const YORK = 'America/New_York'
    const york = (value: string): Property => ({
      name: 'RDATE',
      params: { TZID: [YORK] },
      value,
    })
    const period = (value: string): Property => ({
      name: 'RDATE',
      params: { VALUE: ['PERIOD'] },
      value,
    })

    it.each([
      [
        'in UTC',
        plain('RDATE', '20241025T090000Z,20241027T013000Z,20241030T090000Z'),
        plain('RDATE', '20241025T090000Z'),
        plain('RDATE', '20241030T090000Z'),
      ],
      [
        'in another zone',
        york('20241025T050000,20241026T213000,20241030T050000'),
        york('20241025T050000'),
        york('20241030T050000'),
      ],
      [
        'as periods',
        period(
          '20241025T090000Z/PT1H,20241027T013000Z/PT2H,20241030T090000Z/PT3H'
        ),
        period('20241025T090000Z/PT1H'),
        period('20241030T090000Z/PT3H'),
      ],
    ])(
      'leaves the other dates listed with it where they are, %s',
      (_, listed, early, late) => {
        const split = cut({
          ...daily,
          properties: [...daily.properties, listed],
        })
        expect(values(split.before[0], 'RDATE')).toEqual([early])
        expect(values(split.after[0], 'RDATE')).toEqual([
          late,
          plain('RDATE', '20241027T013000Z'),
        ])
      }
    )

    /** `components` once "All events" moves their series a day on. */
    const moved = (components: Component[]) => {
      const read = componentDraft(components[0], 'cal1', ZONE)
      const written = editedComponents(
        components,
        shiftedStart(read, addDays(read.start, 1), read.startTime),
        'all',
        draftInstants(read).start,
        ZONE
      )
      return dates(written[0])
    }

    it('is still there once its series moves to a day whose clocks read it once', () => {
      // The start left out and the date listed both land on the 28th's one
      // 01:30.
      expect(moved(cut(both).after)).toEqual([
        zoned('DTSTART', '20241028T013000'),
        zoned('DTEND', '20241028T023000'),
        plain('RRULE', 'FREQ=DAILY'),
        plain('RDATE', '20241028T013000Z'),
      ])
    })

    it('is still there once a cut moves the dates after it so', () => {
      // The 27th's own, deleted, and the second listed, from the 26th moved
      // a day on.
      const series: Component = {
        ...both,
        properties: [...both.properties, zoned('EXDATE', '20241027T013000')],
      }
      const start = at('2024-10-26T00:30:00Z')
      const opened = openedDraft([series], start, 'cal1', ZONE, true)!
      const split = savedSplit(
        [series],
        shiftedStart(opened, '2024-10-27', 90),
        start,
        ZONE
      )!
      expect([
        ...values(split.after[0], 'RDATE'),
        ...values(split.after[0], 'EXDATE'),
      ]).toEqual([plain('RDATE', '20241028T013000Z')])
    })

    it('stays deleted where it was, once its series moves', () => {
      // Deleted by its instant, beside another date excluded.
      expect(
        moved([
          {
            ...both,
            properties: [
              ...both.properties,
              plain('EXDATE', '20241027T013000Z'),
              zoned('EXDATE', '20241024T013000'),
            ],
          },
        ]).filter((item) => item.name !== 'DTEND')
      ).toEqual([
        zoned('DTSTART', '20241021T013000'),
        plain('RRULE', 'FREQ=DAILY'),
        plain('RDATE', '20241028T013000Z'),
        plain('EXDATE', '20241028T013000Z'),
        zoned('EXDATE', '20241025T013000'),
      ])
    })
  })

  it('keeps the second 01:30 a resized occurrence starts at', () => {
    const copy = instanceDraft(
      {
        summary: 'Night shift',
        location: '',
        description: '',
        start: second,
        finish: second + 3600,
        allday: false,
      },
      'cal1',
      -1,
      ZONE
    )
    expect(draftInstants(resizedDraft(copy, 7200))).toEqual({
      start: second,
      finish: second + 7200,
    })
  })

  it('keeps the second 01:30 a series begun that day ends at when "All events" saves from a later occurrence', () => {
    // Daily from 01:30 on the 27th, an hour long, written as that length.
    const begun: Component = {
      ...daily,
      properties: daily.properties.map((item) =>
        item.name === 'DTSTART'
          ? zoned('DTSTART', '20241027T013000')
          : item.name === 'DTEND'
            ? lasting('PT1H')
            : item
      ),
    }
    const later = at('2024-10-28T01:30:00Z')
    const written = savedComponents(
      [begun],
      {
        ...openedDraft([begun], later, 'cal1', ZONE, true)!,
        title: 'Night shift, late',
      },
      'all',
      later,
      ZONE
    )
    expect(ends(written[0])).toEqual([
      zoned('DTSTART', '20241027T013000'),
      lasting('PT1H'),
    ])
  })

  it.each([
    [
      'half an hour',
      ['2024-10-20', 0, '2024-10-20', 120],
      '20241027T000000',
      lasting('PT2H'),
    ],
    [
      'an hour',
      ['2024-10-19', 1410, '2024-10-20', 90],
      '20241026T233000',
      zoned('DTEND', '20241027T013000'),
    ],
  ] as const)(
    'carries an override ending at the second 01:30 back %s with the time it lasts',
    (_, [day, startTime, finish, finishTime], opens, closes) => {
      // Daily from 00:30 to 02:30, the 27th's overridden to end where it
      // does, two hours on at the second 01:30, written in UTC. The series
      // moved earlier takes it along two hours long: to the second 01:00,
      // as that length, or to the first 01:30, at its reading.
      const series: Component = {
        ...daily,
        properties: daily.properties.map((item) =>
          item.name === 'DTSTART'
            ? zoned('DTSTART', '20241020T003000')
            : item.name === 'DTEND'
              ? zoned('DTEND', '20241020T023000')
              : item
        ),
      }
      const override: Component = {
        name: 'VEVENT',
        properties: [
          { name: 'UID', params: {}, value: 'uid-1@mochi' },
          { name: 'SUMMARY', params: {}, value: 'Night shift, late' },
          zoned('RECURRENCE-ID', '20241027T003000'),
          zoned('DTSTART', '20241027T003000'),
          { name: 'DTEND', params: {}, value: '20241027T013000Z' },
        ],
        components: [],
      }
      const read = componentDraft(series, 'cal1', ZONE)
      const written = editedComponents(
        [series, override],
        { ...read, start: day, startTime, finish, finishTime },
        'all',
        at('2024-10-19T23:30:00Z'),
        ZONE
      )
      const carried = written.find((item) => property(item, 'RECURRENCE-ID'))!
      expect(ends(carried)).toEqual([zoned('DTSTART', opens), closes])
    }
  )

  it('moves an occurrence ending at the second 01:30 a day on with the time it lasts', () => {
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

  it('moves an occurrence ending at the second 01:30 into another zone with the time it lasts', () => {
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

  it('keeps an end at the second 01:30 there when its start alone is moved to another zone', () => {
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

  it('moves any other draft into another zone at its readings', () => {
    const PARIS = 'Europe/Paris'
    const read = componentDraft(daily, 'cal1', ZONE)
    const moved = zonedDraft(read, { start: PARIS, finish: PARIS })
    expect([
      moved.start,
      moved.startTime,
      moved.finish,
      moved.finishTime,
    ]).toEqual([read.start, read.startTime, read.finish, read.finishTime])
  })

  it("copies the 27th's occurrence alone ending at the second 01:30", () => {
    const copy = copyDraft([daily], first, 'cal1', ZONE, 'one')!
    expect(ends(draftComponent(copy))).toEqual([
      zoned('DTSTART', '20241027T013000'),
      lasting('PT1H'),
    ])
  })

  it('carries an override of the 26th a day on to the 27th with the hour it lasts', () => {
    // The 26th's occurrence overridden as it is, 01:30 to 02:30 in summer
    // time: carried onto the 27th it lasts its hour, from the first 01:30
    // to the second, not to 02:30, two hours on.
    const override: Component = {
      name: 'VEVENT',
      properties: [
        { name: 'UID', params: {}, value: 'uid-1@mochi' },
        { name: 'SUMMARY', params: {}, value: 'Night shift, late' },
        zoned('RECURRENCE-ID', '20241026T013000'),
        zoned('DTSTART', '20241026T013000'),
        zoned('DTEND', '20241026T023000'),
      ],
      components: [],
    }
    const read = componentDraft(daily, 'cal1', ZONE)
    const written = editedComponents(
      [daily, override],
      { ...read, start: '2024-10-21', finish: '2024-10-21' },
      'all',
      at('2024-10-20T00:30:00Z'),
      ZONE
    )
    const carried = written.find((item) => property(item, 'RECURRENCE-ID'))!
    expect(ends(carried)).toEqual([
      zoned('DTSTART', '20241027T013000'),
      lasting('PT1H'),
    ])
  })

  it('carries a listed period a day on to the 27th with the hour it lasts', () => {
    // 01:30 to 02:30 on the 26th listed as a period: a day on it lasts its
    // hour to the second 01:30, which its end in local form cannot say.
    const listed: Component = {
      ...daily,
      properties: [
        ...daily.properties,
        {
          name: 'RDATE',
          params: { TZID: [ZONE], VALUE: ['PERIOD'] },
          value: '20241026T013000/20241026T023000',
        },
      ],
    }
    const read = componentDraft(listed, 'cal1', ZONE)
    const written = editedComponents(
      [listed],
      { ...read, start: '2024-10-21', finish: '2024-10-21' },
      'all',
      at('2024-10-20T00:30:00Z'),
      ZONE
    )
    expect(propertyValue(written[0], 'RDATE')).toBe('20241027T013000/PT1H')
  })
})

// A floating series is read on the user's clock, London's here, where
// 01:00 to 02:00 comes round twice on 27 October 2024: that day's
// occurrence from 01:30 lasts its hour to the second 01:30, which a floating
// DTEND cannot say, so it is written as a DURATION.
describe('a floating series on the day the clocks go back', () => {
  const plain = (name: string, value: string): Property => ({
    name,
    params: {},
    value,
  })
  const daily: Component = {
    name: 'VEVENT',
    properties: [
      plain('UID', 'uid-1@mochi'),
      plain('SUMMARY', 'Night shift'),
      plain('DTSTART', '20241020T013000'),
      plain('DTEND', '20241020T023000'),
      plain('RRULE', 'FREQ=DAILY'),
    ],
    components: [],
  }
  const at = (text: string) => Date.parse(text) / 1000
  const first = at('2024-10-27T00:30:00Z')
  const ends = (component: Component) =>
    component.properties
      .filter((item) => ['DTSTART', 'DTEND', 'DURATION'].includes(item.name))
      .map((item) => [item.name, item.value])
  const edited = (start: number) => ({
    ...openedDraft([daily], start, 'cal1', ZONE, true)!,
    title: 'Night shift, late',
  })

  it('writes "This event" lasting to the second 01:30 as a DURATION', () => {
    const written = savedComponents([daily], edited(first), 'one', first, ZONE)
    expect(ends(written[1])).toEqual([
      ['DTSTART', '20241027T013000'],
      ['DURATION', 'PT1H'],
    ])
  })

  it('writes "This and following" lasting to the second 01:30 as a DURATION', () => {
    const split = savedSplit([daily], edited(first), first, ZONE)!
    expect(ends(split.after[0])).toEqual([
      ['DTSTART', '20241027T013000'],
      ['DURATION', 'PT1H'],
    ])
  })

  it('writes an occurrence ending at an ordinary reading with its DTEND', () => {
    const day = at('2024-10-26T00:30:00Z')
    const written = savedComponents([daily], edited(day), 'one', day, ZONE)
    expect(ends(written[1])).toEqual([
      ['DTSTART', '20241026T013000'],
      ['DTEND', '20241026T023000'],
    ])
  })

  it('reads the DURATION back as the second 01:30, and keeps it', () => {
    const override = savedComponents(
      [daily],
      edited(first),
      'one',
      first,
      ZONE
    )[1]
    const read = componentDraft(override, 'cal1', ZONE)
    expect([read.finish, read.finishTime, draftInstants(read).finish]).toEqual([
      '2024-10-27',
      90,
      at('2024-10-27T01:30:00Z'),
    ])
    expect(ends(draftComponent(read, override))).toEqual([
      ['DTSTART', '20241027T013000'],
      ['DURATION', 'PT1H'],
    ])
  })

  it('writes a date listed at the second 01:30, named by its instant, with the hour it lasts', () => {
    // A floating start can only be written at its reading, the first.
    const both: Component = {
      ...daily,
      properties: [...daily.properties, plain('RDATE', '20241027T013000Z')],
    }
    const second = at('2024-10-27T01:30:00Z')
    const written = savedComponents(
      [both],
      openedDraft([both], second, 'cal1', ZONE, true)!,
      'one',
      second,
      ZONE
    )
    expect([
      ...ends(written[1]),
      propertyValue(written[1], 'RECURRENCE-ID'),
    ]).toEqual([
      ['DTSTART', '20241027T013000'],
      ['DURATION', 'PT1H'],
      '20241027T013000Z',
    ])
  })

  describe('"This and following" from a date listed at the second 01:30', () => {
    const both: Component = {
      ...daily,
      properties: [...daily.properties, plain('RDATE', '20241027T013000Z')],
    }
    const second = at('2024-10-27T01:30:00Z')
    const split = () =>
      savedSplit(
        [both],
        openedDraft([both], second, 'cal1', ZONE, true)!,
        second,
        ZONE
      )!
    const values = (component: Component, ...names: string[]) =>
      component.properties
        .filter((item) => names.includes(item.name))
        .map((item) => [item.name, item.value])

    it('begins the new series there, the first left out', () => {
      expect([
        ...ends(split().after[0]),
        ...values(split().after[0], 'RDATE', 'EXDATE'),
      ]).toEqual([
        ['DTSTART', '20241027T013000'],
        ['DURATION', 'PT1H'],
        ['RDATE', '20241027T013000Z'],
        ['EXDATE', '20241027T013000'],
      ])
    })

    it("ends the old one after the first 01:30, its rule's own", () => {
      // A floating UNTIL at 01:29:59, the second before, would name the
      // first time that comes round. The last reading before the second
      // 01:30 is 01:59:59, as the first hour ends.
      expect(values(split().before[0], 'RRULE', 'RDATE')).toEqual([
        ['RRULE', 'FREQ=DAILY;UNTIL=20241027T015959'],
      ])
    })
  })
})

describe('a floating series on the day the clocks go forward', () => {
  const YORK = 'America/New_York'
  const daily: Component = {
    name: 'VEVENT',
    properties: [
      { name: 'UID', params: {}, value: 'uid-1@mochi' },
      { name: 'SUMMARY', params: {}, value: 'Night shift' },
      { name: 'DTSTART', params: {}, value: '20240305T023000' },
      { name: 'DTEND', params: {}, value: '20240305T033000' },
      { name: 'RRULE', params: {}, value: 'FREQ=DAILY' },
    ],
    components: [],
  }
  // 02:30 on 10 March 2024 is skipped in New York and placed at 03:30 EDT.
  const skipped = Date.parse('2024-03-10T07:30:00Z') / 1000

  it.each([
    ['given its reading', '20240310T023000'],
    ['read from the series', undefined],
  ])(
    'ends a cut at the occurrence written at the skipped reading before that reading (%s)',
    (_, given) => {
      // UNTIL 03:29:59, the second before the instant, would still let in
      // the 02:30 the server builds the occurrence at.
      const cut = truncatedSeries([daily], skipped, YORK, given)!
      expect(propertyValue(cut[0], 'RRULE')).toBe(
        'FREQ=DAILY;UNTIL=20240310T022959'
      )
    }
  )

  it('ends a cut on an ordinary day the second before', () => {
    const day = Date.parse('2024-03-09T07:30:00Z') / 1000
    const cut = truncatedSeries([daily], day, YORK)!
    expect(propertyValue(cut[0], 'RRULE')).toBe(
      'FREQ=DAILY;UNTIL=20240309T022959'
    )
  })
})

describe('a series whose rule names its weekdays, moved to another day', () => {
  const zoned = (name: string, value: string): Property => ({
    name,
    params: { TZID: [ZONE] },
    value,
  })
  const plain = (name: string, value: string): Property => ({
    name,
    params: {},
    value,
  })
  /** One from 09:00 to 10:00 in London, from `day`. */
  const series = (
    rule: string,
    day: string,
    ...dates: Property[]
  ): Component => ({
    name: 'VEVENT',
    properties: [
      plain('UID', 'uid-1@mochi'),
      plain('SUMMARY', 'Standup'),
      zoned('DTSTART', `${day}T090000`),
      zoned('DTEND', `${day}T100000`),
      plain('RRULE', rule),
      ...dates,
    ],
    components: [],
  })
  const override = (named: string, start: string, finish: string) => ({
    name: 'VEVENT',
    properties: [
      plain('UID', 'uid-1@mochi'),
      plain('SUMMARY', 'Standup, late'),
      zoned('RECURRENCE-ID', named),
      zoned('DTSTART', start),
      zoned('DTEND', finish),
    ],
    components: [],
  })
  /** `components` once "All events" moves their series to start on `day`. */
  const moved = (components: Component[], day: string, change = {}) => {
    const read = componentDraft(components[0], 'cal1', ZONE)
    return editedComponents(
      components,
      { ...shiftedStart(read, day, read.startTime), ...change },
      'all',
      draftInstants(read).start,
      ZONE
    )
  }
  const rule = (component: Component) => propertyValue(component, 'RRULE')
  /** What each override of a series names, and its start. */
  const overrides = (components: Component[]) =>
    components
      .filter((item) => property(item, 'RECURRENCE-ID'))
      .map((item) => [
        propertyValue(item, 'RECURRENCE-ID'),
        propertyValue(item, 'DTSTART'),
      ])
  const dates = (component: Component, name: string) =>
    component.properties
      .filter((item) => item.name === name)
      .map((item) => item.value)

  it.each([
    [
      'a weekly one',
      'FREQ=WEEKLY;BYDAY=MO',
      '20241021',
      '2024-10-22',
      'FREQ=WEEKLY;BYDAY=TU',
    ],
    [
      'each of several',
      'FREQ=WEEKLY;BYDAY=MO,WE,FR',
      '20241021',
      '2024-10-22',
      'FREQ=WEEKLY;BYDAY=TU,TH,SA',
    ],
    [
      'past the end of the week, whose start stays',
      'FREQ=WEEKLY;WKST=SU;BYDAY=SA,SU',
      '20241026',
      '2024-10-27',
      'FREQ=WEEKLY;WKST=SU;BYDAY=SU,MO',
    ],
    [
      'one moved back',
      'FREQ=WEEKLY;BYDAY=MO',
      '20241021',
      '2024-10-18',
      'FREQ=WEEKLY;BYDAY=FR',
    ],
    [
      'one moved by a week',
      'FREQ=WEEKLY;BYDAY=MO',
      '20241021',
      '2024-10-28',
      'FREQ=WEEKLY;BYDAY=MO',
    ],
    [
      'one with more to it',
      'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO;COUNT=5',
      '20241021',
      '2024-10-22',
      'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU;COUNT=5',
    ],
    [
      'every other week, whose weeks start with it',
      'FREQ=WEEKLY;INTERVAL=2;BYDAY=SA,SU',
      '20240907',
      '2024-09-08',
      'FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,MO;WKST=TU',
    ],
    [
      'every other week, whose weeks start on a day it names',
      'FREQ=WEEKLY;INTERVAL=2;WKST=SU;BYDAY=SA,SU',
      '20240907',
      '2024-09-08',
      'FREQ=WEEKLY;INTERVAL=2;WKST=MO;BYDAY=SU,MO',
    ],
    [
      'the first of several of its week',
      'FREQ=WEEKLY;BYDAY=MO,WE,FR;BYSETPOS=1',
      '20241021',
      '2024-10-24',
      'FREQ=WEEKLY;BYDAY=TH,SA,MO;BYSETPOS=1;WKST=TH',
    ],
    [
      'one with an end, which moves with it',
      'FREQ=WEEKLY;UNTIL=20241231T235959Z;BYDAY=MO',
      '20241021',
      '2024-10-22',
      'FREQ=WEEKLY;UNTIL=20250101T235959Z;BYDAY=TU',
    ],
    [
      'a daily one',
      'FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR',
      '20241021',
      '2024-10-22',
      'FREQ=DAILY;BYDAY=TU,WE,TH,FR,SA',
    ],
    [
      'every one of its month',
      'FREQ=MONTHLY;BYDAY=MO',
      '20241007',
      '2024-10-08',
      'FREQ=MONTHLY;BYDAY=TU',
    ],
    [
      'each of several of its month',
      'FREQ=MONTHLY;INTERVAL=2;BYDAY=MO,FR',
      '20241007',
      '2024-10-06',
      'FREQ=MONTHLY;INTERVAL=2;BYDAY=SU,TH',
    ],
    [
      'every one of its year',
      'FREQ=YEARLY;BYDAY=MO',
      '20241007',
      '2024-10-08',
      'FREQ=YEARLY;BYDAY=TU',
    ],
    [
      'every one of a month of the year',
      'FREQ=YEARLY;BYMONTH=3;BYDAY=MO',
      '20240304',
      '2024-03-05',
      'FREQ=YEARLY;BYMONTH=3;BYDAY=TU',
    ],
    [
      'a second Tuesday, to the Wednesday',
      'FREQ=MONTHLY;BYDAY=2TU',
      '20241008',
      '2024-10-09',
      'FREQ=MONTHLY;BYDAY=2WE',
    ],
    [
      'a second Tuesday, to a third Thursday',
      'FREQ=MONTHLY;BYDAY=2TU',
      '20241008',
      '2024-10-17',
      'FREQ=MONTHLY;BYDAY=3TH',
    ],
    [
      'a last Friday, to the Saturday',
      'FREQ=MONTHLY;BYDAY=-1FR',
      '20241025',
      '2024-10-26',
      'FREQ=MONTHLY;BYDAY=-1SA',
    ],
    [
      'a last Friday, to the last Thursday but one',
      'FREQ=MONTHLY;BYDAY=-1FR',
      '20241025',
      '2024-10-24',
      'FREQ=MONTHLY;BYDAY=-2TH',
    ],
    [
      'one in a month of the year',
      'FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
      '20240331',
      '2024-03-30',
      'FREQ=YEARLY;BYMONTH=3;BYDAY=-1SA',
    ],
    [
      'one in a month of the year, to another',
      'FREQ=YEARLY;BYMONTH=3;BYDAY=1MO',
      '20240304',
      '2024-04-03',
      'FREQ=YEARLY;BYMONTH=4;BYDAY=1WE',
    ],
    [
      'one counted in the year',
      'FREQ=YEARLY;BYDAY=20MO',
      '20240513',
      '2024-05-14',
      'FREQ=YEARLY;BYDAY=20TU',
    ],
    [
      'every one on some days of its month',
      'FREQ=MONTHLY;BYDAY=MO;BYMONTHDAY=1,2,3,4,5,6,7',
      '20241007',
      '2024-10-08',
      'FREQ=MONTHLY;BYDAY=TU;BYMONTHDAY=2,3,4,5,6,7,8',
    ],
    [
      'every one of its weeks on some days of its month',
      'FREQ=WEEKLY;BYDAY=MO;BYMONTHDAY=1,2,3,4,5,6,7',
      '20241007',
      '2024-10-08',
      'FREQ=WEEKLY;BYDAY=TU;BYMONTHDAY=2,3,4,5,6,7,8',
    ],
    [
      'every one of its days on some days of its month',
      'FREQ=DAILY;BYDAY=MO;BYMONTHDAY=1,2,3,4,5,6,7',
      '20241007',
      '2024-10-08',
      'FREQ=DAILY;BYDAY=TU;BYMONTHDAY=2,3,4,5,6,7,8',
    ],
    [
      'a day of its month',
      'FREQ=MONTHLY;BYMONTHDAY=15',
      '20241015',
      '2024-10-17',
      'FREQ=MONTHLY;BYMONTHDAY=17',
    ],
    [
      'a day of its month counted from its end',
      'FREQ=MONTHLY;BYMONTHDAY=-5',
      '20241027',
      '2024-10-29',
      'FREQ=MONTHLY;BYMONTHDAY=-3',
    ],
    [
      'a day of a month of its year',
      'FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=15',
      '20240315',
      '2024-03-13',
      'FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=13',
    ],
  ])('moves with its start: %s', (_, was, from, to, now) => {
    expect(rule(moved([series(was, from)], to)[0])).toBe(now)
  })

  it('leaves a rule alone that names no day, whose start gives them', () => {
    expect(
      rule(moved([series('FREQ=WEEKLY', '20241007')], '2024-10-08')[0])
    ).toBe('FREQ=WEEKLY')
  })

  it.each([
    [
      'several in a month',
      'FREQ=MONTHLY;BYDAY=1MO,3MO',
      '20241007',
      '2024-10-08',
    ],
    [
      'one its start is not on',
      'FREQ=MONTHLY;BYDAY=2TU',
      '20241007',
      '2024-10-08',
    ],
    [
      'one its start is not on that often',
      'FREQ=MONTHLY;BYDAY=3MO',
      '20241007',
      '2024-10-08',
    ],
    [
      'one at a position',
      'FREQ=MONTHLY;BYDAY=MO;BYSETPOS=1',
      '20241007',
      '2024-10-08',
    ],
    [
      'one at a position of its days',
      'FREQ=DAILY;BYHOUR=9,17;BYSETPOS=1',
      '20241007',
      '2024-10-08',
    ],
    [
      'every one of a week of its year',
      'FREQ=YEARLY;BYWEEKNO=41;BYDAY=MO',
      '20241007',
      '2024-10-08',
    ],
    [
      'every one on some days of its year',
      'FREQ=YEARLY;BYYEARDAY=281,282;BYDAY=MO',
      '20241007',
      '2024-10-08',
    ],
    [
      'a day of its year',
      'FREQ=YEARLY;BYYEARDAY=281',
      '20241007',
      '2024-10-08',
    ],
    [
      'every one and one of a month',
      'FREQ=MONTHLY;BYDAY=MO,2TU',
      '20241007',
      '2024-10-08',
    ],
    [
      'one on some days of its month',
      'FREQ=MONTHLY;BYDAY=1MO;BYMONTHDAY=1,2,3,4,5,6,7',
      '20241007',
      '2024-10-08',
    ],
    [
      'a day of its month past the 28th',
      'FREQ=MONTHLY;BYMONTHDAY=27',
      '20241027',
      '2024-10-29',
    ],
    [
      'a day of its month before the 1st',
      'FREQ=MONTHLY;BYMONTHDAY=2',
      '20241002',
      '2024-09-30',
    ],
    [
      'its last day, to the next',
      'FREQ=MONTHLY;BYMONTHDAY=-1',
      '20241031',
      '2024-11-01',
    ],
    [
      'several months of its year, to another',
      'FREQ=YEARLY;BYMONTH=3,9;BYDAY=MO',
      '20240304',
      '2024-04-03',
    ],
    [
      'another month of its year than its start, to another',
      'FREQ=YEARLY;BYMONTH=9;BYDAY=1MO',
      '20240304',
      '2024-04-03',
    ],
    [
      'the weekday of its hours',
      'FREQ=HOURLY;INTERVAL=6;BYDAY=MO',
      '20241007',
      '2024-10-08',
    ],
  ])('refuses to move one that names %s', (_, was, from, to) => {
    expect(() => moved([series(was, from)], to)).toThrow(Unmovable)
  })

  it('keeps an override of a series every other week, which moves with its weeks', () => {
    // Every other weekend from Saturday 7 September 2024, moved a day on:
    // Sunday the 22nd's override goes to Monday the 23rd, still in its week.
    const written = moved(
      [
        series('FREQ=WEEKLY;INTERVAL=2;BYDAY=SA,SU', '20240907'),
        override('20240922T090000', '20240922T110000', '20240922T120000'),
      ],
      '2024-09-08'
    )
    expect(overrides(written)).toEqual([['20240923T090000', '20240923T110000']])
  })

  it('saves the form of a later occurrence of a monthly one where the written series has it', () => {
    // The second Tuesday from 10 September 2024, January's, the 14th, moved
    // to Wednesday the 15th: the series goes to the third Wednesday, from
    // September's (#301), which January's is the 15th.
    const master = series('FREQ=MONTHLY;BYDAY=2TU', '20240910')
    const start = Date.parse('2025-01-14T09:00:00Z') / 1000
    const opened = openedDraft([master], start, 'cal1', ZONE, true)!
    const saved = savedDraft(
      [master],
      shiftedStart(opened, '2025-01-15', opened.startTime),
      start,
      ZONE
    )
    expect([
      saved.start,
      saved.startTime,
      saved.finish,
      saved.finishTime,
    ]).toEqual(['2025-01-15', 540, '2025-01-15', 600])
    expect(savedStart(saved, 'all')).toBe(
      Date.parse('2025-01-15T09:00:00Z') / 1000
    )
  })

  it('saves the form of an occurrence the clocks skip where the written series has it', () => {
    // The second Sunday at 02:30 in New York from 14 April 2024: 9 March
    // 2025's, which the clocks skip, moved to Monday the 10th, takes the
    // series to the second Monday, from April's (#301), which March's is
    // the 10th, at 02:30.
    const YORK = 'America/New_York'
    const york = (name: string, value: string): Property => ({
      name,
      params: { TZID: [YORK] },
      value,
    })
    const master: Component = {
      name: 'VEVENT',
      properties: [
        plain('UID', 'uid-1@mochi'),
        plain('SUMMARY', 'Standup'),
        york('DTSTART', '20240414T023000'),
        york('DTEND', '20240414T033000'),
        plain('RRULE', 'FREQ=MONTHLY;BYDAY=2SU'),
      ],
      components: [],
    }
    const start = Date.parse('2025-03-09T07:30:00Z') / 1000
    const given = '20250309T023000'
    const opened = openedDraft([master], start, 'cal1', YORK, true, given)!
    const saved = savedDraft(
      [master],
      shiftedStart(opened, '2025-03-10', opened.startTime),
      start,
      YORK,
      given
    )
    expect([saved.start, saved.startTime]).toEqual(['2025-03-10', 150])
  })

  it('saves the form of a later occurrence of one made not to repeat as the event it becomes', () => {
    const master = series('FREQ=WEEKLY;BYDAY=MO', '20241021')
    const start = Date.parse('2024-10-28T09:00:00Z') / 1000
    const opened = openedDraft([master], start, 'cal1', ZONE, true)!
    const saved = savedDraft(
      [master],
      { ...opened, repeat: emptyRepeat() },
      start,
      ZONE
    )
    expect([saved.start, saved.finish, saved.repeat.frequency]).toEqual([
      '2024-10-21',
      '2024-10-21',
      'never',
    ])
  })

  it('lands nowhere an occurrence its turned rule has no day for in its month', () => {
    // The fourth Thursday from 28 November 2024, moved to Friday the 29th,
    // the fifth: December has four Fridays, and January's 23rd goes to the
    // 31st.
    const master = series('FREQ=MONTHLY;BYDAY=4TH', '20241128')
    const read = componentDraft(master, 'cal1', ZONE)
    const land = landing(
      [master],
      shiftedStart(read, '2024-11-29', read.startTime),
      'all',
      draftInstants(read).start,
      ZONE
    )!
    expect(
      ['2024-12-26T09:00:00Z', '2025-01-23T09:00:00Z'].map((day) =>
        land(Date.parse(day) / 1000)
      )
    ).toEqual([null, Date.parse('2025-01-31T09:00:00Z') / 1000])
  })

  it.each([
    'FREQ=YEARLY;BYMONTH=3,9;BYDAY=1MO',
    'FREQ=YEARLY;BYMONTH=3,9;BYDAY=MO',
  ])(
    'refuses to move one in several months of the year to another (%s)',
    (was) => {
      expect(() => moved([series(was, '20240304')], '2024-04-03')).toThrow(
        Unmovable
      )
    }
  )

  it.each([
    [
      'fifth',
      'FREQ=MONTHLY;BYDAY=5TU',
      '20241029',
      '2024-10-30',
      ['20241231T090000', '20250429T090000'],
      ['20250430T090000'],
    ],
    [
      'fifth from the end',
      'FREQ=MONTHLY;BYDAY=-5TU',
      '20241001',
      '2024-10-02',
      ['20241203T090000', '20250401T090000'],
      ['20250402T090000'],
    ],
  ])(
    'leaves out what lands on a %s weekday its month does not have',
    (_, was, from, to, named, kept) => {
      // December 2024 has five Tuesdays and four Wednesdays; April 2025 five
      // of each.
      const written = moved(
        [
          series(was, from, ...named.map((day) => zoned('EXDATE', day))),
          ...named.map((day) => override(day, day, `${day.slice(0, 9)}100000`)),
        ],
        to
      )
      expect([dates(written[0], 'EXDATE'), overrides(written)]).toEqual([
        kept,
        kept.map((day) => [day, day]),
      ])
    }
  )

  it('keeps an override that named no occurrence before the move', () => {
    // Weekly on Mondays, with an override of a Wednesday from another client.
    const written = moved(
      [
        series('FREQ=WEEKLY;BYDAY=MO', '20241021'),
        override('20241030T090000', '20241030T090000', '20241030T100000'),
      ],
      '2024-10-22'
    )
    expect(overrides(written)).toEqual([['20241031T090000', '20241031T090000']])
  })

  it('keeps the exclusion and the override of a date it lists, which its rule does not give', () => {
    // Weekly on Mondays, with Wednesday 23 October at 15:00 listed and
    // excluded, and the 30th at 15:00 listed and changed.
    const written = moved(
      [
        series(
          'FREQ=WEEKLY;BYDAY=MO',
          '20241021',
          zoned('RDATE', '20241023T150000'),
          zoned('EXDATE', '20241023T150000'),
          zoned('RDATE', '20241030T150000')
        ),
        override('20241030T150000', '20241030T160000', '20241030T170000'),
      ],
      '2024-10-22'
    )
    expect([
      dates(written[0], 'RDATE'),
      dates(written[0], 'EXDATE'),
      overrides(written),
    ]).toEqual([
      ['20241024T150000', '20241031T150000'],
      ['20241024T150000'],
      [['20241031T150000', '20241031T160000']],
    ])
  })

  it.each([
    ['its first', '2024-10-21T08:00:00Z', '2024-10-22', '2024-10-22'],
    ['a later', '2024-10-28T09:00:00Z', '2024-10-29', '2024-10-22'],
  ])(
    'copies the edited form from %s occurrence moved to another day with its weekdays moved',
    (_, at, to, start) => {
      const master = series('FREQ=WEEKLY;BYDAY=MO', '20241021')
      const seconds = Date.parse(at) / 1000
      const opened = openedDraft([master], seconds, 'cal1', ZONE, true)!
      const copied = formCopy(
        shiftedStart(opened, to, opened.startTime),
        [master],
        seconds,
        ZONE,
        'all',
        true
      )
      expect([
        copied.start,
        copied.repeat.rule,
        copied.repeat.weekdays,
      ]).toEqual([start, 'FREQ=WEEKLY;BYDAY=TU', [2]])
    }
  )

  it('keeps the weekdays the form sets', () => {
    const read = componentDraft(
      series('FREQ=WEEKLY;BYDAY=MO', '20241021'),
      'cal1',
      ZONE
    )
    const repeat = { ...read.repeat, rule: '', weekdays: [1, 3] }
    const written = moved(
      [series('FREQ=WEEKLY;BYDAY=MO', '20241021')],
      '2024-10-23',
      { repeat }
    )
    expect(rule(written[0])).toBe('FREQ=WEEKLY;BYDAY=MO,WE')
  })

  it('moves the weekdays the form leaves, beside what it sets', () => {
    const read = componentDraft(
      series('FREQ=WEEKLY;BYDAY=MO', '20241021'),
      'cal1',
      ZONE
    )
    const repeat = { ...read.repeat, rule: '', interval: 2 }
    const written = moved(
      [series('FREQ=WEEKLY;BYDAY=MO', '20241021')],
      '2024-10-22',
      { repeat }
    )
    expect(rule(written[0])).toBe('FREQ=WEEKLY;INTERVAL=2;BYDAY=TU')
  })

  it('takes a weekly one, and all it carries, a day on', () => {
    const written = moved(
      [
        series(
          'FREQ=WEEKLY;BYDAY=MO',
          '20241021',
          zoned('EXDATE', '20241028T090000'),
          zoned('RDATE', '20241030T150000')
        ),
        override('20241104T090000', '20241104T090000', '20241104T100000'),
        override('20241111T090000', '20241113T140000', '20241113T150000'),
      ],
      '2024-10-22'
    )
    expect([
      rule(written[0]),
      dates(written[0], 'EXDATE'),
      dates(written[0], 'RDATE'),
      overrides(written),
    ]).toEqual([
      'FREQ=WEEKLY;BYDAY=TU',
      ['20241029T090000'],
      ['20241031T150000'],
      [
        ['20241105T090000', '20241105T090000'],
        ['20241112T090000', '20241114T140000'],
      ],
    ])
  })

  it("takes what a monthly one carries to its rule's own days", () => {
    // The second Tuesday from 8 October 2024, moved six days on to the
    // second Monday, the 14th: 12 November's, deleted, is the 11th, and 10
    // December's and 14 January's, changed, the 9th and the 13th. The one
    // moved to the 15th goes the day back its occurrence goes, to the 14th;
    // the date listed goes the six days.
    const written = moved(
      [
        series(
          'FREQ=MONTHLY;BYDAY=2TU',
          '20241008',
          zoned('EXDATE', '20241112T090000'),
          zoned('RDATE', '20241120T150000')
        ),
        override('20241210T090000', '20241210T090000', '20241210T103000'),
        override('20250114T090000', '20250115T140000', '20250115T150000'),
      ],
      '2024-10-14'
    )
    expect([
      rule(written[0]),
      dates(written[0], 'EXDATE'),
      dates(written[0], 'RDATE'),
      overrides(written),
    ]).toEqual([
      'FREQ=MONTHLY;BYDAY=2MO',
      ['20241111T090000'],
      ['20241126T150000'],
      [
        ['20241209T090000', '20241209T090000'],
        ['20250113T090000', '20250114T140000'],
      ],
    ])
    expect(propertyValue(written[1], 'DTEND')).toBe('20241209T103000')
    expect(propertyValue(written[2], 'DTEND')).toBe('20250114T150000')
  })

  it('takes an override moved off its occurrence of a monthly one along with that occurrence, from there on', () => {
    // From 12 November, moved a day on to the second Wednesday: 14 January's,
    // moved to 11:00 on the 15th, goes with its occurrence to the 8th, to
    // 11:00 on the 9th.
    const master = series('FREQ=MONTHLY;BYDAY=2TU', '20241008')
    const late = override(
      '20250114T090000',
      '20250115T110000',
      '20250115T120000'
    )
    const start = Date.parse('2024-11-12T09:00:00Z') / 1000
    const opened = openedDraft([master, late], start, 'cal1', ZONE, true)!
    const split = savedSplit(
      [master, late],
      shiftedStart(opened, '2024-11-13', 540),
      start,
      ZONE
    )!
    expect([rule(split.after[0]), ...overrides(split.after)]).toEqual([
      'FREQ=MONTHLY;BYDAY=2WE',
      ['20250108T090000', '20250109T110000'],
    ])
  })

  it("takes what follows a cut in a monthly one to its rule's own days", () => {
    // From 12 November, moved six days on to the third Monday.
    const master = series(
      'FREQ=MONTHLY;BYDAY=2TU',
      '20241008',
      zoned('EXDATE', '20241210T090000')
    )
    const late = override(
      '20250114T090000',
      '20250114T090000',
      '20250114T103000'
    )
    const start = Date.parse('2024-11-12T09:00:00Z') / 1000
    const opened = openedDraft([master, late], start, 'cal1', ZONE, true)!
    const split = savedSplit(
      [master, late],
      shiftedStart(opened, '2024-11-18', 540),
      start,
      ZONE
    )!
    expect([
      rule(split.after[0]),
      dates(split.after[0], 'EXDATE'),
      overrides(split.after),
    ]).toEqual([
      'FREQ=MONTHLY;BYDAY=3MO',
      ['20241216T090000'],
      [['20250120T090000', '20250120T090000']],
    ])
    expect(rule(split.before[0])).toBe(
      'FREQ=MONTHLY;BYDAY=2TU;UNTIL=20241112T085959Z'
    )
  })

  it('moves a counted one from there on with as many left', () => {
    const master = series('FREQ=WEEKLY;BYDAY=MO;COUNT=10', '20241021')
    const start = Date.parse('2024-10-28T09:00:00Z') / 1000
    const opened = openedDraft([master], start, 'cal1', ZONE, true)!
    const split = savedSplit(
      [master],
      shiftedStart(opened, '2024-10-29', 540),
      start,
      ZONE
    )!
    expect(rule(split.after[0])).toBe('FREQ=WEEKLY;BYDAY=TU;COUNT=10')
  })

  it('moves one saved from an override on another day', () => {
    // Monday the 28th's, on Wednesday the 30th: "All events" from it takes
    // the series two days on.
    const components = [
      series('FREQ=WEEKLY;BYDAY=MO', '20241021'),
      override('20241028T090000', '20241030T090000', '20241030T100000'),
    ]
    const start = Date.parse('2024-10-28T09:00:00Z') / 1000
    const opened = openedDraft(components, start, 'cal1', ZONE, true)!
    const written = savedComponents(components, opened, 'all', start, ZONE)
    expect([propertyValue(written[0], 'DTSTART'), rule(written[0])]).toEqual([
      '20241023T090000',
      'FREQ=WEEKLY;BYDAY=WE',
    ])
  })

  it('moves one by the days of the clock it repeats on', () => {
    // 23:30 on Mondays in London, moved on an hour and a half to 01:00 on
    // Tuesdays; and moved half an hour back, which stays on Mondays.
    const late: Component = {
      ...series('FREQ=WEEKLY;BYDAY=MO', '20241021'),
      properties: [
        zoned('DTSTART', '20241021T233000'),
        zoned('DTEND', '20241022T000000'),
        plain('RRULE', 'FREQ=WEEKLY;BYDAY=MO'),
      ],
    }
    const read = componentDraft(late, 'cal1', ZONE)
    const written = (day: string, minutes: number) =>
      rule(
        editedComponents(
          [late],
          shiftedStart(read, day, minutes),
          'all',
          draftInstants(read).start,
          ZONE
        )[0]
      )
    expect(written('2024-10-22', 60)).toBe('FREQ=WEEKLY;BYDAY=TU')
    expect(written('2024-10-21', 1380)).toBe('FREQ=WEEKLY;BYDAY=MO')
  })
})

// Daily at 09:00 in London from Monday 21 October 2024, with 15:00 on Sunday
// the 27th listed: "This and following" from that date begins a series that
// repeats at 15:00, so what the old one carries from there on moves to it.
describe('a series whose rule names its times of day, moved to another time', () => {
  const zoned = (name: string, value: string): Property => ({
    name,
    params: { TZID: [ZONE] },
    value,
  })
  const plain = (name: string, value: string): Property => ({
    name,
    params: {},
    value,
  })
  /** One for a minute from `start` in London, without `excluded`. */
  const series = (
    rule: string,
    excluded: string,
    start = '20240902T090000'
  ): Component => ({
    name: 'VEVENT',
    properties: [
      plain('UID', 'uid-1@mochi'),
      plain('SUMMARY', 'Standup'),
      zoned('DTSTART', start),
      plain('DURATION', 'PT1M'),
      plain('RRULE', rule),
      zoned('EXDATE', excluded),
    ],
    components: [],
  })
  /** The draft of `master` with its start moved to `minutes` on `day`. */
  const moving = (master: Component, day: string, minutes: number) => {
    const read = componentDraft(master, 'cal1', ZONE)
    return {
      draft: shiftedStart(read, day, minutes),
      start: draftInstants(read).start,
    }
  }
  const written = (component: Component) =>
    ['RRULE', 'EXDATE'].map((name) => propertyValue(component, name))

  it.each([
    [
      'an hour on',
      'FREQ=DAILY;BYHOUR=9,17',
      '20240905T090000',
      undefined,
      ['2024-09-02', 600],
      ['FREQ=DAILY;BYHOUR=10,18', '20240905T100000'],
    ],
    [
      'each of its minutes a quarter of an hour on',
      'FREQ=DAILY;BYHOUR=9,17;BYMINUTE=0,30',
      '20240905T093000',
      undefined,
      ['2024-09-02', 555],
      ['FREQ=DAILY;BYHOUR=9,17;BYMINUTE=15,45', '20240905T094500'],
    ],
    [
      'at the minutes of its start',
      'FREQ=DAILY;BYHOUR=9,17',
      '20240905T174500',
      '20240902T094500',
      ['2024-09-02', 615],
      ['FREQ=DAILY;BYHOUR=10,18', '20240905T181500'],
    ],
    [
      'past midnight, every day',
      'FREQ=DAILY;BYHOUR=9,17',
      '20240905T170000',
      undefined,
      ['2024-09-02', 1020],
      ['FREQ=DAILY;BYHOUR=1,17', '20240906T010000'],
    ],
    [
      'a day and an hour on',
      'FREQ=WEEKLY;BYDAY=MO;BYHOUR=9,17',
      '20240909T170000',
      undefined,
      ['2024-09-03', 600],
      ['FREQ=WEEKLY;BYDAY=TU;BYHOUR=10,18', '20240910T180000'],
    ],
  ] as const)(
    'moves the times it names with its start: %s',
    (_, rule, excluded, start, [day, minutes], now) => {
      const master = series(rule, excluded, start)
      const move = moving(master, day, minutes)
      expect(
        written(
          editedComponents([master], move.draft, 'all', move.start, ZONE)[0]
        )
      ).toEqual(now)
    }
  )

  it.each([
    [
      'past midnight on the weekdays it names',
      'FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9,17',
      undefined,
      ['2024-09-02', 1020],
    ],
    [
      'past midnight every other day',
      'FREQ=DAILY;INTERVAL=2;BYHOUR=9,17',
      undefined,
      ['2024-09-02', 1020],
    ],
    [
      // 23:00 would be 01:00 the next day, 31 March's in April, which the
      // rule leaves out.
      'past midnight in the month it names',
      'FREQ=DAILY;BYMONTH=3;BYHOUR=9,23',
      '20250303T090000',
      ['2025-03-03', 660],
    ],
    [
      // Its own times would stay on their days while its weekdays turned.
      'past midnight from a start at a time it does not name',
      'FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9,12',
      '20240902T150000',
      ['2024-09-03', 60],
    ],
    [
      'to minutes it cannot name at each hour',
      'FREQ=DAILY;BYHOUR=9,17;BYMINUTE=0,30',
      undefined,
      ['2024-09-02', 570],
    ],
  ] as const)(
    'refuses to move one whose times it names cannot move: %s',
    (_, rule, start, [day, minutes]) => {
      const master = series(rule, '20240905T090000', start)
      const move = moving(master, day, minutes)
      expect(() =>
        editedComponents([master], move.draft, 'all', move.start, ZONE)
      ).toThrow(Unmovable)
      // Nor does a preview draw it moved.
      expect(() =>
        landing([master], move.draft, 'all', move.start, ZONE)
      ).toThrow(Unmovable)
    }
  )

  it('refuses to move what follows a date listed at another time, where its times cannot move', () => {
    // On weekdays at 09:00 and 12:00, with 15:00 on Tuesday 3 September
    // listed, moved from there to 01:00 the next day.
    const master = series(
      'FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9,12',
      '20240905T090000'
    )
    master.properties.push(zoned('RDATE', '20240903T150000'))
    const cut = Date.parse('2024-09-03T14:00:00Z') / 1000
    const opened = openedDraft([master], cut, 'cal1', ZONE, true)!
    expect(() =>
      savedSplit([master], shiftedStart(opened, '2024-09-04', 60), cut, ZONE)
    ).toThrow(Unmovable)
  })

  it('refuses to save the form of a later occurrence of one whose times cannot move', () => {
    // Wednesday 4 September's 09:00 moved to 17:00 for every occurrence.
    const master = series(
      'FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9,17',
      '20240905T090000'
    )
    const start = Date.parse('2024-09-04T08:00:00Z') / 1000
    const opened = openedDraft([master], start, 'cal1', ZONE, true)!
    const draft = shiftedStart(opened, '2024-09-04', 1020)
    expect(() => savedDraft([master], draft, start, ZONE)).toThrow(Unmovable)
    expect(() => savedComponents([master], draft, 'all', start, ZONE)).toThrow(
      Unmovable
    )
    expect(() => formCopy(draft, [master], start, ZONE, 'all', true)).toThrow(
      Unmovable
    )
  })

  it('leaves the times it names as written where they do not move', () => {
    const rule = 'FREQ=DAILY;BYHOUR=17,9'
    const master = series(rule, '20240905T090000')
    const move = moving(master, '2024-09-03', 540)
    expect(
      written(
        editedComponents([master], move.draft, 'all', move.start, ZONE)[0]
      )
    ).toEqual([rule, '20240906T090000'])
  })

  it('moves them from the occurrence a cut is at', () => {
    // At 09:00 and 17:00 each day, 17:00 on 3 September moved to 18:00 from
    // there on.
    const master = series('FREQ=DAILY;BYHOUR=9,17', '20240905T090000')
    const cut = Date.parse('2024-09-03T16:00:00Z') / 1000
    const opened = openedDraft([master], cut, 'cal1', ZONE, true)!
    const split = savedSplit(
      [master],
      shiftedStart(opened, '2024-09-03', 1080),
      cut,
      ZONE
    )!
    expect([
      propertyValue(split.after[0], 'DTSTART'),
      ...written(split.after[0]),
    ]).toEqual([
      '20240903T180000',
      'FREQ=DAILY;BYHOUR=10,18',
      '20240905T100000',
    ])
  })

  it('names the minute its times keep, cut at a date listed at another minute', () => {
    // At 09:00 and 15:00 each day, with 12:30 on 3 September listed, moved
    // an hour on from there: the series goes on at 10:00 and 16:00, which
    // its new start, at 13:30, would give at half past.
    const master = series('FREQ=DAILY;BYHOUR=9,15', '20240905T090000')
    master.properties.push(zoned('RDATE', '20240903T123000'))
    const cut = Date.parse('2024-09-03T11:30:00Z') / 1000
    const opened = openedDraft([master], cut, 'cal1', ZONE, true)!
    const split = savedSplit(
      [master],
      shiftedStart(opened, '2024-09-03', 810),
      cut,
      ZONE
    )!
    expect(written(split.after[0])).toEqual([
      'FREQ=DAILY;BYHOUR=10,16;BYMINUTE=0',
      '20240905T100000',
    ])
  })

  it("takes what a monthly one carries to its rule's own day, at its own time moved", () => {
    // The second Tuesday at 09:00 and 17:00 from 8 October 2024, moved to
    // the Wednesday at 10:00: 12 November's 17:00 goes to 18:00 on the
    // second Wednesday, the 13th.
    const master = series(
      'FREQ=MONTHLY;BYDAY=2TU;BYHOUR=9,17',
      '20241112T170000',
      '20241008T090000'
    )
    const move = moving(master, '2024-10-09', 600)
    expect(
      written(
        editedComponents([master], move.draft, 'all', move.start, ZONE)[0]
      )
    ).toEqual(['FREQ=MONTHLY;BYDAY=2WE;BYHOUR=10,18', '20241113T180000'])
  })
})

describe('a cut at a date listed at another time of day', () => {
  const zoned = (name: string, value: string): Property => ({
    name,
    params: { TZID: [ZONE] },
    value,
  })
  const plain = (name: string, value: string): Property => ({
    name,
    params: {},
    value,
  })
  const event = (...properties: Property[]): Component => ({
    name: 'VEVENT',
    properties: [plain('UID', 'uid-1@mochi'), ...properties],
    components: [],
  })
  const master = event(
    plain('SUMMARY', 'Standup'),
    zoned('DTSTART', '20241021T090000'),
    zoned('DTEND', '20241021T100000'),
    plain('RRULE', 'FREQ=DAILY'),
    zoned('RDATE', '20241027T150000'),
    zoned('EXDATE', '20241030T090000'),
    zoned('EXDATE', '20241103T090000')
  )
  /** The override of the occurrence `named`, at `start` until `finish`. */
  const override = (named: string, start: string, finish: string) =>
    event(
      plain('SUMMARY', 'Standup, late'),
      zoned('RECURRENCE-ID', named),
      zoned('DTSTART', start),
      zoned('DTEND', finish)
    )
  const components = [
    master,
    override('20241101T090000', '20241101T090000', '20241101T100000'),
    override('20241102T090000', '20241102T110000', '20241102T120000'),
    override('20241110T090000', '20241110T090000', '20241110T100000'),
  ]
  const at = Date.parse('2024-10-27T15:00:00Z') / 1000
  /** What the new series names from the cut, with `change` made. */
  const cut = (change: (draft: EventDraft) => EventDraft) => {
    const opened = openedDraft(components, at, 'cal1', ZONE, true)!
    const split = savedSplit(components, change(opened), at, ZONE)!
    const values = (component: Component, ...names: string[]) =>
      names.flatMap((name) =>
        component.properties
          .filter((item) => item.name === name)
          .map((item) => `${item.name} ${item.value}`)
      )
    return [
      ...values(split.after[0], 'DTSTART', 'RRULE', 'RDATE', 'EXDATE'),
      ...split.after
        .slice(1)
        .map((item) =>
          values(item, 'RECURRENCE-ID', 'DTSTART', 'DTEND').join(', ')
        ),
    ]
  }

  it('moves what it carries to the time it repeats at', () => {
    expect(cut((draft) => ({ ...draft, title: 'Standup, renamed' }))).toEqual([
      'DTSTART 20241027T150000',
      'RRULE FREQ=DAILY',
      'RDATE 20241027T150000',
      'EXDATE 20241030T150000',
      'EXDATE 20241103T150000',
      'RECURRENCE-ID 20241101T150000, DTSTART 20241101T150000, DTEND 20241101T160000',
      'RECURRENCE-ID 20241102T150000, DTSTART 20241102T170000, DTEND 20241102T180000',
      'RECURRENCE-ID 20241110T150000, DTSTART 20241110T150000, DTEND 20241110T160000',
    ])
  })

  it('moves it on with the time the date is moved to', () => {
    expect(cut((draft) => shiftedStart(draft, '2024-10-27', 960))).toEqual([
      'DTSTART 20241027T160000',
      'RRULE FREQ=DAILY',
      'RDATE 20241027T160000',
      'EXDATE 20241030T160000',
      'EXDATE 20241103T160000',
      'RECURRENCE-ID 20241101T160000, DTSTART 20241101T160000, DTEND 20241101T170000',
      'RECURRENCE-ID 20241102T160000, DTSTART 20241102T180000, DTEND 20241102T190000',
      'RECURRENCE-ID 20241110T160000, DTSTART 20241110T160000, DTEND 20241110T170000',
    ])
  })

  it('leaves out what then names no occurrence of the series made', () => {
    // Weekly on Sundays from there: Wednesday the 30th's exclusion and the
    // overrides of Friday and Saturday name none; Sunday's still do.
    expect(
      cut((draft) => ({
        ...draft,
        repeat: { ...emptyRepeat(), frequency: 'weekly' },
      }))
    ).toEqual([
      'DTSTART 20241027T150000',
      'RRULE FREQ=WEEKLY',
      'RDATE 20241027T150000',
      'EXDATE 20241103T150000',
      'RECURRENCE-ID 20241110T150000, DTSTART 20241110T150000, DTEND 20241110T160000',
    ])
  })

  it('leaves what it carries where it was cut at an occurrence its rule gives at another hour', () => {
    // At 09:00 and 17:00 each day, cut at 17:00 on 3 September 2024: the
    // exclusion of 09:00 on the 5th stays at 09:00.
    const twice: Component[] = [
      event(
        plain('SUMMARY', 'Standup'),
        zoned('DTSTART', '20240901T090000'),
        zoned('DTEND', '20240901T100000'),
        plain('RRULE', 'FREQ=DAILY;BYHOUR=9,17'),
        zoned('EXDATE', '20240905T090000')
      ),
    ]
    const cut = Date.parse('2024-09-03T16:00:00Z') / 1000
    const opened = openedDraft(twice, cut, 'cal1', ZONE, true)!
    const split = savedSplit(
      twice,
      { ...opened, title: 'Standup, renamed' },
      cut,
      ZONE
    )!
    expect([
      propertyValue(split.after[0], 'DTSTART'),
      propertyValue(split.after[0], 'EXDATE'),
    ]).toEqual(['20240903T170000', '20240905T090000'])
  })

  it('moves what it carries from its own time where the date is listed at one the clocks skip', () => {
    // Daily at 09:00 in New York, with 02:30 on 10 March 2024 listed, which
    // the clocks skip and the listing gives as its reading: the series goes
    // on at 02:30 from there, and the 12th's exclusion and the 13th's
    // override with it.
    const YORK = 'America/New_York'
    const york = (name: string, value: string): Property => ({
      name,
      params: { TZID: [YORK] },
      value,
    })
    const skipped = [
      event(
        plain('SUMMARY', 'Standup'),
        york('DTSTART', '20240301T090000'),
        york('DTEND', '20240301T100000'),
        plain('RRULE', 'FREQ=DAILY'),
        york('RDATE', '20240310T023000'),
        york('EXDATE', '20240312T090000')
      ),
      event(
        plain('SUMMARY', 'Standup, late'),
        york('RECURRENCE-ID', '20240313T090000'),
        york('DTSTART', '20240313T110000'),
        york('DTEND', '20240313T120000')
      ),
    ]
    const cut = Date.parse('2024-03-10T07:30:00Z') / 1000
    const reading = '20240310T023000'
    const opened = openedDraft(skipped, cut, 'cal1', YORK, true, reading)!
    const split = savedSplit(
      skipped,
      { ...opened, title: 'Standup, renamed' },
      cut,
      YORK,
      reading
    )!
    expect([
      ...['DTSTART', 'RDATE', 'EXDATE'].map((name) =>
        propertyValue(split.after[0], name)
      ),
      propertyValue(split.after[1], 'RECURRENCE-ID'),
      propertyValue(split.after[1], 'DTSTART'),
    ]).toEqual([
      '20240310T023000',
      '20240310T023000',
      '20240312T023000',
      '20240313T023000',
      '20240313T043000',
    ])
  })

  it('leaves what a cut at an occurrence of its own carries as it was', () => {
    const own = Date.parse('2024-10-28T09:00:00Z') / 1000
    const opened = openedDraft(components, own, 'cal1', ZONE, true)!
    const split = savedSplit(
      components,
      { ...opened, title: 'Standup, renamed' },
      own,
      ZONE
    )!
    expect([
      ...split.after[0].properties
        .filter((item) => ['RDATE', 'EXDATE'].includes(item.name))
        .map((item) => item.value),
      ...split.after
        .slice(1)
        .map((item) => propertyValue(item, 'RECURRENCE-ID')),
    ]).toEqual([
      '20241030T090000',
      '20241103T090000',
      '20241101T090000',
      '20241102T090000',
      '20241110T090000',
    ])
  })
})

// "This and following" keeps the number of occurrences: those of a COUNT the
// old series keeps are the server's to take away (series_count), which are
// the starts its rule gives before the cut, and the rest the new series' to
// give, whatever its start reads.
describe('a cut in a series with a COUNT', () => {
  const zoned = (name: string, value: string): Property => ({
    name,
    params: { TZID: [ZONE] },
    value,
  })
  const plain = (name: string, value: string): Property => ({
    name,
    params: {},
    value,
  })
  const date = (name: string, value: string): Property => ({
    name,
    params: { VALUE: ['DATE'] },
    value,
  })
  const series = (rule: string, ...properties: Property[]): Component => ({
    name: 'VEVENT',
    properties: [
      plain('UID', 'uid-1@mochi'),
      plain('SUMMARY', 'Standup'),
      ...properties,
      plain('RRULE', rule),
    ],
    components: [],
  })
  /** One from 09:00 to 10:00 in London, from Monday 21 October 2024. */
  const nine = (rule: string, ...dates: Property[]) =>
    series(
      rule,
      zoned('DTSTART', '20241021T090000'),
      zoned('DTEND', '20241021T100000'),
      ...dates
    )
  /** One from 01:30 to 02:30 in London, from Sunday 20 October 2024. */
  const early = (rule: string) =>
    series(
      rule,
      zoned('DTSTART', '20241020T013000'),
      zoned('DTEND', '20241020T023000'),
      plain('RDATE', '20241027T013000Z')
    )

  const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
  const rules = (component: Component) =>
    propertyValue(component, 'RRULE')
      .split(';')
      .map((part) => part.split('='))
  /**
   * The starts the server lists of a component, as core's recurrence does: a
   * daily or weekly rule gives its own, up to its COUNT, and the start only
   * where the rule gives it, or where there is no rule; the dates listed are
   * added, and those excluded taken away.
   */
  const list = (component: Component, bare = false) => {
    const dtstart = property(component, 'DTSTART')!
    const zone = dtstart.params.TZID?.[0] ?? ZONE
    const [, day, hour = '0', minute = '0'] =
      /^(\d{8})(?:T(\d{2})(\d{2}))?/.exec(dtstart.value)!
    const first = day.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3')
    const minutes = Number(hour) * 60 + Number(minute)
    const starts = new Set<number>()
    const rule = new Map(rules(component) as [string, string][])
    const count = Number(rule.get('COUNT') ?? 40)
    const interval = Number(rule.get('INTERVAL') ?? 1)
    const weekdays = rule.get('BYDAY')?.split(',')
    const hours = rule.get('BYHOUR')?.split(',').map(Number)
    if (!rule.has('FREQ')) starts.add(propertyInstant(dtstart, ZONE)!.seconds)
    for (let offset = 0; rule.has('FREQ') && offset < 400; offset++) {
      const at = addDays(first, offset)
      const weekday = DAYS[new Date(`${at}T00:00:00Z`).getUTCDay()]
      const given =
        rule.get('FREQ') === 'DAILY'
          ? offset % interval === 0
          : weekdays
            ? weekdays.includes(weekday)
            : offset % (7 * interval) === 0
      for (const clock of hours?.map((hour) => hour * 60) ?? [minutes]) {
        if (!given || starts.size >= count || (!offset && clock < minutes))
          continue
        starts.add(timestampAt(at, clock, zone))
      }
    }
    for (const name of bare ? [] : ['RDATE', 'EXDATE']) {
      for (const item of component.properties) {
        if (item.name !== name) continue
        for (const value of item.value.split(',')) {
          const single = { ...item, value: value.split('/')[0] }
          const seconds = propertyInstant(single, ZONE)!.seconds
          if (name === 'RDATE') starts.add(seconds)
          else starts.delete(seconds)
        }
      }
    }
    return [...starts].sort((a, b) => a - b)
  }
  /** The new series as the server stores it: its COUNT less those kept. */
  const shortened = (component: Component, master: Component, at: number) => {
    const kept = list(master, true).filter((start) => start < at).length
    return {
      ...component,
      properties: component.properties.map((item) =>
        item.name === 'RRULE'
          ? {
              ...item,
              value: item.value.replace(
                /COUNT=(\d+)/,
                (_, count) => `COUNT=${Math.max(1, Number(count) - kept)}`
              ),
            }
          : item
      ),
    }
  }
  const cut = (master: Component, at: number) =>
    savedSplit(
      [master],
      openedDraft([master], at, 'cal1', ZONE, true)!,
      at,
      ZONE
    )!

  const other = (value: string) => zoned('RDATE', value)
  const sunday = (time: string) => `20241027T${time}00`
  it.each([
    [
      'at a later time of day',
      nine('FREQ=DAILY;COUNT=10', other(sunday('1500'))),
      '2024-10-27T15:00:00Z',
      'FREQ=DAILY;COUNT=11',
    ],
    [
      'at an earlier time of day',
      nine('FREQ=DAILY;COUNT=10', other(sunday('0600'))),
      '2024-10-27T06:00:00Z',
      'FREQ=DAILY;COUNT=11',
    ],
    [
      'on a day between',
      nine('FREQ=DAILY;INTERVAL=2;COUNT=5', other('20241024T090000')),
      '2024-10-24T08:00:00Z',
      'FREQ=DAILY;INTERVAL=2;COUNT=6',
    ],
    [
      'on another weekday, which the rule takes from its start',
      nine('FREQ=WEEKLY;COUNT=10', other('20241030T090000')),
      '2024-10-30T09:00:00Z',
      'FREQ=WEEKLY;COUNT=11',
    ],
    [
      'on a weekday its rule leaves out',
      nine('FREQ=WEEKLY;COUNT=10;BYDAY=MO', other(sunday('0900'))),
      '2024-10-27T09:00:00Z',
      'FREQ=WEEKLY;COUNT=10;BYDAY=MO',
    ],
    [
      'on a weekday its rule leaves out, at another time of day',
      nine('FREQ=WEEKLY;COUNT=10;BYDAY=MO', other(sunday('1500'))),
      '2024-10-27T15:00:00Z',
      'FREQ=WEEKLY;COUNT=10;BYDAY=MO',
    ],
    [
      'on a weekday its rule leaves out, after its last',
      nine('FREQ=WEEKLY;COUNT=1;BYDAY=MO', other(sunday('0900'))),
      '2024-10-27T09:00:00Z',
      '',
    ],
    [
      'after its last',
      nine('FREQ=DAILY;COUNT=3', other(sunday('1500'))),
      '2024-10-27T15:00:00Z',
      'FREQ=DAILY;COUNT=4',
    ],
    [
      'at an hour its rule leaves out',
      nine('FREQ=DAILY;COUNT=20;BYHOUR=9,15', other(sunday('1200'))),
      '2024-10-27T12:00:00Z',
      'FREQ=DAILY;COUNT=20;BYHOUR=9,15',
    ],
    [
      'at an hour its rule leaves out, after its last',
      nine('FREQ=DAILY;COUNT=4;BYHOUR=9,15', other(sunday('1200'))),
      '2024-10-27T12:00:00Z',
      '',
    ],
    [
      'its rule gives too',
      nine('FREQ=DAILY;COUNT=10', other(sunday('0900'))),
      '2024-10-27T09:00:00Z',
      'FREQ=DAILY;COUNT=10',
    ],
    [
      'its rule gives too, at a second hour of its own',
      nine('FREQ=DAILY;COUNT=20;BYHOUR=9,15', other(sunday('1500'))),
      '2024-10-27T15:00:00Z',
      'FREQ=DAILY;COUNT=20;BYHOUR=9,15',
    ],
    [
      'at the second time its start comes round',
      early('FREQ=DAILY;COUNT=10'),
      '2024-10-27T01:30:00Z',
      'FREQ=DAILY;COUNT=11',
    ],
    [
      'at the second time its start comes round, on its own weekday',
      early('FREQ=WEEKLY;COUNT=10;BYDAY=SU'),
      '2024-10-27T01:30:00Z',
      'FREQ=WEEKLY;COUNT=11;BYDAY=SU',
    ],
    [
      'at the second time its start comes round, on a weekday its rule leaves out',
      early('FREQ=WEEKLY;COUNT=10;BYDAY=MO'),
      '2024-10-27T01:30:00Z',
      'FREQ=WEEKLY;COUNT=10;BYDAY=MO',
    ],
    [
      'of whole days, on a day between',
      series(
        'FREQ=DAILY;INTERVAL=2;COUNT=5',
        date('DTSTART', '20241021'),
        date('DTEND', '20241022'),
        date('RDATE', '20241028')
      ),
      '2024-10-28T00:00:00Z',
      'FREQ=DAILY;INTERVAL=2;COUNT=6',
    ],
  ])('keeps as many from a date listed %s', (_, master, when, rule) => {
    const at = Date.parse(when) / 1000
    const split = cut(master, at)
    expect(propertyValue(split.after[0], 'RRULE')).toBe(rule)
    const after = list(shortened(split.after[0], master, at))
    expect(after[0]).toBe(at)
    expect(after).toHaveLength(
      list(master).filter((start) => start >= at).length
    )
  })

  it('keeps as many from an occurrence its rule gives, another being listed', () => {
    const master = nine('FREQ=DAILY;COUNT=10', other(sunday('1500')))
    const at = Date.parse('2024-10-25T08:00:00Z') / 1000
    const split = cut(master, at)
    expect(propertyValue(split.after[0], 'RRULE')).toBe('FREQ=DAILY;COUNT=10')
    expect(list(shortened(split.after[0], master, at))).toEqual(
      list(master).filter((start) => start >= at)
    )
  })

  it('keeps a rule with none left that the form lets more in by', () => {
    // One on Monday 21 October, and Sunday 1 December listed: three now, two
    // of them still to come, though the rule without a COUNT would have
    // given six.
    const master = nine(
      'FREQ=WEEKLY;COUNT=1;BYDAY=MO',
      other('20241201T090000')
    )
    const at = Date.parse('2024-12-01T09:00:00Z') / 1000
    const opened = openedDraft([master], at, 'cal1', ZONE, true)!
    const rule = 'FREQ=WEEKLY;COUNT=3;BYDAY=MO'
    const split = savedSplit(
      [master],
      { ...opened, repeat: { ...opened.repeat, rule } },
      at,
      ZONE
    )!
    expect(propertyValue(split.after[0], 'RRULE')).toBe(rule)
    expect(list(shortened(split.after[0], master, at))).toHaveLength(3)
  })

  // The first or the last Monday of the month, from 30 September 2024.
  const positioned = (position: number, ...dates: Property[]) =>
    series(
      `FREQ=MONTHLY;COUNT=5;BYDAY=MO;BYSETPOS=${position}`,
      zoned('DTSTART', '20240930T090000'),
      zoned('DTEND', '20240930T100000'),
      ...dates
    )
  it.each([
    [
      'a date listed on a weekday it leaves out',
      positioned(1, other(sunday('1500'))),
      '2024-10-27T15:00:00Z',
    ],
    ['an occurrence of its own', positioned(-1), '2024-10-28T09:00:00Z'],
  ])(
    'counts as many for a rule naming positions from %s',
    (_, master, when) => {
      expect(
        propertyValue(cut(master, Date.parse(when) / 1000).after[0], 'RRULE')
      ).toBe(propertyValue(master, 'RRULE'))
    }
  )

  it('counts as many from a whole day its rule gives too, whose midnight the clocks skip', () => {
    // Havana's clocks go from midnight to 01:00 on 9 March 2025, where that
    // day's occurrence starts.
    const HAVANA = 'America/Havana'
    const master = series(
      'FREQ=DAILY;COUNT=20',
      date('DTSTART', '20250301'),
      date('DTEND', '20250302'),
      date('RDATE', '20250309')
    )
    const at = Date.parse('2025-03-09T05:00:00Z') / 1000
    const opened = openedDraft([master], at, 'cal1', HAVANA, true)!
    const split = savedSplit([master], opened, at, HAVANA)!
    expect(propertyValue(split.after[0], 'RRULE')).toBe('FREQ=DAILY;COUNT=20')
  })

  it.each(['FREQ=DAILY', 'FREQ=WEEKLY;BYDAY=MO'])(
    'leaves a rule without one as it is (%s)',
    (rule) => {
      for (const [master, when] of [
        [nine(rule, other(sunday('1500'))), '2024-10-27T15:00:00Z'],
        [early(rule), '2024-10-27T01:30:00Z'],
      ] as const) {
        const at = Date.parse(when) / 1000
        expect(propertyValue(cut(master, at).after[0], 'RRULE')).toBe(rule)
      }
    }
  )

  it.each([
    // From 09:00 to 15:00, six hours on, as the start moves.
    [
      'a date at a later time of day',
      nine('FREQ=DAILY;UNTIL=20241130T235959Z', other(sunday('1500'))),
      '2024-10-27T15:00:00Z',
      'FREQ=DAILY;UNTIL=20241201T055959Z',
    ],
    // The second 01:30 reads as the series' own, so nothing moves.
    [
      'the second time its own time of day comes round',
      early('FREQ=DAILY;UNTIL=20241130T235959Z'),
      '2024-10-27T01:30:00Z',
      'FREQ=DAILY;UNTIL=20241130T235959Z',
    ],
  ])(
    'moves the end of a rule without one as its start moves, from %s',
    (_, master, when, rule) => {
      const at = Date.parse(when) / 1000
      expect(propertyValue(cut(master, at).after[0], 'RRULE')).toBe(rule)
    }
  )
})

describe('a series made not to repeat', () => {
  const series: Component = {
    name: 'VEVENT',
    properties: [
      { name: 'UID', params: {}, value: 'uid-1@mochi' },
      { name: 'SUMMARY', params: {}, value: 'Standup' },
      { name: 'DTSTART', params: {}, value: '20241204T090000Z' },
      { name: 'DTEND', params: {}, value: '20241204T100000Z' },
      { name: 'RRULE', params: {}, value: 'FREQ=WEEKLY' },
      { name: 'RDATE', params: {}, value: '20241225T090000Z' },
      { name: 'EXDATE', params: {}, value: '20241211T090000Z' },
    ],
    components: [],
  }
  const first = Date.parse('2024-12-04T09:00:00Z') / 1000
  const dates = (component: Component) =>
    component.properties
      .filter((item) => item.name === 'RDATE' || item.name === 'EXDATE')
      .map((item) => [item.name, item.value])

  it.each([
    ['where it stands', 9],
    ['moved an hour on', 10],
  ])("leaves its rule's dates behind, %s", (_, hour) => {
    const read = componentDraft(series, 'cal1', 'UTC')
    const written = editedComponents(
      [series],
      {
        ...read,
        startTime: hour * 60,
        finishTime: (hour + 1) * 60,
        repeat: emptyRepeat(),
      },
      'all',
      first,
      'UTC'
    )
    expect(written).toHaveLength(1)
    expect(propertyValue(written[0], 'RRULE')).toBe('')
    expect(dates(written[0])).toEqual([])
  })

  // The 18th's occurrence, moved to 14:00.
  const override: Component = {
    name: 'VEVENT',
    properties: [
      { name: 'UID', params: {}, value: 'uid-1@mochi' },
      { name: 'SUMMARY', params: {}, value: 'Standup, late' },
      { name: 'RECURRENCE-ID', params: {}, value: '20241218T090000Z' },
      { name: 'DTSTART', params: {}, value: '20241218T140000Z' },
      { name: 'DTEND', params: {}, value: '20241218T150000Z' },
    ],
    components: [],
  }
  const zone: Component = { name: 'VTIMEZONE', properties: [], components: [] }

  it.each([
    ['where it stands', 9],
    ['moved an hour on', 10],
  ])('leaves its overrides behind, %s', (_, hour) => {
    const read = componentDraft(series, 'cal1', 'UTC')
    const written = editedComponents(
      [zone, series, override],
      {
        ...read,
        startTime: hour * 60,
        finishTime: (hour + 1) * 60,
        repeat: emptyRepeat(),
      },
      'all',
      first,
      'UTC'
    )
    expect(written.map((item) => item.name)).toEqual(['VEVENT', 'VTIMEZONE'])
    expect(propertyValue(written[0], 'SUMMARY')).toBe('Standup')
  })

  it('keeps the overrides of a series that still repeats', () => {
    const read = componentDraft(series, 'cal1', 'UTC')
    const written = editedComponents(
      [series, override],
      { ...read, title: 'Standup, renamed' },
      'all',
      first,
      'UTC'
    )
    expect(written.map((item) => propertyValue(item, 'SUMMARY'))).toEqual([
      'Standup, renamed',
      'Standup, late',
    ])
  })

  it('leaves them behind from an occurrence on, for "This and following"', () => {
    // The 18th's occurrence, alone from then on: the date listed on the
    // 25th and the override of 1 January's go.
    const third = Date.parse('2024-12-18T09:00:00Z') / 1000
    const opened = openedDraft([series], third, 'cal1', 'UTC', true)!
    const later: Component = {
      ...override,
      properties: override.properties.map((item) =>
        item.name === 'RECURRENCE-ID'
          ? { ...item, value: '20250101T090000Z' }
          : item
      ),
    }
    const split = splitSeries(
      [series, later],
      { ...opened, repeat: emptyRepeat() },
      third,
      'UTC'
    )!
    expect(split.after).toHaveLength(1)
    expect(propertyValue(split.after[0], 'DTSTART')).toBe('20241218T090000Z')
    expect(propertyValue(split.after[0], 'RRULE')).toBe('')
    expect(dates(split.after[0])).toEqual([])
    // The old event keeps what came before the cut.
    expect(dates(split.before[0])).toEqual([['EXDATE', '20241211T090000Z']])
  })

  it('keeps the dates of a series of listed dates alone, which have no rule', () => {
    const listed: Component = {
      ...series,
      properties: series.properties.filter((item) => item.name !== 'RRULE'),
    }
    const read = componentDraft(listed, 'cal1', 'UTC')
    const written = editedComponents(
      [listed],
      { ...read, startTime: 10 * 60, finishTime: 11 * 60 },
      'all',
      first,
      'UTC'
    )
    expect(dates(written[0])).toEqual([
      ['RDATE', '20241225T100000Z'],
      ['EXDATE', '20241211T100000Z'],
    ])
  })
})

// New York's 01:00 to 02:00 comes round twice on 3 November 2024: the second
// 01:30 is 06:30Z, 06:30 in London, which a date written in New York's zone
// reads as the first's.
describe('a date written in another zone than its series', () => {
  const tzid = (zone: string, name: string, value: string): Property => ({
    name,
    params: { TZID: [zone] },
    value,
  })
  const YORK = 'America/New_York'
  // Daily at 05:30 in London, with 01:30 in New York on 2 November, 05:30Z.
  const series = (item: Property): Component => ({
    name: 'VEVENT',
    properties: [
      { name: 'UID', params: {}, value: 'uid-1@mochi' },
      { name: 'SUMMARY', params: {}, value: 'Standup' },
      tzid(ZONE, 'DTSTART', '20241028T053000'),
      tzid(ZONE, 'DTEND', '20241028T060000'),
      { name: 'RRULE', params: {}, value: 'FREQ=DAILY' },
      item,
    ],
    components: [],
  })
  /** The date once "All events" moves the series a day and an hour on. */
  const moved = (item: Property) => {
    const master = series(item)
    const written = editedComponents(
      [master],
      {
        ...componentDraft(master, 'cal1', ZONE),
        start: '2024-10-29',
        startTime: 390,
        finish: '2024-10-29',
        finishTime: 420,
      },
      'all',
      Date.parse('2024-10-28T05:30:00Z') / 1000,
      ZONE
    )
    return written[0].properties.find((entry) => entry.name === item.name)
  }

  it.each(['RDATE', 'EXDATE'])(
    'is written at its instant where its zone reads it a second time (%s)',
    (name) => {
      expect(moved(tzid(YORK, name, '20241102T013000'))).toEqual({
        name,
        params: {},
        value: '20241103T063000Z',
      })
    }
  )

  it.each([
    ['an end', '20241102T013000/20241102T020000', 'PT30M'],
    ['a duration', '20241102T013000/PT45M', 'PT45M'],
  ])('is so as a period written with %s', (_, value, length) => {
    expect(
      moved({
        name: 'RDATE',
        params: { TZID: [YORK], VALUE: ['PERIOD'] },
        value,
      })
    ).toEqual({
      name: 'RDATE',
      params: { VALUE: ['PERIOD'] },
      value: `20241103T063000Z/${length}`,
    })
  })

  it('keeps its zone where its reading names its instant', () => {
    expect(moved(tzid(YORK, 'RDATE', '20241103T053000'))).toEqual(
      tzid(YORK, 'RDATE', '20241104T063000')
    )
  })

  it('takes the time of day its series of whole days is made to have', () => {
    const date = (name: string, value: string): Property => ({
      name,
      params: { VALUE: ['DATE'] },
      value,
    })
    const whole: Component = {
      name: 'VEVENT',
      properties: [
        { name: 'SUMMARY', params: {}, value: 'Holiday' },
        date('DTSTART', '20241104'),
        date('DTEND', '20241105'),
        { name: 'RRULE', params: {}, value: 'FREQ=DAILY' },
        date('RDATE', '20241120'),
      ],
      components: [],
    }
    const written = editedComponents(
      [whole],
      {
        ...componentDraft(whole, 'cal1', ZONE),
        allday: false,
        startTime: 600,
        finishTime: 660,
      },
      'all',
      timestampAt('2024-11-04', 0, ZONE),
      ZONE
    )
    expect(property(written[0], 'RDATE')).toEqual(
      tzid(ZONE, 'RDATE', '20241120T100000')
    )
  })
})

describe('a series with a listed period', () => {
  const series = (period: string): Component => ({
    name: 'VEVENT',
    properties: [
      { name: 'UID', params: {}, value: 'uid-1@mochi' },
      { name: 'SUMMARY', params: {}, value: 'Standup' },
      { name: 'DTSTART', params: {}, value: '20241204T090000Z' },
      { name: 'DTEND', params: {}, value: '20241204T100000Z' },
      { name: 'RRULE', params: {}, value: 'FREQ=WEEKLY' },
      { name: 'RDATE', params: { VALUE: ['PERIOD'] }, value: period },
    ],
    components: [],
  })
  const at = (text: string) => Date.parse(text) / 1000
  const listed = (components: Component[]) =>
    components[0].properties
      .filter((item) => item.name === 'RDATE')
      .map((item) => item.value)

  it.each([
    ['a duration', '20241225T090000Z/PT2H', '20241225T100000Z/PT2H'],
    [
      'an end',
      '20241225T090000Z/20241225T110000Z',
      '20241225T100000Z/20241225T120000Z',
    ],
  ])('moves it whole with its series, keeping %s', (_, period, moved) => {
    const components = [series(period)]
    const read = componentDraft(components[0], 'cal1', 'UTC')
    const written = editedComponents(
      components,
      { ...read, startTime: 10 * 60, finishTime: 11 * 60 },
      'all',
      at('2024-12-04T09:00:00Z'),
      'UTC'
    )
    expect(listed(written)).toEqual([moved])
  })

  it('is cut by its start, so one after the cut goes with the rest', () => {
    const components = [series('20241225T090000Z/PT2H')]
    const before = truncatedSeries(
      components,
      at('2024-12-18T09:00:00Z'),
      'UTC'
    )!
    expect(listed(before)).toEqual([])
    const kept = truncatedSeries(components, at('2025-01-01T09:00:00Z'), 'UTC')!
    expect(listed(kept)).toEqual(['20241225T090000Z/PT2H'])
  })
})

describe('an all-day series where the clocks skip midnight', () => {
  // Havana's clocks go from midnight to 01:00 on 9 March 2025: the server
  // places that day's occurrence after the gap, at 01:00, 05:00Z, with the
  // 9th as its date.
  const HAVANA = 'America/Havana'
  const series: Component = {
    name: 'VEVENT',
    properties: [
      { name: 'UID', params: {}, value: 'uid-1@mochi' },
      { name: 'SUMMARY', params: {}, value: 'Holiday' },
      { name: 'DTSTART', params: { VALUE: ['DATE'] }, value: '20250301' },
      { name: 'DTEND', params: { VALUE: ['DATE'] }, value: '20250302' },
      { name: 'RRULE', params: {}, value: 'FREQ=DAILY' },
    ],
    components: [],
  }
  const at = (text: string) => Date.parse(text) / 1000

  it.each([
    ['given it', '2025-03-09'],
    ['read from its start', undefined],
  ])("names the 9th's occurrence by its date, %s", (_, date) => {
    const start = at('2025-03-09T05:00:00Z')
    expect(
      propertyValue(
        deletedOccurrence([series], start, HAVANA, date)![0],
        'EXDATE'
      )
    ).toBe('20250309')
    const opened = openedDraft([series], start, 'cal1', HAVANA, true, date)!
    expect([opened.start, opened.finish]).toEqual(['2025-03-09', '2025-03-09'])
    const edited = editedComponents(
      [series],
      { ...opened, title: 'Holiday, moved' },
      'one',
      start,
      HAVANA,
      date
    )
    expect(propertyValue(edited[1], 'RECURRENCE-ID')).toBe('20250309')
    expect(
      propertyValue(truncatedSeries([series], start, HAVANA, date)![0], 'RRULE')
    ).toBe('FREQ=DAILY;UNTIL=20250308')
  })

  it('names by the date the listing gives an occurrence whose start another day shares', () => {
    // Kiritimati skipped 31 December 1994 whole: its midnight and the 1
    // January one name the same instant, which only the date tells apart.
    const KIRITIMATI = 'Pacific/Kiritimati'
    const whole: Component = {
      ...series,
      properties: series.properties.map((item) =>
        item.name === 'DTSTART'
          ? { ...item, value: '19941229' }
          : item.name === 'DTEND'
            ? { ...item, value: '19941230' }
            : item
      ),
    }
    const start = timestampAt('1994-12-31', 0, KIRITIMATI)
    expect(start).toBe(timestampAt('1995-01-01', 0, KIRITIMATI))
    const named = (date?: string) =>
      propertyValue(
        deletedOccurrence([whole], start, KIRITIMATI, date)![0],
        'EXDATE'
      )
    expect(named('1994-12-31')).toBe('19941231')
    expect(named('1995-01-01')).toBe('19950101')
    // "This event" saved from the 31st's, and "This and following" from it.
    const opened = openedDraft(
      [whole],
      start,
      'c1',
      KIRITIMATI,
      true,
      '1994-12-31'
    )!
    expect(opened.start).toBe('1994-12-31')
    const saved = savedComponents(
      [whole],
      { ...opened, title: 'Holiday, renamed' },
      'one',
      start,
      KIRITIMATI,
      '1994-12-31'
    )
    expect(propertyValue(saved[1], 'RECURRENCE-ID')).toBe('19941231')
    const split = savedSplit(
      [whole],
      { ...opened, title: 'Holiday, renamed' },
      start,
      KIRITIMATI,
      '1994-12-31'
    )!
    expect(propertyValue(split.before[0], 'RRULE')).toBe(
      'FREQ=DAILY;UNTIL=19941230'
    )
  })

  /** `series` from `day`, YYYYMMDD, with each date in `excluded` left out. */
  const from = (day: string, ...excluded: string[]): Component => ({
    ...series,
    properties: [
      ...series.properties.map((item) =>
        item.name === 'DTSTART'
          ? { ...item, value: day }
          : item.name === 'DTEND'
            ? { ...item, value: addDays(dashed(day), 1).split('-').join('') }
            : item
      ),
      ...excluded.map((value) => ({
        name: 'EXDATE',
        params: { VALUE: ['DATE'] },
        value,
      })),
    ],
  })
  const dashed = (day: string) =>
    `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`
  const values = (component: Component, name: string) =>
    component.properties
      .filter((item) => item.name === name)
      .map((item) => item.value)

  it('moves a series begun on the 9th a day, and what it excludes with it', () => {
    const master = from('20250309', '20250312')
    const read = componentDraft(master, 'cal1', HAVANA)
    const written = editedComponents(
      [master],
      shiftedStart(read, '2025-03-10', read.startTime),
      'all',
      draftInstants(read).start,
      HAVANA
    )
    expect([
      values(written[0], 'DTSTART'),
      values(written[0], 'EXDATE'),
    ]).toEqual([['20250310'], ['20250313']])
  })

  it('moves a series begun on the 9th a day, and an override of it with it', () => {
    const master = from('20250309')
    const away: Component = {
      name: 'VEVENT',
      properties: [
        { name: 'UID', params: {}, value: 'uid-1@mochi' },
        { name: 'SUMMARY', params: {}, value: 'Holiday, away' },
        {
          name: 'RECURRENCE-ID',
          params: { VALUE: ['DATE'] },
          value: '20250312',
        },
        { name: 'DTSTART', params: { VALUE: ['DATE'] }, value: '20250312' },
        { name: 'DTEND', params: { VALUE: ['DATE'] }, value: '20250313' },
      ],
      components: [],
    }
    const read = componentDraft(master, 'cal1', HAVANA)
    const written = editedComponents(
      [master, away],
      shiftedStart(read, '2025-03-10', read.startTime),
      'all',
      draftInstants(read).start,
      HAVANA
    )
    expect(
      ['RECURRENCE-ID', 'DTSTART', 'DTEND'].map((name) =>
        propertyValue(written[1], name)
      )
    ).toEqual(['20250313', '20250313', '20250314'])
  })

  it("takes the exclusion of the 9th's occurrence of one on a weekday of the month to its rule's own day", () => {
    // The second Sunday from 14 July 2024, moved to Monday the 15th, the
    // third: 9 March 2025's exclusion goes to the third Monday, the 17th.
    const monthly = from('20240714', '20250309')
    const master: Component = {
      ...monthly,
      properties: monthly.properties.map((item) =>
        item.name === 'RRULE'
          ? { ...item, value: 'FREQ=MONTHLY;BYDAY=2SU' }
          : item
      ),
    }
    const read = componentDraft(master, 'cal1', HAVANA)
    const draft = shiftedStart(read, '2024-07-15', read.startTime)
    const opens = draftInstants(read).start
    const written = editedComponents([master], draft, 'all', opens, HAVANA)
    expect([values(written[0], 'RRULE'), values(written[0], 'EXDATE')]).toEqual(
      [['FREQ=MONTHLY;BYDAY=3MO'], ['20250317']]
    )
    // A preview draws the 9th's occurrence there too.
    const land = landing([master], draft, 'all', opens, HAVANA)!
    expect(land(at('2025-03-09T05:00:00Z'))).toBe(
      timestampAt('2025-03-17', 0, HAVANA)
    )
  })

  it.each([
    ['given its date', '2025-03-09'],
    ['read from its start', undefined],
  ])(
    "moves the series a day with the 9th's occurrence moved a day, %s",
    (_, date) => {
      const master = from('20250301', '20250315')
      const start = at('2025-03-09T05:00:00Z')
      const opened = openedDraft([master], start, 'cal1', HAVANA, true, date)!
      const draft = shiftedStart(opened, '2025-03-10', opened.startTime)
      const written = savedComponents(
        [master],
        draft,
        'all',
        start,
        HAVANA,
        date
      )
      const split = savedSplit([master], draft, start, HAVANA, date)!
      expect([
        values(written[0], 'DTSTART'),
        values(written[0], 'EXDATE'),
        values(split.after[0], 'DTSTART'),
        values(split.after[0], 'EXDATE'),
      ]).toEqual([['20250302'], ['20250316'], ['20250310'], ['20250316']])
    }
  )
})

describe('a rule the editor cannot express', () => {
  const second = 'FREQ=MONTHLY;BYDAY=2TU'
  const lastSunday = 'FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU'

  it('is kept as written through a read and a write', () => {
    expect(repeatRule(ruleRepeat(second, ZONE), ZONE)).toBe(second)
    expect(repeatRule(ruleRepeat(lastSunday, ZONE), ZONE)).toBe(lastSunday)
    expect(
      repeatRule(ruleRepeat('FREQ=MONTHLY;BYMONTHDAY=1,15', ZONE), ZONE)
    ).toBe('FREQ=MONTHLY;BYMONTHDAY=1,15')
  })

  it('is written from the settings once they change', () => {
    const read = ruleRepeat(second, ZONE)
    expect(repeatRule({ ...read, rule: '', frequency: 'weekly' }, ZONE)).toBe(
      'FREQ=WEEKLY;BYDAY=TU'
    )
    expect(repeatRule({ ...emptyRepeat(), frequency: 'daily' }, ZONE)).toBe(
      'FREQ=DAILY'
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

  it('survives a title change of the whole series', () => {
    const series = draftComponent(draft({ repeat: ruleRepeat(second, ZONE) }))
    expect(propertyValue(series, 'RRULE')).toBe(second)
    const read = componentDraft(series, 'cal1', ZONE)
    const renamed = editedComponents(
      [series],
      { ...read, title: 'Renamed' },
      'all',
      propertyInstant(property(series, 'DTSTART'), ZONE)!.seconds,
      ZONE
    )
    expect(propertyValue(renamed[0], 'RRULE')).toBe(second)
    expect(propertyValue(renamed[0], 'SUMMARY')).toBe('Renamed')
  })

  it('goes on to the second half of a cut series', () => {
    const series = draftComponent(
      draft({
        start: '2026-09-08',
        finish: '2026-09-08',
        repeat: ruleRepeat(second, ZONE),
      })
    )
    // The third occurrence, the second Tuesday of November, moved an hour.
    const third = propertyInstant(
      { name: 'DTSTART', params: { TZID: [ZONE] }, value: '20261110T090000' },
      ZONE
    )!.seconds
    const moved = movedDraft(occurrenceDraft(series, third, 'cal1', ZONE), 3600)
    const split = splitSeries([series], moved, third, ZONE)!
    expect(propertyValue(split.after[0], 'RRULE')).toBe(second)
    expect(propertyValue(split.after[0], 'DTSTART')).toBe('20261110T100000')
    expect(propertyValue(split.before[0], 'RRULE')).toBe(
      'FREQ=MONTHLY;BYDAY=2TU;UNTIL=20261110T085959Z'
    )
  })
})

describe('a rich copy of the description another client keeps', () => {
  const stored: Component = (() => {
    const component = draftComponent(draft())
    return {
      ...component,
      properties: [
        ...component.properties,
        { name: 'DESCRIPTION', params: {}, value: 'Gate 12' },
        {
          name: 'X-ALT-DESC',
          params: { FMTTYPE: ['text/html'] },
          value: '<p>Gate <b>12</b></p>',
        },
      ],
    }
  })()

  it('stays while the description is unchanged', () => {
    const read = componentDraft(stored, 'cal1', 'UTC')
    const saved = draftComponent({ ...read, title: 'Flight' }, stored)
    expect(propertyValue(saved, 'X-ALT-DESC')).toBe('<p>Gate <b>12</b></p>')
  })

  it('goes once the description is edited, so it cannot show the old text', () => {
    const read = componentDraft(stored, 'cal1', 'UTC')
    const saved = draftComponent({ ...read, description: 'Gate 14' }, stored)
    expect(propertyValue(saved, 'DESCRIPTION')).toBe('Gate 14')
    expect(property(saved, 'X-ALT-DESC')).toBeUndefined()
  })

  it('goes with a cleared description', () => {
    const read = componentDraft(stored, 'cal1', 'UTC')
    const saved = draftComponent({ ...read, description: '' }, stored)
    expect(property(saved, 'X-ALT-DESC')).toBeUndefined()
  })
})

describe('a description written as HTML', () => {
  const html = 'PNR: 2YHEIJ<br>Class: <b>Business</b> &amp; lounge'
  const text = 'PNR: 2YHEIJ\nClass: Business & lounge'
  const described = (component: Component): Component => ({
    ...component,
    properties: [
      ...component.properties,
      { name: 'DESCRIPTION', params: {}, value: html },
    ],
  })
  const stored = described(draftComponent(draft()))

  it('opens in the editor as its text', () => {
    const read = componentDraft(stored, 'cal1', 'UTC')
    expect(read.description).toBe(text)
    expect(read.original).toBe(html)
  })

  it('keeps its markup through a save that changed something else', () => {
    const read = componentDraft(stored, 'cal1', 'UTC')
    const saved = draftComponent({ ...read, title: 'Flight' }, stored)
    expect(propertyValue(saved, 'DESCRIPTION')).toBe(html)
  })

  it('is saved as the text typed once edited', () => {
    const read = componentDraft(stored, 'cal1', 'UTC')
    const saved = draftComponent(
      { ...read, description: `${read.description}\nSeat 2A` },
      stored
    )
    expect(propertyValue(saved, 'DESCRIPTION')).toBe(`${text}\nSeat 2A`)
  })

  it('is dropped when its text is cleared', () => {
    const read = componentDraft(stored, 'cal1', 'UTC')
    const saved = draftComponent({ ...read, description: '' }, stored)
    expect(property(saved, 'DESCRIPTION')).toBeUndefined()
  })

  it("keeps its markup on one occurrence's override", () => {
    const series = described(
      draftComponent(
        draft({ repeat: { ...emptyRepeat(), frequency: 'daily' } })
      )
    )
    const second = propertyInstant(
      { name: 'DTSTART', params: { TZID: [ZONE] }, value: '20260917T090000' },
      ZONE
    )!.seconds
    const read = occurrenceDraft(series, second, 'cal1', ZONE)
    const [, override] = editedComponents(
      [series],
      { ...read, title: 'Moved' },
      'one',
      second,
      ZONE
    )
    expect(propertyValue(override, 'DESCRIPTION')).toBe(html)
  })

  it('keeps its markup in a copy, which has no stored event to fall back on', () => {
    const copied = copyDraft([stored], 0, 'cal2', ZONE, 'all')!
    expect(copied.description).toBe(text)
    expect(propertyValue(draftComponent(copied), 'DESCRIPTION')).toBe(html)
  })

  it('opens as text in a copy of a listed occurrence, and keeps its markup', () => {
    const start = Date.UTC(2026, 8, 25, 9) / 1000
    const copied = instanceDraft(
      {
        summary: 'Flight',
        location: '',
        description: html,
        start,
        finish: start + 3600,
        allday: false,
      },
      'cal1',
      15,
      'UTC'
    )
    expect(copied.description).toBe(text)
    expect(propertyValue(draftComponent(copied), 'DESCRIPTION')).toBe(html)
  })
})

describe('the draft a copy opens on', () => {
  const daily = { ...emptyRepeat(), frequency: 'daily' as const }
  const series = draftComponent(draft({ repeat: daily, location: 'Room 4' }))
  const at = (value: string) =>
    propertyInstant({ name: 'DTSTART', params: { TZID: [ZONE] }, value }, ZONE)!
      .seconds
  const third = at('20260918T090000')

  it('copies one occurrence as a single event on its own day', () => {
    const copied = copyDraft([series], third, 'cal2', ZONE, 'one')!
    expect(copied.title).toBe('Standup')
    expect(copied.location).toBe('Room 4')
    expect(copied.calendar).toBe('cal2')
    expect(copied.start).toBe('2026-09-18')
    expect(copied.startTime).toBe(9 * 60)
    expect(copied.repeat.frequency).toBe('never')
    expect(copied.repeat.rule).toBe('')
  })

  it('copies one occurrence from its own override when it has one', () => {
    const edited = editedComponents(
      [series],
      draft({
        title: 'Just once',
        start: '2026-09-18',
        startTime: 11 * 60,
        finish: '2026-09-18',
        finishTime: 12 * 60,
      }),
      'one',
      third,
      ZONE
    )
    const copied = copyDraft(edited, third, 'cal1', ZONE, 'one')!
    expect(copied.title).toBe('Just once')
    expect(copied.startTime).toBe(11 * 60)
    expect(copied.repeat.frequency).toBe('never')
  })

  it('copies the whole series with its rule and first day', () => {
    const copied = copyDraft([series], third, 'cal1', ZONE, 'all')!
    expect(copied.start).toBe('2026-09-16')
    expect(copied.repeat.frequency).toBe('daily')
    expect(repeatRule(copied.repeat, ZONE)).toBe('FREQ=DAILY')
  })

  it('answers nothing without a master', () => {
    expect(copyDraft([], third, 'cal1', ZONE, 'one')).toBeNull()
  })

  it('copies a one-off event as the form reads, edits and all', () => {
    const single = draftComponent(draft())
    const form = draft({ title: 'Edited', location: 'Room 9' })
    const copied = formCopy(form, [single], 0, ZONE, 'one', false)
    expect(copied.title).toBe('Edited')
    expect(copied.location).toBe('Room 9')
  })

  // The form as the editor opens the third occurrence, then edited.
  const opened = (components: Component[], title: string) => ({
    ...openedDraft(components, third, 'cal1', ZONE, true)!,
    title,
  })

  it('copies the edited form on its own day for "This event"', () => {
    const copied = formCopy(
      opened([series], 'Edited'),
      [series],
      third,
      ZONE,
      'one',
      true
    )
    expect(copied.title).toBe('Edited')
    expect(copied.start).toBe('2026-09-18')
    expect(copied.startTime).toBe(9 * 60)
    expect(copied.repeat.frequency).toBe('never')
  })

  it('moves the edited form back to the series start for "All events"', () => {
    const copied = formCopy(
      opened([series], 'Edited'),
      [series],
      third,
      ZONE,
      'all',
      true
    )
    expect(copied.title).toBe('Edited')
    expect(copied.start).toBe('2026-09-16')
    expect(copied.startTime).toBe(9 * 60)
    expect(copied.repeat.frequency).toBe('daily')
  })

  it('copies the edited form for "All events" from an override too', () => {
    const edited = editedComponents(
      [series],
      draft({
        title: 'Just once',
        start: '2026-09-18',
        startTime: 11 * 60,
        finish: '2026-09-18',
        finishTime: 12 * 60,
      }),
      'one',
      third,
      ZONE
    )
    const copied = formCopy(
      opened(edited, 'Changed again'),
      edited,
      third,
      ZONE,
      'all',
      true
    )
    // Moved as a save of "All events" would move it: to the series' first
    // day, at the time the form shows.
    expect(copied.title).toBe('Changed again')
    expect(copied.start).toBe('2026-09-16')
    expect(copied.startTime).toBe(11 * 60)
    expect(copied.repeat.frequency).toBe('daily')
  })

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

describe('an occurrence "This event" moved', () => {
  const series = draftComponent(
    draft({ repeat: { ...emptyRepeat(), frequency: 'daily' } })
  )
  // The 17th's occurrence, 09:00 London, moved to the 18th at 14:00.
  const late: Component = {
    name: 'VEVENT',
    properties: [
      { name: 'SUMMARY', params: {}, value: 'Late' },
      {
        name: 'RECURRENCE-ID',
        params: { TZID: [ZONE] },
        value: '20260917T090000',
      },
      { name: 'DTSTART', params: { TZID: [ZONE] }, value: '20260918T140000' },
      { name: 'DTEND', params: { TZID: [ZONE] }, value: '20260918T150000' },
    ],
    components: [],
  }
  const tree = [series, late]
  const instant = (value: string) =>
    propertyInstant({ name: 'DTSTART', params: { TZID: [ZONE] }, value }, ZONE)!
      .seconds
  const start = instant('20260917T090000')

  it('opens on its override, and "This event" replaces it rather than adding one', () => {
    expect(openedDraft(tree, start, 'cal1', ZONE, true)?.title).toBe('Late')
    const components = editedComponents(
      tree,
      draft({
        title: 'Later',
        start: '2026-09-18',
        startTime: 15 * 60,
        finish: '2026-09-18',
        finishTime: 16 * 60,
      }),
      'one',
      start,
      ZONE
    )
    expect(components).toHaveLength(2)
    expect(propertyValue(components[1], 'SUMMARY')).toBe('Later')
    expect(propertyValue(components[1], 'RECURRENCE-ID')).toBe(
      '20260917T090000'
    )
    const deleted = deletedOccurrence(tree, start, ZONE)!
    expect(deleted).toHaveLength(1)
    expect(propertyValue(deleted[0], 'EXDATE')).toBe('20260917T090000')
  })
})

describe('a floating event, whose times name no zone', () => {
  const YORK = 'America/New_York'
  const floating = (rule?: string): Component => ({
    name: 'VEVENT',
    properties: [
      { name: 'SUMMARY', params: {}, value: 'Yoga' },
      { name: 'DTSTART', params: {}, value: '20260922T100000' },
      { name: 'DTEND', params: {}, value: '20260922T110000' },
      ...(rule ? [{ name: 'RRULE', params: {}, value: rule }] : []),
    ],
    components: [],
  })
  // 10:00 on the 29th in New York.
  const next = propertyInstant(
    { name: 'DTSTART', params: {}, value: '20260929T100000' },
    YORK
  )!.seconds

  it('stays floating through a save that kept its zone', () => {
    const read = componentDraft(floating(), 'cal1', YORK)
    expect(read.floating).toBe(YORK)
    expect(read.startTime).toBe(10 * 60)
    const written = draftComponent(
      { ...read, title: 'Yoga, upstairs' },
      floating()
    )
    expect(property(written, 'DTSTART')).toEqual({
      name: 'DTSTART',
      params: {},
      value: '20260922T100000',
    })
    expect(property(written, 'DTEND')?.params).toEqual({})
  })

  it('is pinned to a zone the user picks', () => {
    const read = componentDraft(floating(), 'cal1', YORK)
    const written = draftComponent(
      { ...read, zone: { start: ZONE, finish: ZONE } },
      floating()
    )
    expect(property(written, 'DTSTART')?.params).toEqual({ TZID: [ZONE] })
  })

  it('pins both ends once its end alone is given another zone', () => {
    const read = componentDraft(floating(), 'cal1', YORK)
    const written = draftComponent(
      { ...read, zone: { start: YORK, finish: ZONE } },
      floating()
    )
    expect(property(written, 'DTSTART')).toEqual({
      name: 'DTSTART',
      params: { TZID: [YORK] },
      value: '20260922T100000',
    })
    expect(property(written, 'DTEND')).toEqual({
      name: 'DTEND',
      params: { TZID: [ZONE] },
      value: '20260922T110000',
    })
  })

  it('stays pinned at both ends when its end is set back to the zone it was read in', () => {
    const read = componentDraft(floating(), 'cal1', YORK)
    const written = draftComponent(
      { ...read, zone: { start: ZONE, finish: YORK } },
      floating()
    )
    expect(property(written, 'DTSTART')?.params).toEqual({ TZID: [ZONE] })
    expect(property(written, 'DTEND')).toEqual({
      name: 'DTEND',
      params: { TZID: [YORK] },
      value: '20260922T110000',
    })
  })

  it('names its occurrences floating, and a cut ends it floating', () => {
    const series = floating('FREQ=WEEKLY')
    const read = openedDraft([series], next, 'cal1', YORK, true)!
    const components = editedComponents(
      [series],
      { ...read, title: 'Just this one' },
      'one',
      next,
      YORK
    )
    expect(property(components[1], 'RECURRENCE-ID')).toEqual({
      name: 'RECURRENCE-ID',
      params: {},
      value: '20260929T100000',
    })
    expect(property(components[1], 'DTSTART')?.params).toEqual({})
    const deleted = deletedOccurrence([series], next, YORK)!
    expect(property(deleted[0], 'EXDATE')).toEqual({
      name: 'EXDATE',
      params: {},
      value: '20260929T100000',
    })
    const cut = truncatedSeries([series], next, YORK)!
    expect(propertyValue(cut[0], 'RRULE')).toBe(
      'FREQ=WEEKLY;UNTIL=20260929T095959'
    )
  })

  it('ends on a day as the clock reads, as its start does', () => {
    expect(
      repeatRule(
        {
          ...emptyRepeat(),
          frequency: 'weekly',
          ending: 'until',
          until: '2026-10-20',
        },
        YORK,
        false,
        true
      )
    ).toBe('FREQ=WEEKLY;UNTIL=20261020T235959')
  })
})

describe('the alarms an edit keeps', () => {
  const alarm = (trigger: string, action: string): Component => ({
    name: 'VALARM',
    properties: [
      { name: 'ACTION', params: {}, value: action },
      { name: 'DESCRIPTION', params: {}, value: 'Leave now' },
      { name: 'TRIGGER', params: {}, value: trigger },
      { name: 'ACKNOWLEDGED', params: {}, value: '20260915T090000Z' },
    ],
    components: [],
  })

  it('keeps an alarm whose reminder the draft still has as the event holds it', () => {
    const previous: Component = {
      name: 'VEVENT',
      properties: [],
      components: [
        alarm('-PT15M', 'EMAIL'),
        alarm('-PT15M', 'DISPLAY'),
        alarm('-PT30M', 'AUDIO'),
      ],
    }
    const component = draftComponent(draft({ reminders: [15, 60] }), previous)
    expect(component.components.slice(0, 2)).toEqual([
      alarm('-PT15M', 'EMAIL'),
      alarm('-PT15M', 'DISPLAY'),
    ])
    expect(
      component.components
        .slice(2)
        .map((item) => propertyValue(item, 'TRIGGER'))
    ).toEqual(['-PT1H'])
    expect(component.components).toHaveLength(3)
  })

  it("gives a new override the series' alarms the draft showed", () => {
    const series: Component = {
      ...draftComponent(
        draft({ repeat: { ...emptyRepeat(), frequency: 'daily' } })
      ),
      components: [alarm('-PT15M', 'EMAIL')],
    }
    const occurrence = propertyInstant(
      { name: 'DTSTART', params: { TZID: [ZONE] }, value: '20260917T090000' },
      ZONE
    )!.seconds
    const components = editedComponents(
      [series],
      draft({ title: 'Just once', start: '2026-09-17', finish: '2026-09-17' }),
      'one',
      occurrence,
      ZONE
    )
    expect(components[1].components).toEqual([alarm('-PT15M', 'EMAIL')])
  })
})

describe('a series moved, as both clients rewrite it', () => {
  const zoned = (name: string, value: string, zone = ZONE): Property => ({
    name,
    params: { TZID: [zone] },
    value,
  })
  const plain = (name: string, value: string): Property => ({
    name,
    params: {},
    value,
  })
  const dated = (name: string, value: string): Property => ({
    name,
    params: { VALUE: ['DATE'] },
    value,
  })
  /** One from `start` to `finish` in `zone`, repeating by `rule`. */
  const series = (
    rule: string,
    start: string,
    finish: string,
    zone = ZONE,
    ...more: Property[]
  ): Component => ({
    name: 'VEVENT',
    properties: [
      plain('UID', 'uid-1@mochi'),
      plain('SUMMARY', 'Standup'),
      zoned('DTSTART', start, zone),
      zoned('DTEND', finish, zone),
      ...(rule ? [plain('RRULE', rule)] : []),
      ...more,
    ],
    components: [],
  })
  /** An override of the occurrence `named`, moved to `start`. */
  const aside = (named: string, start: string, finish: string) => ({
    name: 'VEVENT',
    properties: [
      plain('UID', 'uid-1@mochi'),
      plain('SUMMARY', 'Standup, moved'),
      zoned('RECURRENCE-ID', named),
      zoned('DTSTART', start),
      zoned('DTEND', finish),
    ],
    components: [],
  })
  /** A London reading as an instant. */
  const at = (value: string, zone = ZONE) =>
    propertyInstant(zoned('DTSTART', value, zone), zone)!.seconds
  /** The first component's start, rule, exclusions and listed dates, and each override. */
  const outcome = (components: Component[]) => {
    const values = (name: string) =>
      components[0].properties
        .filter((item) => item.name === name)
        .map((item) => item.value)
    return {
      start: propertyValue(components[0], 'DTSTART'),
      rule: propertyValue(components[0], 'RRULE'),
      exdates: values('EXDATE'),
      rdates: values('RDATE'),
      overrides: components
        .slice(1)
        .filter((item) => item.name === 'VEVENT')
        .map(
          (item) =>
            `${propertyValue(item, 'RECURRENCE-ID')}@${propertyValue(item, 'DTSTART')}`
        ),
    }
  }
  /** What "All events" writes with the series' own draft changed by `change`. */
  const whole = (
    components: Component[],
    change: (draft: EventDraft) => EventDraft,
    timezone = ZONE
  ) => {
    const read = componentDraft(components[0], 'cal1', timezone)
    return editedComponents(
      components,
      change(read),
      'all',
      draftInstants(read).start,
      timezone
    )
  }
  /** The rule "All events" writes for `master` moved to `minutes` on `day`, or 'refused'. */
  const moved = (master: Component, day: string, minutes: number) => {
    try {
      return propertyValue(
        whole([master], (read) => shiftedStart(read, day, minutes))[0],
        'RRULE'
      )
    } catch (error) {
      if (error instanceof Unmovable) return 'refused'
      throw error
    }
  }
  /** What "This and following" writes from the occurrence at the reading `cut`. */
  const onward = (
    components: Component[],
    cut: string,
    change: (draft: EventDraft) => EventDraft,
    zone = ZONE
  ) => {
    const start = at(cut, zone)
    const opened = openedDraft(components, start, 'cal1', zone, true)!
    return savedSplit(components, change(opened), start, zone)!
  }
  /** Every occurrence `master`'s series has, as following finds them. */
  const occurrences = (master: Component, zone = ZONE) => {
    const found: number[] = []
    let after = propertyInstant(property(master, 'DTSTART')!, zone)!.seconds - 1
    for (let next = following(master, after, zone, zone); next > after; ) {
      found.push(next)
      after = next
      next = following(master, after, zone, zone)
    }
    return found
  }

  describe('keeps the occurrences of one with an end, which moves with it', () => {
    // Wednesdays at 09:00 in London from 2 September 2026, cut where the
    // fifth, on the 30th, begins: four in all.
    const cut = truncatedSeries(
      [series('FREQ=WEEKLY', '20260902T090000', '20260902T100000')],
      at('20260930T090000'),
      ZONE
    )![0]
    // Ending on the 30th as the form gives the day, at its last second.
    const ending = series(
      'FREQ=WEEKLY;UNTIL=20260930T225959Z',
      '20260902T090000',
      '20260902T100000'
    )
    it.each([
      ['a cut one an hour earlier', cut, '2026-09-02', 8 * 60, 'FREQ=WEEKLY;UNTIL=20260930T065959Z', 4],
      ['a cut one a day earlier', cut, '2026-09-01', 9 * 60, 'FREQ=WEEKLY;UNTIL=20260929T075959Z', 4],
      ['a cut one a day later', cut, '2026-09-03', 9 * 60, 'FREQ=WEEKLY;UNTIL=20261001T075959Z', 4],
      ['one ending on a day, a day later', ending, '2026-09-03', 9 * 60, 'FREQ=WEEKLY;UNTIL=20261001T225959Z', 5],
    ])('%s', (_, master, day, minutes, rule, count) => {
      expect(occurrences(master)).toHaveLength(count)
      const written = whole([master], (read) => shiftedStart(read, day, minutes))[0]
      expect(propertyValue(written, 'RRULE')).toBe(rule)
      expect(occurrences(written)).toHaveLength(count)
    })

    it('reads its last day again from the moved end', () => {
      const read = componentDraft(ending, 'cal1', ZONE)
      expect(read.repeat.until).toBe('2026-09-30')
      const written = whole([ending], (draft) => shiftedStart(draft, '2026-09-03', 9 * 60))[0]
      expect(componentDraft(written, 'cal1', ZONE).repeat.until).toBe('2026-10-01')
    })

    it('moves a floating end on the clock, and a date by days', () => {
      const floating: Component = {
        ...cut,
        properties: [
          plain('UID', 'uid-2@mochi'),
          plain('DTSTART', '20260902T090000'),
          plain('DTEND', '20260902T100000'),
          plain('RRULE', 'FREQ=WEEKLY;UNTIL=20260930T085959'),
        ],
      }
      expect(
        propertyValue(
          whole([floating], (read) => shiftedStart(read, '2026-09-03', 8 * 60))[0],
          'RRULE'
        )
      ).toBe('FREQ=WEEKLY;UNTIL=20261001T075959')
      const days: Component = {
        ...cut,
        properties: [
          plain('UID', 'uid-3@mochi'),
          dated('DTSTART', '20260902'),
          dated('DTEND', '20260903'),
          plain('RRULE', 'FREQ=WEEKLY;UNTIL=20260929'),
        ],
      }
      expect(
        propertyValue(
          whole([days], (read) => shiftedStart(read, '2026-09-04', read.startTime))[0],
          'RRULE'
        )
      ).toBe('FREQ=WEEKLY;UNTIL=20261001')
    })
  })

  it("counts a cut of an hourly series at an hour of its own as the rule's, and moves what it carries as far", () => {
    const master = series(
      'FREQ=HOURLY;UNTIL=20241022T120000Z',
      '20241021T090000',
      '20241021T093000',
      ZONE,
      zoned('EXDATE', '20241021T180000')
    )
    const late = aside('20241021T200000', '20241021T201500', '20241021T204500')
    const split = onward([master, late], '20241021T150000', (draft) =>
      movedDraft(draft, 3600)
    )
    expect(outcome(split.after)).toMatchObject({
      start: '20241021T160000',
      exdates: ['20241021T190000'],
      overrides: ['20241021T210000@20241021T211500'],
    })
  })

  it.each([
    [
      'a minute of each hour',
      'FREQ=HOURLY;BYMINUTE=15;COUNT=8',
      '20240902T091500',
      ['2024-09-02', 565],
      'FREQ=HOURLY;BYMINUTE=25;COUNT=8',
    ],
    [
      'the hours of an hourly one',
      'FREQ=HOURLY;BYHOUR=9,10,11',
      '20240902T090000',
      ['2024-09-02', 600],
      'FREQ=HOURLY;BYHOUR=10,11,12',
    ],
    [
      'the hour of one every quarter of an hour',
      'FREQ=MINUTELY;INTERVAL=15;BYHOUR=9',
      '20240902T090000',
      ['2024-09-02', 600],
      'FREQ=MINUTELY;INTERVAL=15;BYHOUR=10',
    ],
    [
      'the hour of one every half hour, past midnight',
      'FREQ=MINUTELY;INTERVAL=30;BYHOUR=23',
      '20240902T230000',
      ['2024-09-03', 0],
      'FREQ=MINUTELY;INTERVAL=30;BYHOUR=0',
    ],
    [
      'the hours of an hourly one, moved a whole day',
      'FREQ=HOURLY;BYHOUR=11,9,10',
      '20240902T090000',
      ['2024-09-03', 540],
      'FREQ=HOURLY;BYHOUR=11,9,10',
    ],
    [
      'minutes carried into another hour, with its hours named',
      'FREQ=HOURLY;BYHOUR=9,10;BYMINUTE=0,50',
      '20240902T090000',
      ['2024-09-02', 560],
      'refused',
    ],
    [
      'minutes carried off the hours it repeats on',
      'FREQ=HOURLY;INTERVAL=2;BYMINUTE=15,50',
      '20240902T091500',
      ['2024-09-02', 575],
      'refused',
    ],
    [
      'hours carried past midnight, on the weekdays it names',
      'FREQ=HOURLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=22,23',
      '20240902T220000',
      ['2024-09-03', 0],
      'refused',
    ],
  ] as const)(
    'moves the times a rule more often than daily names: %s',
    (_, rule, start, [day, minutes], now) => {
      expect(moved(series(rule, start, start), day, minutes)).toBe(now)
    }
  )

  it('refuses to cut one more often than daily at a date listed at another minute, which its times would need named', () => {
    const master = series(
      'FREQ=HOURLY;BYHOUR=9,15',
      '20240902T090000',
      '20240902T091000',
      ZONE,
      zoned('RDATE', '20240903T123000')
    )
    expect(() =>
      onward([master], '20240903T123000', (draft) => movedDraft(draft, 3600))
    ).toThrow(Unmovable)
  })

  it.each([
    [
      'moved an hour',
      (read: EventDraft) => movedDraft(read, 3600),
      '20241021T100030',
      'FREQ=DAILY;BYHOUR=10,18;BYSECOND=30',
    ],
    [
      'renamed',
      (read: EventDraft) => ({ ...read, title: 'Standup, renamed' }),
      '20241021T090030',
      'FREQ=DAILY;BYHOUR=9,17;BYSECOND=30',
    ],
  ])('keeps the seconds of a start, %s', (_, change, start, rule) => {
    const master = series(
      'FREQ=DAILY;BYHOUR=9,17;BYSECOND=30',
      '20241021T090030',
      '20241021T100030'
    )
    const [head] = whole([master], change)
    expect([
      propertyValue(head, 'DTSTART'),
      propertyValue(head, 'DTEND'),
      propertyValue(head, 'RRULE'),
    ]).toEqual([
      start,
      `${start.slice(0, 9)}${Number(start.slice(9, 11)) + 1}0030`,
      rule,
    ])
  })

  it('reads a start to the second', () => {
    expect(at('20241021T090030') - at('20241021T090000')).toBe(30)
  })

  it('names a minute before the week start it moves', () => {
    // Every other weekend at 09:00 from 4 January 2025, with 15:20 on
    // Saturday the 11th listed, moved from there to 16:20 the next day.
    const master = series(
      'FREQ=WEEKLY;INTERVAL=2;BYDAY=SA,SU;BYHOUR=9',
      '20250104T090000',
      '20250104T100000',
      ZONE,
      zoned('RDATE', '20250111T152000')
    )
    const split = onward([master], '20250111T152000', (draft) =>
      shiftedStart(draft, '2025-01-12', 980)
    )
    expect(propertyValue(split.after[0], 'RRULE')).toBe(
      'FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,MO;BYHOUR=10;BYMINUTE=0;WKST=TU'
    )
  })

  it('writes the times it moves sorted, without leading zeros', () => {
    const master = series(
      'FREQ=DAILY;BYHOUR=17,9;BYMINUTE=00',
      '20241020T090000',
      '20241020T100000'
    )
    expect(moved(master, '2024-10-20', 600)).toBe(
      'FREQ=DAILY;BYHOUR=10,18;BYMINUTE=0'
    )
  })

  it.each([
    ['an empty weekday', 'FREQ=WEEKLY;BYDAY=MO,', ['2024-10-22', 600]],
    ['an empty hour', 'FREQ=DAILY;BYHOUR=10,', ['2024-10-21', 660]],
    [
      'a month that is no number',
      'FREQ=WEEKLY;BYMONTH=X;BYDAY=MO',
      ['2024-10-22', 600],
    ],
    ['no frequency', 'BYDAY=MO', ['2024-10-22', 600]],
    ['an hour past the last', 'FREQ=DAILY;BYHOUR=24', ['2024-10-21', 660]],
    ['a minute past the last', 'FREQ=DAILY;BYMINUTE=60', ['2024-10-21', 660]],
    [
      'a day of the month of none',
      'FREQ=MONTHLY;BYMONTHDAY=0',
      ['2024-10-22', 600],
    ],
    ['a month past the last', 'FREQ=YEARLY;BYMONTH=13', ['2024-10-22', 600]],
    [
      'an interval of none',
      'FREQ=WEEKLY;INTERVAL=0;BYDAY=MO',
      ['2024-10-22', 600],
    ],
    ['an unknown weekday', 'FREQ=WEEKLY;BYDAY=XX', ['2024-10-22', 600]],
    ['a fractional interval', 'FREQ=DAILY;INTERVAL=1.5', ['2024-10-22', 600]],
  ] as const)(
    'refuses to move one whose rule holds %s',
    (_, rule, [day, minutes]) => {
      expect(
        moved(series(rule, '20241021T100000', '20241021T110000'), day, minutes)
      ).toBe('refused')
    }
  )

  it('writes a rule it cannot read as it is where the series does not move', () => {
    const master = series(
      'FREQ=WEEKLY;BYDAY=MO,',
      '20241021T100000',
      '20241021T110000'
    )
    const [head] = whole([master], (read) => ({ ...read, title: 'Renamed' }))
    expect(propertyValue(head, 'RRULE')).toBe('FREQ=WEEKLY;BYDAY=MO,')
  })

  it.each([
    ['west of it', 'Asia/Tokyo', 'America/New_York', '20250310', '20250311'],
    ['east of it', 'America/New_York', 'Asia/Tokyo', '20250320', '20250321'],
  ])(
    'moves a whole day a series in another zone excludes with it, the user %s',
    (_, zone, user, excluded, now) => {
      // A day on and two hours earlier: the day moves as far as the start's
      // day does, not the 22 hours it does.
      const master = series(
        'FREQ=DAILY',
        '20250301T090000',
        '20250301T100000',
        zone,
        dated('EXDATE', excluded)
      )
      const [head] = whole(
        [master],
        (read) => shiftedStart(read, '2025-03-02', read.startTime - 120),
        user
      )
      expect(propertyValue(head, 'EXDATE')).toBe(now)
    }
  )

  it('keeps a whole day it excludes where a move leaves its occurrences on their days', () => {
    // Daily at 09:00 in Tokyo, moved to 07:00, the user in New York.
    const master = series(
      'FREQ=DAILY',
      '20250301T090000',
      '20250301T100000',
      'Asia/Tokyo',
      dated('EXDATE', '20250310')
    )
    const [head] = whole(
      [master],
      (read) => movedDraft(read, -7200),
      'America/New_York'
    )
    expect(propertyValue(head, 'EXDATE')).toBe('20250310')
  })

  it.each([
    ['the clocks skip', '2024-03-10T07:30:00Z', '20240310T023000'],
    ['the clocks keep', '2024-03-05T07:30:00Z', undefined],
  ])(
    'makes a series all day from its first day, opened at an occurrence %s',
    (_, instant, given) => {
      const zone = 'America/New_York'
      const master = series(
        'FREQ=DAILY',
        '20240301T023000',
        '20240301T033000',
        zone
      )
      const start = Date.parse(instant) / 1000
      const opened = openedDraft([master], start, 'cal1', zone, true, given)!
      const form = { ...opened, allday: true, finish: opened.start }
      const written = savedComponents([master], form, 'all', start, zone, given)
      expect(propertyValue(written[0], 'DTSTART')).toBe('20240301')
    }
  )

  it('goes on at the day the form set where an ordinal save moves its series by months', () => {
    // The fourth Thursday from 28 May 2026; November's, the 26th, set to the
    // 27th, the fourth Friday: the series is the fourth Friday from May's,
    // the 22nd (#301), so November's is the 27th.
    const master = series(
      'FREQ=MONTHLY;BYDAY=4TH',
      '20260528T090000',
      '20260528T100000'
    )
    const start = at('20261126T090000')
    const opened = openedDraft([master], start, 'cal1', ZONE, true)!
    const saved = savedDraft(
      [master],
      shiftedStart(opened, '2026-11-27', opened.startTime),
      start,
      ZONE
    )
    expect([saved.start, saved.startTime]).toEqual(['2026-11-27', 540])
  })

  it('lands an occurrence an ordinal series lists at a reading the clocks skip where the write puts it', () => {
    const zone = 'America/New_York'
    const master = series(
      'FREQ=MONTHLY;BYDAY=2SU',
      '20240211T023000',
      '20240211T033000',
      zone
    )
    const read = componentDraft(master, 'cal1', zone)
    const land = landing(
      [master],
      shiftedStart(read, '2024-02-12', read.startTime),
      'all',
      draftInstants(read).start,
      zone
    )!
    expect(land(Date.parse('2024-03-10T07:30:00Z') / 1000)).toBe(
      Date.parse('2024-03-11T06:30:00Z') / 1000
    )
  })

  it.each([
    [
      'every other week, its weekdays still in their weeks',
      'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE',
      '20241021T090000',
      '2024-10-22',
      'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH',
    ],
    [
      'the first of several of its week, still in their week',
      'FREQ=WEEKLY;BYDAY=MO,WE;BYSETPOS=1',
      '20241021T090000',
      '2024-10-22',
      'FREQ=WEEKLY;BYDAY=TU,TH;BYSETPOS=1',
    ],
    [
      'every other week, a weekday past its start',
      'FREQ=WEEKLY;INTERVAL=2;BYDAY=FR,SU',
      '20241025T090000',
      '2024-10-26',
      'FREQ=WEEKLY;INTERVAL=2;BYDAY=SA,MO;WKST=TU',
    ],
  ])(
    'starts its weeks as before where they still group: %s',
    (_, rule, start, day, now) => {
      const master = series(rule, start, `${start.slice(0, 9)}100000`)
      expect(moved(master, day, 540)).toBe(now)
    }
  )

  it('keeps a week start the settings cannot show through a change to them', () => {
    const rule = 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO;WKST=SU'
    expect(expressible(rule)).toBe(true)
    const repeat = ruleRepeat(rule, ZONE)
    expect(
      repeatRule({ ...repeat, rule: '', count: 4, ending: 'count' }, ZONE)
    ).toBe('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO;COUNT=4;WKST=SU')
  })

  it('moves the week start of weekdays the settings name, as of untouched ones', () => {
    // Every other weekend from 4 January 2025, its settings touched, moved a
    // day on: Sunday and Monday no longer share a week starting on Monday.
    const master = series(
      'FREQ=WEEKLY;INTERVAL=2;BYDAY=SA,SU',
      '20250104T100000',
      '20250104T110000'
    )
    const [head] = whole([master], (read) => ({
      ...shiftedStart(read, '2025-01-05', read.startTime),
      repeat: { ...read.repeat, rule: '' },
    }))
    expect(propertyValue(head, 'RRULE')).toBe(
      'FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,MO;WKST=TU'
    )
  })

  it('moves what an ordinal series carries as far as its start, where the settings write another rule', () => {
    // The second Tuesday from 8 October 2024, set to weekly and moved a day:
    // 14 January's exclusion goes a day on, not to the second Wednesday.
    const master = series(
      'FREQ=MONTHLY;BYDAY=2TU',
      '20241008T100000',
      '20241008T110000',
      ZONE,
      zoned('EXDATE', '20250114T100000')
    )
    const [head] = whole([master], (read) => ({
      ...shiftedStart(read, '2024-10-09', read.startTime),
      repeat: { ...emptyRepeat(), frequency: 'weekly' },
    }))
    expect(outcome([head]).exdates).toEqual(['20250115T100000'])
  })

  it.each([
    [
      'a yearly one to the same day of the next month',
      'FREQ=YEARLY;BYMONTHDAY=15;BYMONTH=3',
      '2026-04-15',
      'FREQ=YEARLY;BYMONTHDAY=15;BYMONTH=4',
    ],
    [
      'a yearly one to the next day of the next month',
      'FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=15',
      '2026-04-16',
      'FREQ=YEARLY;BYMONTH=4;BYMONTHDAY=16',
    ],
    [
      'a monthly one to the same day of the next month',
      'FREQ=MONTHLY;BYMONTHDAY=15',
      '2026-04-15',
      'FREQ=MONTHLY;BYMONTHDAY=15',
    ],
    [
      'a yearly one on its start day, to the next month',
      'FREQ=YEARLY;BYMONTH=3',
      '2026-04-15',
      'FREQ=YEARLY;BYMONTH=4',
    ],
  ])('moves the day of the month by its change: %s', (_, rule, day, now) => {
    const master = series(rule, '20260315T090000', '20260315T100000')
    expect(moved(master, day, 540)).toBe(now)
  })

  it.each([
    ['naming its day', 'FREQ=MONTHLY;BYMONTHDAY=15'],
    ['on its start day', 'FREQ=MONTHLY'],
  ])(
    'takes what a monthly one %s carries to the same occurrence of the moved series',
    (_, rule) => {
      // The 15th from 15 January 2025, moved to 16 February: 15 February's
      // exclusion goes to 16 March, not as many days on.
      const master = series(
        rule,
        '20250115T090000',
        '20250115T100000',
        ZONE,
        zoned('EXDATE', '20250215T090000')
      )
      const draft = (read: EventDraft) =>
        shiftedStart(read, '2025-02-16', read.startTime)
      expect(outcome(whole([master], draft)).exdates).toEqual([
        '20250316T090000',
      ])
      // A preview draws it there.
      const read = componentDraft(master, 'cal1', ZONE)
      const land = landing(
        [master],
        draft(read),
        'all',
        draftInstants(read).start,
        ZONE
      )!
      expect(land(at('20250215T090000'))).toBe(at('20250316T090000'))
    }
  )

  it('drops what a monthly one carries to a day a month does not have', () => {
    // The 28th from 28 January 2025, moved to the 31st: 28 March's
    // exclusion goes to 31 March, and 28 April's to none.
    const master = series(
      'FREQ=MONTHLY',
      '20250128T090000',
      '20250128T100000',
      ZONE,
      zoned('EXDATE', '20250328T090000'),
      zoned('EXDATE', '20250428T090000')
    )
    const [head] = whole([master], (read) =>
      shiftedStart(read, '2025-01-31', read.startTime)
    )
    expect(outcome([head]).exdates).toEqual(['20250331T090000'])
  })

  it.each([
    [
      'every day of it',
      'FREQ=DAILY;BYMONTH=3',
      '20250331T090000',
      '2025-04-01',
    ],
    [
      'a weekday of each week of it',
      'FREQ=WEEKLY;BYMONTH=3;BYDAY=MO',
      '20250331T090000',
      '2025-04-01',
    ],
    [
      'every such weekday of it',
      'FREQ=YEARLY;BYMONTH=3;BYDAY=MO',
      '20240325T090000',
      '2024-04-02',
    ],
    [
      'several days of it',
      'FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=1,15',
      '20260315T090000',
      '2026-04-15',
    ],
  ])(
    'refuses to move one naming a month, and %s, into another',
    (_, rule, start, day) => {
      const master = series(rule, start, `${start.slice(0, 9)}100000`)
      expect(moved(master, day, 540)).toBe('refused')
    }
  )

  describe('as the Android client has them', () => {
    /** "All events" of `components` moved `days` on, as its start, start, rule, exclusions and overrides. */
    const advanced = (components: Component[], days: number) => {
      const written = outcome(
        whole(components, (read) =>
          shiftedStart(read, addDays(read.start, days), read.startTime)
        )
      )
      return [written.start, written.rule, written.exdates, written.overrides]
    }

    it.each([
      [
        'FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=15',
        '20250315',
        '2025-04-15',
        'FREQ=YEARLY;BYMONTH=4;BYMONTHDAY=15',
      ],
      [
        'FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=15',
        '20250315',
        '2025-04-16',
        'FREQ=YEARLY;BYMONTH=4;BYMONTHDAY=16',
      ],
      [
        'FREQ=MONTHLY;BYMONTHDAY=15',
        '20250115',
        '2025-02-15',
        'FREQ=MONTHLY;BYMONTHDAY=15',
      ],
      [
        'FREQ=MONTHLY;BYMONTHDAY=15',
        '20250115',
        '2025-02-16',
        'FREQ=MONTHLY;BYMONTHDAY=16',
      ],
      [
        'FREQ=MONTHLY;BYMONTHDAY=-2',
        '20250130',
        '2025-01-31',
        'FREQ=MONTHLY;BYMONTHDAY=-1',
      ],
      [
        'FREQ=MONTHLY;BYMONTHDAY=-1',
        '20250131',
        '2025-02-27',
        'FREQ=MONTHLY;BYMONTHDAY=-2',
      ],
    ])('writes %s from %s moved to %s as %s', (rule, day, to, now) => {
      const master = series(rule, `${day}T100000`, `${day}T110000`)
      expect(moved(master, to, 600)).toBe(now)
    })

    it('carries each date of a series on one day a month to its month as far on', () => {
      const named = series(
        'FREQ=MONTHLY;BYMONTHDAY=15',
        '20250115T100000',
        '20250115T110000',
        ZONE,
        zoned('EXDATE', '20250215T100000')
      )
      const start = series(
        'FREQ=MONTHLY',
        '20250115T100000',
        '20250115T110000',
        ZONE,
        zoned('EXDATE', '20250215T100000')
      )
      // The last day from 31 January moved to 27 February, the day before
      // February's last: February's last is the day before March's, the 30th.
      const last = series(
        'FREQ=MONTHLY;BYMONTHDAY=-1',
        '20250131T100000',
        '20250131T110000',
        ZONE,
        zoned('EXDATE', '20250228T100000')
      )
      // Monthly from 30 January moved to the 31st: March's exclusion is the
      // 31st's, and April's override lands on no 31 April, and goes.
      const thirtieth = series(
        'FREQ=MONTHLY',
        '20250130T100000',
        '20250130T110000',
        ZONE,
        zoned('EXDATE', '20250330T100000')
      )
      const april = aside(
        '20250430T100000',
        '20250430T120000',
        '20250430T130000'
      )
      expect([
        advanced([named], 32),
        advanced([start], 32),
        advanced([last], 27),
        advanced([thirtieth, april], 1),
      ]).toEqual([
        [
          '20250216T100000',
          'FREQ=MONTHLY;BYMONTHDAY=16',
          ['20250316T100000'],
          [],
        ],
        ['20250216T100000', 'FREQ=MONTHLY', ['20250316T100000'], []],
        [
          '20250227T100000',
          'FREQ=MONTHLY;BYMONTHDAY=-2',
          ['20250330T100000'],
          [],
        ],
        ['20250131T100000', 'FREQ=MONTHLY', ['20250331T100000'], []],
      ])
      const read = componentDraft(named, 'cal1', ZONE)
      const land = landing(
        [named],
        shiftedStart(read, addDays(read.start, 32), read.startTime),
        'all',
        draftInstants(read).start,
        ZONE
      )!
      expect(land(at('20250215T100000'))).toBe(at('20250316T100000'))
    })

    it('carries the dates of a series on one day a month saved with its rule ended by the settings to the same occurrence', () => {
      // Monthly on the 15th from 15 January 2025, February's excluded, set to
      // end after twelve and moved to 16 February: its rule is the master's
      // but for its end (#293), so the exclusion goes to 16 March.
      const master = series(
        'FREQ=MONTHLY',
        '20250115T100000',
        '20250115T110000',
        ZONE,
        zoned('EXDATE', '20250215T100000')
      )
      const change = (read: EventDraft): EventDraft => ({
        ...shiftedStart(read, addDays(read.start, 32), read.startTime),
        repeat: { ...read.repeat, rule: '', ending: 'count', count: 12 },
      })
      const written = outcome(whole([master], change))
      expect([
        written.start,
        written.rule,
        written.exdates,
        written.overrides,
      ]).toEqual([
        '20250216T100000',
        'FREQ=MONTHLY;COUNT=12',
        ['20250316T100000'],
        [],
      ])
      const read = componentDraft(master, 'cal1', ZONE)
      const land = landing(
        [master],
        change(read),
        'all',
        draftInstants(read).start,
        ZONE
      )!
      expect(land(at('20250215T100000'))).toBe(at('20250316T100000'))
    })

    it('takes a date a timed series excludes a day on, across a clock change', () => {
      // Daily at 10:00 in New York from 1 March 2024, excluding the dates 10
      // March, when its clocks go forward, and 5 March; moved a day.
      const master: Component = {
        name: 'VEVENT',
        properties: [
          plain('UID', 'uid-1@mochi'),
          plain('SUMMARY', 'Stand-up'),
          zoned('DTSTART', '20240301T100000', 'America/New_York'),
          plain('DURATION', 'PT1H'),
          plain('RRULE', 'FREQ=DAILY'),
          dated('EXDATE', '20240310'),
          dated('EXDATE', '20240305'),
        ],
        components: [],
      }
      expect(advanced([master], 1)[2]).toEqual(['20240311', '20240306'])
    })

    it.each([
      [
        'on one day a month, to its month as far on',
        'FREQ=MONTHLY;BYMONTHDAY=15',
        '20250115',
        ['20250215'],
        32,
        ['20250316'],
      ],
      [
        'on its second Tuesday, to the day its rule then gives',
        'FREQ=MONTHLY;BYDAY=2TU',
        '20250114',
        ['20250211'],
        1,
        ['20250219'],
      ],
      [
        'on the 28th moved to the 31st, to none in a month without it',
        'FREQ=MONTHLY',
        '20250128',
        ['20250328', '20250428'],
        3,
        ['20250331'],
      ],
    ])(
      'takes a date a timed series %s, as its occurrence that day',
      (_, rule, day, excluded, days, now) => {
        const master = series(
          rule,
          `${day}T100000`,
          `${day}T110000`,
          ZONE,
          ...excluded.map((value) => dated('EXDATE', value))
        )
        expect(advanced([master], days)[2]).toEqual(now)
      }
    )

    it('keeps a date a timed series excludes beside a time it lists that day', () => {
      // Mondays at 10:00 from 3 March 2025, listing Wednesday the 5th at
      // 10:00 and excluding that date, moved a day.
      const master = series(
        'FREQ=WEEKLY;BYDAY=MO',
        '20250303T100000',
        '20250303T110000',
        ZONE,
        zoned('RDATE', '20250305T100000'),
        dated('EXDATE', '20250305')
      )
      const [head] = whole([master], (read) =>
        shiftedStart(read, '2025-03-04', read.startTime)
      )
      expect([outcome([head]).rdates, outcome([head]).exdates]).toEqual([
        ['20250306T100000'],
        ['20250306'],
      ])
    })

    it.each([
      [
        'FREQ=WEEKLY;INTERVAL=2;BYDAY=SA,SU',
        '20250104',
        '2025-01-05',
        'FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,MO;WKST=TU',
      ],
      [
        'FREQ=WEEKLY;INTERVAL=2;WKST=SA;BYDAY=SA,SU',
        '20250104',
        '2025-01-05',
        'FREQ=WEEKLY;INTERVAL=2;WKST=SA;BYDAY=SU,MO',
      ],
      [
        'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO;COUNT=5',
        '20250106',
        '2025-01-07',
        'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU;COUNT=5',
      ],
    ])(
      'writes the week start of %s from %s moved to %s where %s has it',
      (rule, day, to, now) => {
        const master = series(rule, `${day}T100000`, `${day}T110000`)
        expect(moved(master, to, 600)).toBe(now)
      }
    )

    it('writes the week start the settings keep last', () => {
      const repeat = ruleRepeat(
        'FREQ=WEEKLY;INTERVAL=2;BYDAY=SA,SU;WKST=SU',
        'America/New_York'
      )
      expect(
        repeatRule({ ...repeat, rule: '', interval: 3 }, 'America/New_York')
      ).toBe('FREQ=WEEKLY;INTERVAL=3;BYDAY=SU,SA;WKST=SU')
    })
  })

  describe('as the round-4 rulings have them', () => {
    const day = (name: string, value: string): Property => ({
      name,
      params: { VALUE: ['DATE'] },
      value,
    })
    /** The draft moved to the London reading `value`, YYYYMMDDTHHMMSS. */
    const to = (draft: EventDraft, value: string) =>
      shiftedStart(
        draft,
        `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`,
        Number(value.slice(9, 11)) * 60 + Number(value.slice(11, 13))
      )
    const touched = (draft: EventDraft): EventDraft => ({
      ...draft,
      repeat: { ...draft.repeat, rule: '' },
    })
    const items = (component: Component, name: string) =>
      component.properties.filter((item) => item.name === name)

    describe('an all-day series made timed (#284)', () => {
      // Daily from 5 January 2026, all day; the 8th excluded, the 9th's
      // occurrence renamed.
      const master: Component = {
        name: 'VEVENT',
        properties: [
          plain('UID', 'uid-3@mochi'),
          plain('SUMMARY', 'Holiday'),
          day('DTSTART', '20260105'),
          day('DTEND', '20260106'),
          plain('RRULE', 'FREQ=DAILY'),
          day('EXDATE', '20260108'),
        ],
        components: [],
      }
      const renamed: Component = {
        name: 'VEVENT',
        properties: [
          plain('UID', 'uid-3@mochi'),
          plain('SUMMARY', 'Holiday, renamed'),
          day('RECURRENCE-ID', '20260109'),
          day('DTSTART', '20260109'),
          day('DTEND', '20260110'),
        ],
        components: [],
      }
      const timed = (draft: EventDraft): EventDraft => ({
        ...draft,
        allday: false,
        startTime: 540,
        finish: draft.start,
        finishTime: 600,
      })

      it('starts at the time set, saved from a later occurrence', () => {
        const start = propertyInstant(day('DTSTART', '20260107'), ZONE)!.seconds
        const opened = openedDraft([master], start, 'cal1', ZONE, true)!
        const written = savedComponents(
          [master],
          timed(opened),
          'all',
          start,
          ZONE
        )
        expect(property(written[0], 'DTSTART')).toEqual(
          zoned('DTSTART', '20260105T090000')
        )
      })

      it('keeps its exclusion and its override at the time set', () => {
        const written = whole([master, renamed], timed)
        expect([
          property(written[0], 'DTSTART'),
          items(written[0], 'EXDATE'),
          property(written[1], 'RECURRENCE-ID'),
        ]).toEqual([
          zoned('DTSTART', '20260105T090000'),
          [zoned('EXDATE', '20260108T090000')],
          zoned('RECURRENCE-ID', '20260109T090000'),
        ])
      })
    })

    describe('a series at seconds past the minute (#285)', () => {
      it.each([
        [
          'an exclusion',
          'FREQ=DAILY',
          'EXDATE',
          '20260107T090030',
          '20260107T100030',
        ],
        [
          'a listed date',
          'FREQ=WEEKLY;BYDAY=MO',
          'RDATE',
          '20260108T090030',
          '20260108T100030',
        ],
      ])(
        'keeps the seconds of %s moved an hour',
        (_, rule, name, value, now) => {
          const master = series(
            rule,
            '20260105T090030',
            '20260105T100030',
            ZONE,
            zoned(name, value)
          )
          const [head] = whole([master], (read) => to(read, '20260105T100000'))
          expect([
            propertyValue(head, 'DTSTART'),
            items(head, name).map((item) => item.value),
          ]).toEqual(['20260105T100030', [now]])
        }
      )

      it('keeps the seconds of an exclusion "This and following" carries', () => {
        const master = series(
          'FREQ=DAILY',
          '20260105T090030',
          '20260105T100030',
          ZONE,
          zoned('EXDATE', '20260110T090030')
        )
        const split = onward([master], '20260108T090030', (draft) =>
          to(draft, '20260108T100000')
        )
        expect([
          propertyValue(split.after[0], 'DTSTART'),
          outcome(split.after).exdates,
        ]).toEqual(['20260108T100030', ['20260110T100030']])
      })

      it('names the occurrence an override replaces at its seconds', () => {
        const master = series(
          'FREQ=DAILY',
          '20260105T090030',
          '20260105T100030'
        )
        const late = aside(
          '20260107T090030',
          '20260107T110030',
          '20260107T120030'
        )
        const written = whole([master, late], (read) =>
          to(read, '20260105T100000')
        )
        expect(outcome(written).overrides).toEqual([
          '20260107T100030@20260107T120030',
        ])
      })
    })

    describe('several days of the month (#286)', () => {
      it.each([
        [
          'to the same days',
          'FREQ=MONTHLY;BYMONTHDAY=10,20',
          '20260110',
          '20260220',
          '20260210T090000',
          'FREQ=MONTHLY;BYMONTHDAY=10,20',
          '20260320T090000',
        ],
        [
          'a day on',
          'FREQ=MONTHLY;BYMONTHDAY=10,20',
          '20260110',
          '20260220',
          '20260211T090000',
          'FREQ=MONTHLY;BYMONTHDAY=11,21',
          '20260321T090000',
        ],
        [
          'one counted from the end',
          'FREQ=MONTHLY;BYMONTHDAY=10,-1',
          '20250110',
          '20250228',
          '20250310T090000',
          'FREQ=MONTHLY;BYMONTHDAY=10,-1',
          '20250430T090000',
        ],
      ])(
        'carries an exclusion to the same occurrence, moved %s',
        (_, rule, start, excluded, value, written, now) => {
          const master = series(
            rule,
            `${start}T090000`,
            `${start}T100000`,
            ZONE,
            zoned('EXDATE', `${excluded}T090000`)
          )
          const [head] = whole([master], (read) => to(read, value))
          expect([
            propertyValue(head, 'RRULE'),
            outcome([head]).exdates,
          ]).toEqual([written, [now]])
        }
      )

      it('carries an override to the same occurrence', () => {
        const master = series(
          'FREQ=MONTHLY;BYMONTHDAY=10,20',
          '20260110T090000',
          '20260110T100000'
        )
        const late = aside(
          '20260220T090000',
          '20260220T150000',
          '20260220T160000'
        )
        const written = whole([master, late], (read) =>
          to(read, '20260210T090000')
        )
        expect(outcome(written).overrides).toEqual([
          '20260320T090000@20260320T150000',
        ])
      })

      it('refuses to move one naming weekdays beside days of the month into another month', () => {
        // Friday the 13th from 13 September 2024, moved to 13 December.
        const master = series(
          'FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13',
          '20240913T100000',
          '20240913T110000'
        )
        expect(moved(master, '2024-12-13', 600)).toBe('refused')
      })
    })

    describe('a start with seconds its end does not have (#287)', () => {
      // 09:00:30 to 10:00:00, 59.5 minutes.
      const event: Component = {
        name: 'VEVENT',
        properties: [
          plain('UID', 'uid-2@mochi'),
          plain('SUMMARY', 'Call'),
          zoned('DTSTART', '20260105T090030'),
          zoned('DTEND', '20260105T100000'),
        ],
        components: [],
      }
      const read = componentDraft(event, 'cal1', ZONE)
      const length = (draft: EventDraft) =>
        draftInstants(draft).finish - draftInstants(draft).start

      it('keeps its length when its start is changed', () => {
        const moved = to(read, '20260105T110000')
        const written = draftComponent(moved, event)
        expect([
          length(moved),
          propertyValue(written, 'DTSTART'),
          propertyValue(written, 'DTEND'),
        ]).toEqual([3570, '20260105T110030', '20260105T120000'])
      })

      it('keeps its length dragged', () => {
        expect(
          length(droppedDraft(read, read, at('20260105T110000'), 3570))
        ).toBe(3570)
      })

      it('keeps its length dropped alone', () => {
        const start = at('20260105T110000')
        expect(length(spannedDraft(read, start, start + 3570))).toBe(3570)
      })
    })

    describe('a week start on a move back (#289)', () => {
      it.each([
        [
          'no weekday crossing it',
          'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH',
          '20241022',
          '2024-10-21',
          'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE',
        ],
        [
          'its first weekday crossing it',
          'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO',
          '20241021',
          '2024-10-20',
          'FREQ=WEEKLY;INTERVAL=2;BYDAY=SU;WKST=SU',
        ],
        [
          'a weekday crossing the one it names',
          'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU;WKST=SU',
          '20241022',
          '2024-10-19',
          'FREQ=WEEKLY;INTERVAL=2;BYDAY=SA;WKST=TH',
        ],
      ])('moves it %s', (_, rule, start, day, now) => {
        const master = series(rule, `${start}T100000`, `${start}T110000`)
        expect(moved(master, day, 600)).toBe(now)
      })

      it('keeps it where no weekday the settings name crosses it', () => {
        const master = series(
          'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH',
          '20241022T100000',
          '20241022T110000'
        )
        const [head] = whole([master], (read) =>
          touched(to(read, '20241021T100000'))
        )
        expect(propertyValue(head, 'RRULE')).toBe(
          'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE'
        )
      })
    })

    it('moves a plain daily rule written with an empty part past midnight (#290)', () => {
      const master = series(
        'FREQ=DAILY;BYHOUR=9,23;',
        '20260105T090000',
        '20260105T093000'
      )
      expect(moved(master, '2026-01-05', 660)).toBe('FREQ=DAILY;BYHOUR=1,11;')
    })

    // Each start a day counted from the end, which moves (#342).
    it.each([
      [
        'FREQ=MONTHLY;BYMONTHDAY=29,-5',
        '20260127',
        '2026-04-27',
        'FREQ=MONTHLY;BYMONTHDAY=29,-4',
      ],
      [
        'FREQ=MONTHLY;BYMONTHDAY=30,-2',
        '20250227',
        '2025-03-27',
        'FREQ=MONTHLY;BYMONTHDAY=30,-5',
      ],
    ])(
      'checks only the days of the month a move changes: %s from %s to %s (#291)',
      (rule, start, day, now) => {
        const master = series(rule, `${start}T100000`, `${start}T110000`)
        expect(moved(master, day, 600)).toBe(now)
      }
    )

    it.each([
      [
        'FREQ=DAILY;BYHOUR=12,00',
        '20260105T000000',
        720,
        'FREQ=DAILY;BYHOUR=0,12',
      ],
      [
        'FREQ=HOURLY;BYMINUTE=30,0',
        '20241021T090000',
        570,
        'FREQ=HOURLY;BYMINUTE=0,30',
      ],
    ])(
      'writes %s moved onto its own times sorted (#292)',
      (rule, start, minutes, now) => {
        const master = series(rule, start, start)
        expect(
          moved(
            master,
            `${start.slice(0, 4)}-${start.slice(4, 6)}-${start.slice(6, 8)}`,
            minutes
          )
        ).toBe(now)
      }
    )

    it('takes what a series carries to the same occurrence where touched settings write its rule (#293)', () => {
      // Monthly from 15 January 2025, February's excluded, April's moved to
      // the 17th at 12:00; its settings touched, moved to 16 February.
      const master = series(
        'FREQ=MONTHLY',
        '20250115T100000',
        '20250115T110000',
        ZONE,
        zoned('EXDATE', '20250215T100000')
      )
      const late = aside(
        '20250415T100000',
        '20250417T120000',
        '20250417T130000'
      )
      const written = outcome(
        whole([master, late], (read) => touched(to(read, '20250216T100000')))
      )
      expect([written.exdates, written.overrides]).toEqual([
        ['20250316T100000'],
        ['20250516T100000@20250518T120000'],
      ])
    })

    describe('a save that does not move (#300)', () => {
      it.each([['FREQ=DAILY;BYHOUR=x'], ['FREQ=DAILY;BYHOUR=9,']])(
        'writes %s as read',
        (rule) => {
          const master = series(rule, '20241021T090000', '20241021T100000')
          const [head] = whole([master], (read) => ({
            ...read,
            title: 'Standup, renamed',
          }))
          const read = componentDraft(master, 'cal1', ZONE)
          const copy = formCopy(
            read,
            [master],
            draftInstants(read).start,
            ZONE,
            'all',
            true
          )
          expect([
            propertyValue(head, 'RRULE'),
            repeatRule(copy.repeat, ZONE),
          ]).toEqual([rule, rule])
        }
      )
    })

    describe('a later occurrence moved into another month (#301)', () => {
      const monthly = series(
        'FREQ=MONTHLY',
        '20250115T100000',
        '20250115T110000',
        ZONE,
        zoned('EXDATE', '20250415T100000')
      )

      it('moves the series by months from the editor, and goes on there', () => {
        const start = at('20250215T100000')
        const opened = openedDraft([monthly], start, 'cal1', ZONE, true)!
        const form = to(opened, '20250316T100000')
        const written = outcome(
          savedComponents([monthly], form, 'all', start, ZONE)
        )
        const saved = savedDraft([monthly], form, start, ZONE)
        expect([
          written.start,
          written.exdates,
          saved.start,
          saved.startTime,
        ]).toEqual(['20250216T100000', ['20250516T100000'], '2025-03-16', 600])
      })

      describe('onto a day its own month does not have', () => {
        // Monthly from 31 January 2025, May's excluded; March's, the 31st,
        // set to 30 April: February has no 30th, so the series starts on
        // 30 March, and May's exclusion goes to 30 June.
        const last = series(
          'FREQ=MONTHLY',
          '20250131T100000',
          '20250131T110000',
          ZONE,
          zoned('EXDATE', '20250531T100000')
        )
        const start = at('20250331T100000')

        it('starts the series on that day in the first month on that has it', () => {
          const opened = openedDraft([last], start, 'cal1', ZONE, true)!
          const form = to(opened, '20250430T100000')
          const written = outcome(
            savedComponents([last], form, 'all', start, ZONE)
          )
          const saved = savedDraft([last], form, start, ZONE)
          expect([
            written.start,
            written.rule,
            written.exdates,
            saved.start,
          ]).toEqual([
            '20250330T100000',
            'FREQ=MONTHLY',
            ['20250630T100000'],
            '2025-04-30',
          ])
        })

        it('so too dragged, by the time or by the day', () => {
          const read = componentDraft(last, 'cal1', ZONE)
          const opened = openedDraft([last], start, 'cal1', ZONE, true)!
          const dragged = droppedDraft(
            read,
            opened,
            at('20250430T100000'),
            3600
          )
          const moved = carriedDraft(read, '2025-03-31', '2025-04-30')
          expect(
            [dragged, moved].map((draft) => {
              const written = outcome(
                editedComponents(
                  [last],
                  draft,
                  'all',
                  draftInstants(read).start,
                  ZONE
                )
              )
              return [written.start, written.exdates]
            })
          ).toEqual([
            ['20250330T100000', ['20250630T100000']],
            ['20250330T100000', ['20250630T100000']],
          ])
        })

        it('so too a series of whole days', () => {
          const whole: Component = {
            name: 'VEVENT',
            properties: [
              plain('UID', 'uid-1@mochi'),
              plain('SUMMARY', 'Holiday'),
              day('DTSTART', '20250131'),
              day('DTEND', '20250201'),
              plain('RRULE', 'FREQ=MONTHLY'),
              day('EXDATE', '20250531'),
            ],
            components: [],
          }
          const opens = propertyInstant(
            day('DTSTART', '20250331'),
            ZONE
          )!.seconds
          const opened = openedDraft([whole], opens, 'cal1', ZONE, true)!
          const written = outcome(
            savedComponents(
              [whole],
              { ...opened, start: '2025-04-30', finish: '2025-04-30' },
              'all',
              opens,
              ZONE
            )
          )
          expect([written.start, written.exdates]).toEqual([
            '20250330',
            ['20250630'],
          ])
        })

        it('keeps to the months an interval gives', () => {
          // Every other month from 31 January 2025: January, March, May.
          const other = series(
            'FREQ=MONTHLY;INTERVAL=2',
            '20250131T100000',
            '20250131T110000'
          )
          const opened = openedDraft([other], start, 'cal1', ZONE, true)!
          const written = savedComponents(
            [other],
            to(opened, '20250430T100000'),
            'all',
            start,
            ZONE
          )
          expect(propertyValue(written[0], 'DTSTART')).toBe('20250430T100000')
        })

        it('starts an ordinal series on that weekday in the first month on that has it', () => {
          // The second Tuesday from 14 January 2025; September's, the 9th, set
          // to the 30th, the fifth: January, February and March have no fifth
          // Tuesday, April's is the 29th.
          const master = series(
            'FREQ=MONTHLY;BYDAY=2TU',
            '20250114T100000',
            '20250114T110000'
          )
          const ninth = at('20250909T100000')
          const opened = openedDraft([master], ninth, 'cal1', ZONE, true)!
          const form = to(opened, '20250930T100000')
          const written = savedComponents([master], form, 'all', ninth, ZONE)
          expect([
            propertyValue(written[0], 'DTSTART'),
            propertyValue(written[0], 'RRULE'),
            savedDraft([master], form, ninth, ZONE).start,
          ]).toEqual([
            '20250429T100000',
            'FREQ=MONTHLY;BYDAY=5TU',
            '2025-09-30',
          ])
        })
      })

      it('moves a series of whole days by months from the editor', () => {
        const master: Component = {
          name: 'VEVENT',
          properties: [
            plain('UID', 'uid-1@mochi'),
            plain('SUMMARY', 'Holiday'),
            day('DTSTART', '20250115'),
            day('DTEND', '20250116'),
            plain('RRULE', 'FREQ=MONTHLY'),
          ],
          components: [],
        }
        const start = propertyInstant(day('DTSTART', '20250215'), ZONE)!.seconds
        const opened = openedDraft([master], start, 'cal1', ZONE, true)!
        const written = savedComponents(
          [master],
          { ...opened, start: '2025-03-16', finish: '2025-03-16' },
          'all',
          start,
          ZONE
        )
        expect(propertyValue(written[0], 'DTSTART')).toBe('20250216')
      })

      it('moves the series by months dragged', () => {
        const read = componentDraft(monthly, 'cal1', ZONE)
        const start = at('20250215T100000')
        const opened = openedDraft([monthly], start, 'cal1', ZONE, true)!
        const dragged = droppedDraft(read, opened, at('20250316T100000'), 3600)
        expect([dragged.start, dragged.startTime]).toEqual(['2025-02-16', 600])
      })

      it.each([
        ['within its month', '20250219T100000', '20250115T100000'],
        ['into the next', '20250319T100000', '20250219T100000'],
      ])("moves an ordinal series to its rule's day %s", (_, value, now) => {
        // The second Tuesday from 14 January 2025, February's, the 11th,
        // moved to a third Wednesday.
        const master = series(
          'FREQ=MONTHLY;BYDAY=2TU',
          '20250114T100000',
          '20250114T110000'
        )
        const start = at('20250211T100000')
        const opened = openedDraft([master], start, 'cal1', ZONE, true)!
        const written = savedComponents(
          [master],
          to(opened, value),
          'all',
          start,
          ZONE
        )
        expect([
          propertyValue(written[0], 'DTSTART'),
          propertyValue(written[0], 'RRULE'),
        ]).toEqual([now, 'FREQ=MONTHLY;BYDAY=3WE'])
      })
    })

    describe('the next occurrence a series has after an instant (#274)', () => {
      const daily = (rule: string) =>
        series(
          rule,
          '20250301T100000',
          '20250301T110000',
          ZONE,
          zoned('EXDATE', '20250303T100000')
        )

      it.each([
        ['after an exclusion', 'FREQ=DAILY', '20250304T100000'],
        [
          'none, past its end',
          'FREQ=DAILY;UNTIL=20250302T235959Z',
          '20250301T100000',
        ],
        ['none, its count spent', 'FREQ=DAILY;COUNT=2', '20250301T100000'],
      ])('is the next given, %s, or its start', (_, rule, now) => {
        expect(following(daily(rule), at('20250302T100000'), ZONE, ZONE)).toBe(
          at(now)
        )
      })

      it('is the next a fifth weekday falls on', () => {
        // The fifth Friday from 29 May 2026, after 26 November: November has
        // four, December four, and January 2027's fifth is the 29th.
        const master = series(
          'FREQ=MONTHLY;BYDAY=5FR',
          '20260529T100000',
          '20260529T110000'
        )
        expect(following(master, at('20261126T100000'), ZONE, ZONE)).toBe(
          at('20270129T100000')
        )
      })
    })

    it.each([
      ['hourly', 'FREQ=HOURLY;UNTIL=20241022T120000Z', '20241021T113000'],
      [
        'every other hour',
        'FREQ=HOURLY;INTERVAL=2;COUNT=20',
        '20241021T103000',
      ],
    ])(
      'refuses to cut an %s series at a date listed between its steps (#303)',
      (_, rule, listed) => {
        const master = series(
          rule,
          '20241021T090000',
          '20241021T091000',
          ZONE,
          zoned('RDATE', listed),
          zoned('EXDATE', '20241021T140000')
        )
        expect(() =>
          onward([master], listed, (draft) => movedDraft(draft, 3600))
        ).toThrow(Unmovable)
      }
    )

    it('writes what a series made all day carries as the days they land on (#305)', () => {
      const master = series(
        'FREQ=MONTHLY;BYMONTHDAY=15;COUNT=10',
        '20250115T100000',
        '20250115T110000',
        ZONE,
        zoned('EXDATE', '20250315T100000')
      )
      const late = aside(
        '20250515T100000',
        '20250515T120000',
        '20250515T130000'
      )
      const written = whole([master, late], (read) => ({
        ...read,
        allday: true,
        start: '2025-02-16',
        finish: '2025-02-16',
      }))
      expect([
        items(written[0], 'EXDATE'),
        property(written[1], 'RECURRENCE-ID'),
      ]).toEqual([
        [day('EXDATE', '20250416')],
        day('RECURRENCE-ID', '20250616'),
      ])
    })

    it('writes each weekday once where ordinal weekdays are set to weekly (#306)', () => {
      const master = series(
        'FREQ=MONTHLY;BYDAY=1MO,3MO',
        '20241007T100000',
        '20241007T110000'
      )
      const [head] = whole([master], (read) => ({
        ...to(read, '20241008T100000'),
        repeat: { ...read.repeat, rule: '', frequency: 'weekly' },
      }))
      expect([
        ruleRepeat('FREQ=MONTHLY;BYDAY=1MO,3MO', ZONE).weekdays,
        propertyValue(head, 'RRULE'),
      ]).toEqual([[1], 'FREQ=WEEKLY;BYDAY=TU'])
    })
  })

  describe('as the round-5 rulings have them', () => {
    const YORK = 'America/New_York'
    const day = (name: string, value: string): Property => ({
      name,
      params: { VALUE: ['DATE'] },
      value,
    })
    /** The draft moved to the London reading `value`, YYYYMMDDTHHMMSS. */
    const to = (draft: EventDraft, value: string) =>
      shiftedStart(
        draft,
        `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`,
        Number(value.slice(9, 11)) * 60 + Number(value.slice(11, 13))
      )
    const titled = (draft: EventDraft): EventDraft => ({
      ...draft,
      title: 'Standup, renamed',
    })
    const items = (component: Component, name: string) =>
      component.properties.filter((item) => item.name === name)
    /** "All events" saved from the editor opened on the occurrence at `value`. */
    const later = (
      components: Component[],
      value: string,
      change: (draft: EventDraft) => EventDraft,
      zone = ZONE
    ) => {
      const start = at(value, zone)
      const opened = openedDraft(components, start, 'cal1', ZONE, true)!
      return {
        written: savedComponents(
          components,
          change(opened),
          'all',
          start,
          ZONE
        ),
        saved: savedDraft(components, change(opened), start, ZONE),
      }
    }
    const refused = (run: () => unknown) => {
      try {
        run()
        return false
      } catch (error) {
        if (error instanceof Unmovable) return true
        throw error
      }
    }
    const allday = (draft: EventDraft): EventDraft => ({
      ...draft,
      allday: true,
      finish: draft.start,
    })

    describe('a series in a zone west of the user made all day (#315)', () => {
      // Daily at 09:00 in New York from Monday 5 January 2026, opened in
      // London on Wednesday's and made all day there.
      const daily = series(
        'FREQ=DAILY',
        '20260105T090000',
        '20260105T100000',
        YORK
      )

      it('starts on its first day, and goes on at the day opened', () => {
        const { written, saved } = later(
          [daily],
          '20260107T090000',
          allday,
          YORK
        )
        expect([propertyValue(written[0], 'DTSTART'), saved.start]).toEqual([
          '20260105',
          '2026-01-07',
        ])
      })

      it('keeps a weekly one on its weekday', () => {
        const weekly = series(
          'FREQ=WEEKLY;BYDAY=MO',
          '20260105T090000',
          '20260105T100000',
          YORK
        )
        const { written } = later([weekly], '20260112T090000', allday, YORK)
        expect([
          propertyValue(written[0], 'DTSTART'),
          propertyValue(written[0], 'RRULE'),
        ]).toEqual(['20260105', 'FREQ=WEEKLY;BYDAY=MO'])
      })

      it('copies it from its first day', () => {
        const start = at('20260107T090000', YORK)
        const opened = openedDraft([daily], start, 'cal1', ZONE, true)!
        expect(
          formCopy(allday(opened), [daily], start, ZONE, 'all', true).start
        ).toBe('2026-01-05')
      })

      it('keeps one written in UTC on its day for a user in Berlin', () => {
        const BERLIN = 'Europe/Berlin'
        const master: Component = {
          name: 'VEVENT',
          properties: [
            plain('UID', 'uid-1@mochi'),
            plain('SUMMARY', 'Standup'),
            plain('DTSTART', '20260105T090000Z'),
            plain('DTEND', '20260105T100000Z'),
            plain('RRULE', 'FREQ=DAILY'),
          ],
          components: [],
        }
        const start = Date.parse('2026-01-07T09:00:00Z') / 1000
        const opened = openedDraft([master], start, 'cal1', BERLIN, true)!
        const written = savedComponents(
          [master],
          allday(opened),
          'all',
          start,
          BERLIN
        )
        expect(propertyValue(written[0], 'DTSTART')).toBe('20260105')
      })
    })

    describe('a series in a zone east of the user made all day', () => {
      // Daily at 09:00 in Tokyo from Monday 5 January 2026, midnight in
      // London, opened there on Wednesday's and made all day with the
      // editor's switch.
      const TOKYO = 'Asia/Tokyo'
      const daily = series(
        'FREQ=DAILY',
        '20260105T090000',
        '20260105T100000',
        TOKYO
      )
      const start = at('20260107T090000', TOKYO)
      const made = (draft: EventDraft) => alldayDraft(draft, true, ZONE)
      const midnight = timestampAt('2026-01-07', 0, ZONE)

      it("names the occurrence at the user's midnight of its day", () => {
        const opened = made(openedDraft([daily], start, 'cal1', ZONE, true)!)
        expect([savedStart(opened, 'one'), savedStart(opened, 'all')]).toEqual(
          [midnight, midnight]
        )
      })

      it('goes on at that day, which "This event" then names', () => {
        const { written, saved } = later(
          [daily],
          '20260107T090000',
          made,
          TOKYO
        )
        expect([propertyValue(written[0], 'DTSTART'), saved.start]).toEqual([
          '20260105',
          '2026-01-07',
        ])
        const moved = savedStart(saved, 'all')
        expect(moved).toBe(midnight)
        const once = editedComponents(
          written,
          { ...saved, title: 'Once' },
          'one',
          moved,
          ZONE
        )
        expect(propertyValue(once[1], 'RECURRENCE-ID')).toBe('20260107')
      })

      it('keeps one written in UTC on its day for a user in New York', () => {
        const master: Component = {
          name: 'VEVENT',
          properties: [
            plain('UID', 'uid-1@mochi'),
            plain('SUMMARY', 'Standup'),
            plain('DTSTART', '20260105T150000Z'),
            plain('DTEND', '20260105T160000Z'),
            plain('RRULE', 'FREQ=DAILY'),
          ],
          components: [],
        }
        const opened = openedDraft(
          [master],
          Date.parse('2026-01-07T15:00:00Z') / 1000,
          'cal1',
          YORK,
          true
        )!
        expect(savedStart(alldayDraft(opened, true, YORK), 'one')).toBe(
          timestampAt('2026-01-07', 0, YORK)
        )
      })

      it('takes back its zones and times when made timed again', () => {
        const opened = openedDraft([daily], start, 'cal1', ZONE, true)!
        expect(
          alldayDraft(made(opened), false, ZONE, opened.zone)
        ).toEqual(opened)
      })
    })

    describe('a series started on the moved occurrence itself (#319)', () => {
      it('carries what it excludes as its occurrences move', () => {
        // Every other month from 31 January 2025, July's excluded; March's
        // set to 30 April, where the series now starts.
        const master = series(
          'FREQ=MONTHLY;INTERVAL=2',
          '20250131T100000',
          '20250131T110000',
          ZONE,
          zoned('EXDATE', '20250731T100000')
        )
        const { written, saved } = later([master], '20250331T100000', (d) =>
          to(d, '20250430T100000')
        )
        expect([
          outcome(written).start,
          outcome(written).exdates,
          saved.start,
        ]).toEqual(['20250430T100000', ['20250830T100000'], '2025-04-30'])
      })

      it('drops what lands on no day of a year', () => {
        // Yearly from 31 January 2025, 2029's excluded; 2027's set to 29
        // February 2028: 2030 has no 29 February.
        const master = series(
          'FREQ=YEARLY',
          '20250131T100000',
          '20250131T110000',
          ZONE,
          zoned('EXDATE', '20290131T100000')
        )
        const { written } = later([master], '20270131T100000', (d) =>
          to(d, '20280229T100000')
        )
        expect([outcome(written).start, outcome(written).exdates]).toEqual([
          '20280229T100000',
          [],
        ])
      })
    })

    describe('a series at midnight changed to or from whole days on its day (#311)', () => {
      const midnight = (excluded: string) =>
        series(
          'FREQ=DAILY',
          '20260105T000000',
          '20260105T010000',
          ZONE,
          zoned('EXDATE', excluded)
        )
      const renamed = aside(
        '20260108T000000',
        '20260108T000000',
        '20260108T010000'
      )

      it('writes what it carries as days, the override at its own time', () => {
        const { written } = later(
          [midnight('20260107T000000'), renamed],
          '20260106T000000',
          allday
        )
        expect([
          propertyValue(written[0], 'DTSTART'),
          items(written[0], 'EXDATE'),
          property(written[1], 'RECURRENCE-ID'),
          property(written[1], 'DTSTART'),
        ]).toEqual([
          '20260105',
          [day('EXDATE', '20260107')],
          day('RECURRENCE-ID', '20260108'),
          zoned('DTSTART', '20260108T000000'),
        ])
      })

      it('writes what "This and following" carries as days', () => {
        const split = onward(
          [midnight('20260109T000000'), renamed],
          '20260107T000000',
          allday
        )
        expect([
          propertyValue(split.after[0], 'DTSTART'),
          items(split.after[0], 'EXDATE'),
          property(split.after[1], 'RECURRENCE-ID'),
        ]).toEqual([
          '20260107',
          [day('EXDATE', '20260109')],
          day('RECURRENCE-ID', '20260108'),
        ])
      })

      it('writes what a series of whole days carries as times, made timed at midnight', () => {
        const whole: Component = {
          name: 'VEVENT',
          properties: [
            plain('UID', 'uid-3@mochi'),
            plain('SUMMARY', 'Holiday'),
            day('DTSTART', '20260105'),
            day('DTEND', '20260106'),
            plain('RRULE', 'FREQ=DAILY'),
            day('EXDATE', '20260108'),
          ],
          components: [],
        }
        const away: Component = {
          name: 'VEVENT',
          properties: [
            plain('UID', 'uid-3@mochi'),
            plain('SUMMARY', 'Holiday, renamed'),
            day('RECURRENCE-ID', '20260109'),
            day('DTSTART', '20260109'),
            day('DTEND', '20260110'),
          ],
          components: [],
        }
        const read = componentDraft(whole, 'cal1', ZONE)
        const written = editedComponents(
          [whole, away],
          {
            ...read,
            allday: false,
            startTime: 0,
            finish: read.start,
            finishTime: 60,
          },
          'all',
          draftInstants(read).start,
          ZONE
        )
        expect([
          property(written[0], 'DTSTART'),
          items(written[0], 'EXDATE'),
          property(written[1], 'RECURRENCE-ID'),
          property(written[1], 'DTSTART'),
        ]).toEqual([
          zoned('DTSTART', '20260105T000000'),
          [zoned('EXDATE', '20260108T000000')],
          zoned('RECURRENCE-ID', '20260109T000000'),
          day('DTSTART', '20260109'),
        ])
      })
    })

    it('splits an hourly series at a date it lists between its steps where the settings write another rule (#313)', () => {
      const master = series(
        'FREQ=HOURLY',
        '20241021T090000',
        '20241021T091000',
        ZONE,
        zoned('RDATE', '20241021T103000')
      )
      const split = onward([master], '20241021T103000', (draft) => ({
        ...draft,
        repeat: { ...draft.repeat, rule: '', frequency: 'daily' },
      }))
      expect(propertyValue(split.after[0], 'RRULE')).toBe('FREQ=DAILY')
    })

    it.each([
      [
        'an ordinal one',
        'FREQ=MONTHLY;BYMONTH=9;BYDAY=2TU',
        '20240910T090000',
        '20260908T090000',
        '20260929T090000',
        ['20250930T090000', 'FREQ=MONTHLY;BYMONTH=9;BYDAY=5TU'],
      ],
      [
        "one on its start's day",
        'FREQ=MONTHLY;BYMONTH=2',
        '20250228T090000',
        '20280228T090000',
        '20280229T090000',
        ['20280229T090000', 'FREQ=MONTHLY;BYMONTH=2'],
      ],
    ])(
      'starts %s naming its month in the first such month on that has its day (#316)',
      (_, rule, start, opened, moved, now) => {
        const master = series(rule, start, `${start.slice(0, 9)}100000`)
        const { written } = later([master], opened, (d) => to(d, moved))
        expect([
          propertyValue(written[0], 'DTSTART'),
          propertyValue(written[0], 'RRULE'),
        ]).toEqual(now)
      }
    )

    describe('the next occurrence after an instant (#318, #332, #333)', () => {
      it.each([
        [
          'a date it lists, before the next its rule gives',
          series(
            'FREQ=MONTHLY;BYDAY=5FR',
            '20260529T100000',
            '20260529T110000',
            ZONE,
            zoned('RDATE', '20261201T100000')
          ),
          '20261126T100000',
          '20261201T100000',
        ],
        [
          'seven years on',
          series(
            'FREQ=YEARLY;INTERVAL=7',
            '20200101T100000',
            '20200101T110000'
          ),
          '20200102T100000',
          '20270101T100000',
        ],
        [
          'six years on, a year with 53 Mondays',
          series(
            'FREQ=YEARLY;BYDAY=53MO',
            '20181231T100000',
            '20181231T110000'
          ),
          '20190101T100000',
          '20241230T100000',
        ],
        [
          'twelve years on',
          series(
            'FREQ=YEARLY;INTERVAL=12',
            '20200101T100000',
            '20200101T110000'
          ),
          '20200102T100000',
          '20320101T100000',
        ],
        [
          'at another hour it gives that day',
          series(
            'FREQ=DAILY;BYHOUR=10,15',
            '20241021T100000',
            '20241021T110000'
          ),
          '20241021T110000',
          '20241021T150000',
        ],
        [
          'the next hour',
          series('FREQ=HOURLY', '20241021T090000', '20241021T091000'),
          '20241021T100000',
          '20241021T110000',
        ],
        [
          'the next its rule gives after a start it does not',
          series(
            'FREQ=WEEKLY;BYDAY=MO,WE',
            '20241022T100000',
            '20241022T110000'
          ),
          '20241022T110000',
          '20241023T100000',
        ],
      ])('is %s', (_, master, after, now) => {
        expect(following(master, at(after), ZONE, ZONE)).toBe(at(now))
      })
    })

    it.each([
      ['FREQ=DAILY;BYHOUR=9', 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0'],
      ['FREQ=DAILY;BYHOUR=17,9', 'FREQ=DAILY;BYHOUR=9,17;BYMINUTE=0'],
    ])(
      'names the minute of %s cut at a date listed at another, its title changed (#320)',
      (rule, now) => {
        const master = series(
          rule,
          '20241020T090000',
          '20241020T100000',
          ZONE,
          zoned('RDATE', '20241024T093000')
        )
        const split = onward([master], '20241024T093000', titled)
        expect(propertyValue(split.after[0], 'RRULE')).toBe(now)
      }
    )

    describe('a series moved by a date it lists, which its rule does not give (#321)', () => {
      // Monthly from 15 January 2025, listing 20 February, which is set to
      // 22 March: as many days on, 30.
      const master = series(
        'FREQ=MONTHLY',
        '20250115T100000',
        '20250115T110000',
        ZONE,
        zoned('RDATE', '20250220T100000')
      )

      it('moves by as many days, from the editor, and goes on there', () => {
        const { written, saved } = later([master], '20250220T100000', (d) =>
          to(d, '20250322T100000')
        )
        expect([
          outcome(written).start,
          outcome(written).rdates,
          saved.start,
        ]).toEqual(['20250214T100000', ['20250322T100000'], '2025-03-22'])
      })

      it('moves by as many days dragged, by the time or by the day', () => {
        const read = componentDraft(master, 'cal1', ZONE)
        const start = at('20250220T100000')
        const opened = openedDraft([master], start, 'cal1', ZONE, true)!
        expect([
          droppedDraft(read, opened, at('20250322T100000'), 3600).start,
          carriedDraft(read, '2025-02-20', '2025-03-22').start,
        ]).toEqual(['2025-02-14', '2025-02-14'])
      })
    })

    it('moves a series by months from the editor opened on an override, judged on its occurrence (#322)', () => {
      // Monthly at 10:00 from 15 January 2025; February's shown on the 17th
      // at 12:00, opened and set to 18 March at 12:00: the series lands
      // where the form puts the 15th's occurrence, the 18th at 12:00 from 18
      // February, and the override goes with the form.
      const master = series(
        'FREQ=MONTHLY',
        '20250115T100000',
        '20250115T110000'
      )
      const moved = aside(
        '20250215T100000',
        '20250217T120000',
        '20250217T130000'
      )
      const { written, saved } = later(
        [master, moved],
        '20250215T100000',
        (d) => to(d, '20250318T120000')
      )
      expect([
        outcome(written).start,
        outcome(written).overrides,
        saved.start,
        saved.startTime,
      ]).toEqual(['20250218T120000', [], '2025-03-18', 720])
    })

    it('splits an hourly series on Mondays at a date it lists on a Tuesday hour (#324)', () => {
      const master = series(
        'FREQ=HOURLY;BYDAY=MO',
        '20241021T090000',
        '20241021T091000',
        ZONE,
        zoned('RDATE', '20241022T100000')
      )
      expect(
        propertyValue(
          onward([master], '20241022T100000', titled).after[0],
          'DTSTART'
        )
      ).toBe('20241022T100000')
    })

    describe('a rule that does not read (#325)', () => {
      it.each([
        ['FREQ=WEEKLY; BYDAY=MO'],
        ['FREQ=DAILY; ;BYHOUR=9'],
        ['FREQ=FOO'],
        ['FREQ=FOO;BYMONTHDAY=21'],
      ])('refuses to move %s', (rule) => {
        const master = series(rule, '20241021T090000', '20241021T100000')
        expect(
          refused(() => whole([master], (read) => to(read, '20241022T090000')))
        ).toBe(true)
      })

      it('writes one with a space as it reads where it does not move', () => {
        const master = series(
          'FREQ=WEEKLY; BYDAY=MO',
          '20241021T090000',
          '20241021T100000'
        )
        expect(propertyValue(whole([master], titled)[0], 'RRULE')).toBe(
          'FREQ=WEEKLY; BYDAY=MO'
        )
      })

      it('moves one that ends in a line break', () => {
        const master = series(
          'FREQ=WEEKLY;BYDAY=MO\n',
          '20241021T090000',
          '20241021T100000'
        )
        expect(
          propertyValue(
            whole([master], (read) => to(read, '20241022T090000'))[0],
            'RRULE'
          )
        ).toBe('FREQ=WEEKLY;BYDAY=TU')
      })
    })

    it('shifts days of the month of both signs by the moved occurrence (#326)', () => {
      // The 15th and the last from 15 January 2025; February's last, the
      // 28th, set to 30 March, the second last: the 17th and the second last
      // from 17 February.
      const master = series(
        'FREQ=MONTHLY;BYMONTHDAY=15,-1',
        '20250115T100000',
        '20250115T110000',
        ZONE,
        zoned('EXDATE', '20250415T100000'),
        zoned('EXDATE', '20250430T100000')
      )
      const { written } = later([master], '20250228T100000', (d) =>
        to(d, '20250330T100000')
      )
      expect([
        outcome(written).start,
        outcome(written).rule,
        outcome(written).exdates,
      ]).toEqual([
        '20250217T100000',
        'FREQ=MONTHLY;BYMONTHDAY=17,-2',
        ['20250517T100000', '20250530T100000'],
      ])
    })

    it.each([
      ['-30', '20250102', '20250302', '20250401', '20250302'],
      ['-29', '20250103', '20250303', '20250402', '20250303'],
    ])(
      'finds the month a day %s from the end falls in (#327)',
      (count, start, opened, moved, now) => {
        const master = series(
          `FREQ=MONTHLY;BYMONTHDAY=${count}`,
          `${start}T100000`,
          `${start}T110000`
        )
        const { written } = later([master], `${opened}T100000`, (d) =>
          to(d, `${moved}T100000`)
        )
        expect([
          propertyValue(written[0], 'DTSTART'),
          propertyValue(written[0], 'RRULE'),
        ]).toEqual([`${now}T100000`, `FREQ=MONTHLY;BYMONTHDAY=${count}`])
      }
    )

    it('keeps a date it lists where its turned rule gives that day none (#329)', () => {
      const master = series(
        'FREQ=MONTHLY;BYDAY=4TU;COUNT=3',
        '20241022T100000',
        '20241022T110000',
        ZONE,
        zoned('RDATE', '20241126T100000')
      )
      const [head] = whole([master], (read) => to(read, '20241029T100000'))
      expect(outcome([head]).rdates).toEqual(['20241203T100000'])
    })

    it('writes a series made timed in UTC, and what it carries, as UTC (#334)', () => {
      const weekly: Component = {
        name: 'VEVENT',
        properties: [
          plain('UID', 'uid-1@mochi'),
          plain('SUMMARY', 'Holiday'),
          day('DTSTART', '20250106'),
          day('DTEND', '20250107'),
          plain('RRULE', 'FREQ=WEEKLY;BYDAY=MO,WE'),
          day('EXDATE', '20250108'),
        ],
        components: [],
      }
      const [head] = whole([weekly], (read) => ({
        ...read,
        allday: false,
        start: '2025-01-07',
        startTime: 600,
        finish: '2025-01-07',
        finishTime: 660,
        zone: { start: 'UTC', finish: 'UTC' },
      }))
      expect([property(head, 'DTSTART'), items(head, 'EXDATE')]).toEqual([
        plain('DTSTART', '20250107T100000Z'),
        [plain('EXDATE', '20250109T100000Z')],
      ])
    })

    it('reads a rule with spaces in it for the settings (#335)', () => {
      const repeat = ruleRepeat('FREQ=WEEKLY; BYDAY=MO', ZONE)
      expect([repeat.frequency, repeat.weekdays]).toEqual(['weekly', [1]])
    })

    it('refuses a move whose day its series has in no month for ten years (#336)', () => {
      // The fourth Monday of February from 2017; 2044's, the 22nd, set to the
      // 29th, the fifth: no February has five Mondays until 2044.
      const master = series(
        'FREQ=MONTHLY;BYMONTH=2;BYDAY=4MO',
        '20170227T100000',
        '20170227T110000'
      )
      expect(
        refused(() =>
          later([master], '20440222T100000', (d) => to(d, '20440229T100000'))
        )
      ).toBe(true)
    })

    describe('as the Android client has them', () => {
      it('leaves a series an ordinal rule does not start on where a title is saved (#312)', () => {
        // The second Tuesday, from Wednesday 15 January 2025.
        const master = series(
          'FREQ=MONTHLY;BYDAY=2TU',
          '20250115T100000',
          '20250115T110000'
        )
        const { written } = later([master], '20250211T100000', titled)
        expect([
          propertyValue(written[0], 'DTSTART'),
          propertyValue(written[0], 'RRULE'),
        ]).toEqual(['20250115T100000', 'FREQ=MONTHLY;BYDAY=2TU'])
      })

      it('keeps an all-day override on its date where its series is made timed (#309)', () => {
        const whole: Component = {
          name: 'VEVENT',
          properties: [
            plain('UID', 'uid-1@mochi'),
            plain('SUMMARY', 'Holiday'),
            day('DTSTART', '20260105'),
            day('DTEND', '20260106'),
            plain('RRULE', 'FREQ=DAILY'),
          ],
          components: [],
        }
        const moved: Component = {
          name: 'VEVENT',
          properties: [
            plain('UID', 'uid-1@mochi'),
            plain('SUMMARY', 'Holiday, moved'),
            day('RECURRENCE-ID', '20260112'),
            day('DTSTART', '20260113'),
            day('DTEND', '20260114'),
          ],
          components: [],
        }
        const read = componentDraft(whole, 'cal1', ZONE)
        const written = editedComponents(
          [whole, moved],
          {
            ...read,
            allday: false,
            startTime: 1200,
            finish: read.start,
            finishTime: 1260,
            zone: { start: YORK, finish: YORK },
          },
          'all',
          draftInstants(read).start,
          ZONE
        )
        expect([
          propertyValue(written[1], 'DTSTART'),
          propertyValue(written[1], 'DTEND'),
        ]).toEqual(['20260113', '20260114'])
      })

      it('writes a period a series made all day lists as its day (#314)', () => {
        const master = series(
          'FREQ=DAILY',
          '20260105T100000',
          '20260105T110000',
          ZONE,
          {
            name: 'RDATE',
            params: { VALUE: ['PERIOD'], TZID: [ZONE] },
            value: '20260120T150000/PT2H',
          }
        )
        const [head] = whole([master], allday)
        expect(items(head, 'RDATE')).toEqual([day('RDATE', '20260120')])
      })
    })
  })

  describe('as the round-6 rulings have them', () => {
    const day = (name: string, value: string): Property => ({
      name,
      params: { VALUE: ['DATE'] },
      value,
    })
    /** The draft moved to the London reading `value`, YYYYMMDDTHHMMSS. */
    const to = (draft: EventDraft, value: string) =>
      shiftedStart(
        draft,
        `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`,
        Number(value.slice(9, 11)) * 60 + Number(value.slice(11, 13))
      )
    const items = (component: Component, name: string) =>
      component.properties.filter((item) => item.name === name)
    /** "All events" saved from the editor opened on the occurrence at `value`. */
    const later = (
      components: Component[],
      value: string,
      change: (draft: EventDraft) => EventDraft
    ) => {
      const start = at(value)
      const opened = openedDraft(components, start, 'cal1', ZONE, true)!
      return {
        written: savedComponents(
          components,
          change(opened),
          'all',
          start,
          ZONE
        ),
        saved: savedDraft(components, change(opened), start, ZONE),
      }
    }
    const allday = (draft: EventDraft): EventDraft => ({
      ...draft,
      allday: true,
      finish: draft.start,
    })
    /** A series all day on `date`, from an occurrence it names `named`. */
    const away = (named: Property, date: string, finish: string) => ({
      name: 'VEVENT',
      properties: [
        plain('UID', 'uid-1@mochi'),
        plain('SUMMARY', 'Standup, all day'),
        named,
        day('DTSTART', date),
        day('DTEND', finish),
      ],
      components: [],
    })

    describe('a year-counted ordinal moved across a year (#351)', () => {
      // The 48th Monday from 25 November 2024: 1 December 2025, 30 November
      // 2026, 29 November 2027.
      const master = (excluded: string) =>
        series(
          'FREQ=YEARLY;BYDAY=48MO',
          '20241125T100000',
          '20241125T110000',
          ZONE,
          zoned('EXDATE', excluded)
        )
      const late = aside(
        '20271129T100000',
        '20271129T120000',
        '20271129T130000'
      )

      it('maps each date by its place in its own year, from the editor', () => {
        // 1 December 2025 set to Monday 5 January 2026, the first Monday.
        const { written } = later(
          [master('20261130T100000'), late],
          '20251201T100000',
          (d) => to(d, '20260105T100000')
        )
        expect(outcome(written)).toMatchObject({
          start: '20250106T100000',
          exdates: ['20270104T100000'],
          overrides: ['20280103T100000@20280103T120000'],
        })
      })

      it('maps each date by its place in its own year, dragged and drawn', () => {
        const components = [master('20261130T100000'), late]
        const read = componentDraft(components[0], 'cal1', ZONE)
        const draft = carriedDraft(read, '2025-12-01', '2026-01-05')
        const written = editedComponents(
          components,
          draft,
          'all',
          at('20251201T100000'),
          ZONE
        )
        const lands = landing(
          components,
          draft,
          'all',
          at('20251201T100000'),
          ZONE
        )!
        expect([
          outcome(written).exdates,
          outcome(written).overrides,
          lands(at('20261130T100000')),
        ]).toEqual([
          ['20270104T100000'],
          ['20280103T100000@20280103T120000'],
          at('20270104T100000'),
        ])
      })

      it('maps a date of the year before back by its own place', () => {
        // 30 November 2026 set to 7 December, the 49th Monday.
        const { written } = later(
          [master('20251201T100000')],
          '20261130T100000',
          (d) => to(d, '20261207T100000')
        )
        expect(outcome(written).exdates).toEqual(['20251208T100000'])
      })
    })

    it('keeps the last day the last where the moved occurrence is the first (#342)', () => {
      // The first and the last from 1 January 2026; February's first set to
      // 1 March: a month on, on the same days, March's last on April's.
      const master = series(
        'FREQ=MONTHLY;BYMONTHDAY=1,-1',
        '20260101T100000',
        '20260101T110000',
        ZONE,
        zoned('EXDATE', '20260331T100000')
      )
      const { written } = later([master], '20260201T100000', (d) =>
        to(d, '20260301T100000')
      )
      expect([
        outcome(written).start,
        outcome(written).rule,
        outcome(written).exdates,
      ]).toEqual([
        '20260201T100000',
        'FREQ=MONTHLY;BYMONTHDAY=1,-1',
        ['20260430T100000'],
      ])
    })

    it('refuses to move the last day past the month by an occurrence of the first days, saved or copied (#342)', () => {
      // The 10th and the last from 31 January 2025; 10 February set to 12
      // March: the last would move two days on from the start, past the end.
      const master = series(
        'FREQ=MONTHLY;BYMONTHDAY=10,-1',
        '20250131T100000',
        '20250131T110000'
      )
      const start = at('20250210T100000')
      const opened = openedDraft([master], start, 'cal1', ZONE, true)!
      const draft = to(opened, '20250312T100000')
      expect(() =>
        savedComponents([master], draft, 'all', start, ZONE)
      ).toThrow(Unmovable)
      expect(() => formCopy(draft, [master], start, ZONE, 'all', true)).toThrow(
        Unmovable
      )
    })

    describe('an all-day override of a timed series that moves within the day (#338)', () => {
      // Daily at 09:00 from Monday 14 September 2026, Wednesday's made all
      // day on its own day.
      const daily = series('FREQ=DAILY', '20260914T090000', '20260914T100000')
      const wednesday = away(
        zoned('RECURRENCE-ID', '20260916T090000'),
        '20260916',
        '20260917'
      )
      const override = (components: Component[]) =>
        components.find((item) => property(item, 'RECURRENCE-ID'))!
      const ends = (component: Component) =>
        ['RECURRENCE-ID', 'DTSTART', 'DTEND'].map((name) =>
          propertyValue(component, name)
        )

      it('keeps its day where the series is made all day on its own days', () => {
        const { written } = later([daily, wednesday], '20260914T090000', allday)
        expect(ends(override(written))).toEqual([
          '20260916',
          '20260916',
          '20260917',
        ])
      })

      it('keeps its day where the series moves an hour earlier', () => {
        const { written } = later([daily, wednesday], '20260914T090000', (d) =>
          to(d, '20260914T080000')
        )
        expect(ends(override(written))).toEqual([
          '20260916T080000',
          '20260916',
          '20260917',
        ])
      })

      it('keeps its day where "This and following" makes the series all day', () => {
        const split = onward([daily, wednesday], '20260915T090000', allday)
        expect(ends(override(split.after))).toEqual([
          '20260916',
          '20260916',
          '20260917',
        ])
      })

      it('keeps its day after its occurrence where the series is made all day a day on', () => {
        // Mondays and Wednesdays at 10:00 from 6 January 2025, 20 January's
        // made all day on the 21st: the series all day from Tuesday 7th,
        // the 20th's occurrence on the 21st, and the override on the 22nd.
        const weekly = series(
          'FREQ=WEEKLY;BYDAY=MO,WE',
          '20250106T100000',
          '20250106T110000'
        )
        const tuesday = away(
          zoned('RECURRENCE-ID', '20250120T100000'),
          '20250121',
          '20250122'
        )
        expect(
          outcome(
            whole([weekly, tuesday], (d) => ({
              ...d,
              allday: true,
              start: '2025-01-07',
              finish: '2025-01-07',
            }))
          ).overrides
        ).toEqual(['20250121@20250122'])
      })
    })

    describe('a date listed at another time on a day the rule gives (#339)', () => {
      // The 15th at 09:00 from 15 January 2026, 15 February at 14:00 listed
      // besides, set to 16 March at 14:00: the series moves by as many days.
      const master = series(
        'FREQ=MONTHLY',
        '20260115T090000',
        '20260115T100000',
        ZONE,
        zoned('RDATE', '20260215T140000')
      )

      it('lands where it was put, from the editor', () => {
        const { written, saved } = later([master], '20260215T140000', (d) =>
          to(d, '20260316T140000')
        )
        expect([
          outcome(written).start,
          outcome(written).rdates,
          saved.start,
        ]).toEqual(['20260213T090000', ['20260316T140000'], '2026-03-16'])
      })

      it('moves the series by as many days, dragged by the time or by the day', () => {
        const read = componentDraft(master, 'cal1', ZONE)
        const opened = openedDraft(
          [master],
          at('20260215T140000'),
          'cal1',
          ZONE,
          true
        )!
        expect([
          droppedDraft(read, opened, at('20260316T140000'), 3600).start,
          carriedDraft(read, '2026-02-15', '2026-03-16', 840).start,
          carriedDraft(read, '2026-02-15', '2026-03-16', 540).start,
        ]).toEqual(['2026-02-13', '2026-02-13', '2026-02-16'])
      })
    })

    it('draws a date listed where a turned ordinal drops the rule own where the write keeps it (#340)', () => {
      // The fourth Tuesday, three times, from 22 October 2024, 26 November
      // listed besides; the series moved to the fifth Tuesday.
      const master = series(
        'FREQ=MONTHLY;BYDAY=4TU;COUNT=3',
        '20241022T100000',
        '20241022T110000',
        ZONE,
        zoned('RDATE', '20241126T100000')
      )
      const read = componentDraft(master, 'cal1', ZONE)
      const draft = to(read, '20241029T100000')
      const lands = landing(
        [master],
        draft,
        'all',
        draftInstants(read).start,
        ZONE
      )!
      expect(lands(at('20241126T100000'))).toBe(at('20241203T100000'))
    })

    describe('the next occurrence within a COUNT (#341, #354)', () => {
      it.each([
        [
          'none past the count of a rule giving two times a day',
          'FREQ=DAILY;BYHOUR=10,15;COUNT=4',
          '20260105T100000',
          '20260106T160000',
          '20260105T100000',
        ],
        [
          'no time the rule names before its start on its first day',
          'FREQ=DAILY;BYHOUR=8,10',
          '20260105T100000',
          '20260105T070000',
          '20260105T100000',
        ],
        [
          'none past the count of an hourly rule',
          'FREQ=HOURLY;COUNT=3',
          '20241021T090000',
          '20241021T113000',
          '20241021T090000',
        ],
        [
          'the last within the count of an hourly rule',
          'FREQ=HOURLY;COUNT=3',
          '20241021T090000',
          '20241021T103000',
          '20241021T110000',
        ],
        [
          'the third of a rule giving two times a day',
          'FREQ=DAILY;BYHOUR=10,15;COUNT=3',
          '20241021T100000',
          '20241022T090000',
          '20241022T100000',
        ],
        [
          'none past the third of a rule giving two times a day',
          'FREQ=DAILY;BYHOUR=10,15;COUNT=3',
          '20241021T100000',
          '20241022T110000',
          '20241021T100000',
        ],
        [
          'a minute an hourly rule names within the hour',
          'FREQ=HOURLY;BYMINUTE=15,45',
          '20241021T091500',
          '20241021T092000',
          '20241021T094500',
        ],
        [
          'the second, its start not given and so not counted',
          'FREQ=MONTHLY;BYMONTHDAY=15;COUNT=2',
          '20250110T100000',
          '20250115T110000',
          '20250215T100000',
        ],
      ])('is %s', (_, rule, start, after, now) => {
        const master = series(rule, start, start)
        expect(following(master, at(after), ZONE, ZONE)).toBe(at(now))
      })

      it('counts an excluded occurrence', () => {
        const master = series(
          'FREQ=DAILY;COUNT=3',
          '20241021T100000',
          '20241021T110000',
          ZONE,
          zoned('EXDATE', '20241023T100000')
        )
        expect(following(master, at('20241022T120000'), ZONE, ZONE)).toBe(
          at('20241021T100000')
        )
      })
    })

    it('drops an exclusion that named nothing where the series is made all day (#344)', () => {
      // Daily at 09:00 from Monday 14 September 2026, excluding Wednesday
      // at 10:00, which names no occurrence: Wednesday's goes on at 09:00.
      const stray = series(
        'FREQ=DAILY',
        '20260914T090000',
        '20260914T100000',
        ZONE,
        zoned('EXDATE', '20260916T100000')
      )
      const { written } = later([stray], '20260914T090000', allday)
      const split = onward([stray], '20260915T090000', allday)
      expect([
        items(written[0], 'EXDATE'),
        items(split.after[0], 'EXDATE'),
      ]).toEqual([[], []])
    })

    it('writes the dates a series written in UTC carries in the UTC form (#356)', () => {
      const utc = (name: string, value: string) => zoned(name, value, 'UTC')
      const weekly: Component = {
        name: 'VEVENT',
        properties: [
          plain('UID', 'uid-1@mochi'),
          plain('SUMMARY', 'Standup'),
          utc('DTSTART', '20250106T100000'),
          utc('DTEND', '20250106T110000'),
          plain('RRULE', 'FREQ=WEEKLY;BYDAY=MO'),
          utc('EXDATE', '20250113T100000'),
          utc('RDATE', '20250115T100000'),
        ],
        components: [],
      }
      const late: Component = {
        name: 'VEVENT',
        properties: [
          plain('UID', 'uid-1@mochi'),
          plain('SUMMARY', 'Standup, late'),
          utc('RECURRENCE-ID', '20250120T100000'),
          utc('DTSTART', '20250120T120000'),
          utc('DTEND', '20250120T130000'),
        ],
        components: [],
      }
      const written = whole([weekly, late], (d) =>
        shiftedStart(d, '2025-01-07', 600)
      )
      expect([
        items(written[0], 'EXDATE'),
        items(written[0], 'RDATE'),
        property(written[1], 'RECURRENCE-ID'),
      ]).toEqual([
        [plain('EXDATE', '20250114T100000Z')],
        [plain('RDATE', '20250116T100000Z')],
        plain('RECURRENCE-ID', '20250121T100000Z'),
      ])
    })

    describe('as the Android client has them', () => {
      it('moves by months from an occurrence its rule gives, the start one it does not (#345, #363)', () => {
        // The 15th from Saturday 10 January 2026; 15 February set to 16
        // March: the 16th, from 16 February, where its first, 15 January,
        // lands, and the editor on 16 March.
        const master = series(
          'FREQ=MONTHLY;BYMONTHDAY=15',
          '20260110T100000',
          '20260110T110000'
        )
        const { written, saved } = later([master], '20260215T100000', (d) =>
          to(d, '20260316T100000')
        )
        const read = componentDraft(master, 'cal1', ZONE)
        expect([
          outcome(written).start,
          outcome(written).rule,
          saved.start,
          carriedDraft(read, '2026-02-15', '2026-03-16').start,
        ]).toEqual([
          '20260216T100000',
          'FREQ=MONTHLY;BYMONTHDAY=16',
          '2026-03-16',
          '2026-02-16',
        ])
      })

      it('moves an ordinal by the occurrence moved, the start a day it does not give (#345, #363)', () => {
        // The second Tuesday from Wednesday 15 January 2025; 11 February,
        // its first, set to Wednesday the 12th: the second Wednesday, from
        // the 12th.
        const master = series(
          'FREQ=MONTHLY;BYDAY=2TU',
          '20250115T100000',
          '20250115T110000'
        )
        const { written } = later([master], '20250211T100000', (d) =>
          to(d, '20250212T100000')
        )
        expect([outcome(written).start, outcome(written).rule]).toEqual([
          '20250212T100000',
          'FREQ=MONTHLY;BYDAY=2WE',
        ])
      })

      it("keeps the start's seconds through a time drag (#357)", () => {
        // Daily at 09:00:30 from 21 October 2024, the 23rd excluded and the
        // 24th's moved to 11:00; Monday's dropped at 10:00.
        const master = series(
          'FREQ=DAILY',
          '20241021T090030',
          '20241021T100030',
          ZONE,
          zoned('EXDATE', '20241023T090030')
        )
        const late = aside(
          '20241024T090030',
          '20241024T110000',
          '20241024T120000'
        )
        const read = componentDraft(master, 'cal1', ZONE)
        const opened = openedDraft(
          [master, late],
          at('20241021T090030'),
          'cal1',
          ZONE,
          true
        )!
        const { start: opens, finish: closes } = draftInstants(read)
        const draft = droppedDraft(
          read,
          opened,
          at('20241021T100000'),
          closes - opens
        )
        expect(
          outcome(
            editedComponents(
              [master, late],
              draft,
              'all',
              at('20241021T090030'),
              ZONE
            )
          )
        ).toMatchObject({
          start: '20241021T100030',
          exdates: ['20241023T100030'],
          overrides: ['20241024T100030@20241024T120000'],
        })
      })
    })
  })

  describe('as the round-7 rulings have them', () => {
    const day = (name: string, value: string): Property => ({
      name,
      params: { VALUE: ['DATE'] },
      value,
    })
    /** The draft moved to the London reading `value`, YYYYMMDDTHHMMSS. */
    const to = (draft: EventDraft, value: string) =>
      shiftedStart(
        draft,
        `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`,
        Number(value.slice(9, 11)) * 60 + Number(value.slice(11, 13))
      )
    /** The day of the London reading `value`, YYYY-MM-DD. */
    const dayOf = (value: string) =>
      `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`
    const items = (component: Component, name: string) =>
      component.properties.filter((item) => item.name === name)
    /** "All events" saved from the editor opened on the occurrence at `value`. */
    const later = (
      components: Component[],
      value: string,
      change: (draft: EventDraft) => EventDraft
    ) => {
      const start = at(value)
      const opened = openedDraft(components, start, 'cal1', ZONE, true)!
      return {
        written: savedComponents(
          components,
          change(opened),
          'all',
          start,
          ZONE
        ),
        saved: savedDraft(components, change(opened), start, ZONE),
      }
    }
    const allday = (draft: EventDraft): EventDraft => ({
      ...draft,
      allday: true,
      finish: draft.start,
    })
    /** An override all day from `date` to `finish`, of the occurrence `named`. */
    const away = (named: Property, date: string, finish: string) => ({
      name: 'VEVENT',
      properties: [
        plain('UID', 'uid-1@mochi'),
        plain('SUMMARY', 'Standup, all day'),
        named,
        day('DTSTART', date),
        day('DTEND', finish),
      ],
      components: [],
    })

    describe('an exclusion by date that named nothing, its series made all day (#361)', () => {
      // Mondays at 10:00 from 6 January 2025, as another client may write
      // it: 13 and 27 January excluded by their dates, read at their
      // midnights, which name no occurrence, so both still show.
      const weekly = series(
        'FREQ=WEEKLY;BYDAY=MO',
        '20250106T100000',
        '20250106T110000',
        ZONE,
        day('EXDATE', '20250113'),
        day('EXDATE', '20250127')
      )

      it.each([
        ['on its own days', allday],
        [
          'a day on',
          (draft: EventDraft): EventDraft => ({
            ...draft,
            allday: true,
            start: '2025-01-07',
            finish: '2025-01-07',
          }),
        ],
      ])('drops them, made all day %s', (_, change) => {
        expect(items(whole([weekly], change)[0], 'EXDATE')).toEqual([])
      })

      it('drops one after the cut where "This and following" makes it all day', () => {
        const split = onward([weekly], '20250120T100000', allday)
        expect(items(split.after[0], 'EXDATE')).toEqual([])
      })

      it('keeps one that names an occurrence at its midnight', () => {
        // Mondays at midnight from 7 July 2025, 14 July excluded by its date.
        const midnight = series(
          'FREQ=WEEKLY;BYDAY=MO',
          '20250707T000000',
          '20250707T010000',
          ZONE,
          day('EXDATE', '20250714')
        )
        expect(items(whole([midnight], allday)[0], 'EXDATE')).toEqual([
          day('EXDATE', '20250714'),
        ])
      })
    })

    describe('a series whose start its rule does not give, moved by months (#363)', () => {
      it.each([
        // The 15th from 27 January 2026; its first, 15 February, set to 17
        // March: from 17 March, on the 17th.
        [
          'its first',
          '20260127T100000',
          '20260215T100000',
          '20260317T100000',
          '20260317T100000',
          'FREQ=MONTHLY;BYMONTHDAY=17',
        ],
        // From 10 January, 15 February set to 5 March: from where its
        // first, 15 January, lands, 5 February, on the 5th.
        [
          'a later one',
          '20260110T100000',
          '20260215T100000',
          '20260305T100000',
          '20260205T100000',
          'FREQ=MONTHLY;BYMONTHDAY=5',
        ],
      ])(
        'starts where its first occurrence lands, %s moved',
        (_, start, opened, moved, now, rule) => {
          const master = series(
            'FREQ=MONTHLY;BYMONTHDAY=15',
            start,
            `${start.slice(0, 9)}110000`
          )
          const { written, saved } = later([master], opened, (d) =>
            to(d, moved)
          )
          const read = componentDraft(master, 'cal1', ZONE)
          expect([
            outcome(written).start,
            outcome(written).rule,
            saved.start,
            carriedDraft(read, dayOf(opened), dayOf(moved)).start,
          ]).toEqual([now, rule, dayOf(moved), dayOf(now)])
        }
      )
    })

    it.each([['MONTHLY'], ['YEARLY']])(
      'follows the one month a %s rule names to its occurrence moved (#364)',
      (frequency) => {
        // The 15th of March from 10 January 2025, which its rule does not
        // give; 15 March set to 15 April.
        const master = series(
          `FREQ=${frequency};BYMONTH=3;BYMONTHDAY=15`,
          '20250110T100000',
          '20250110T110000'
        )
        const { written } = later([master], '20250315T100000', (d) =>
          to(d, '20250415T100000')
        )
        expect([outcome(written).start, outcome(written).rule]).toEqual([
          '20250415T100000',
          `FREQ=${frequency};BYMONTH=4;BYMONTHDAY=15`,
        ])
      }
    )

    describe('an all-day override of an occurrence at another time than the start (#366)', () => {
      it('moves to the day a time the rule names moves to', () => {
        // At 10:00 and 23:00 from 5 October 2026, the 12th's at 23:00 made
        // all day on the 12th; the series moved to 12:00: that occurrence
        // at 01:00 on the 13th, and the override with it.
        const master = series(
          'FREQ=DAILY;BYHOUR=10,23',
          '20261005T100000',
          '20261005T110000'
        )
        const late = away(
          zoned('RECURRENCE-ID', '20261012T230000'),
          '20261012',
          '20261013'
        )
        expect(
          outcome(whole([master, late], (d) => to(d, '20261005T120000')))
            .overrides
        ).toEqual(['20261013T010000@20261013'])
      })

      it('moves to the day a date listed at another time moves to', () => {
        // Mondays at 09:00 from 6 January 2025, 15 January at 15:00 listed
        // and made all day on its day; the series moved to 19:00: that date
        // at 01:00 on the 16th, and the override with it.
        const master = series(
          'FREQ=WEEKLY;BYDAY=MO',
          '20250106T090000',
          '20250106T100000',
          ZONE,
          zoned('RDATE', '20250115T150000')
        )
        const listed = away(
          zoned('RECURRENCE-ID', '20250115T150000'),
          '20250115',
          '20250116'
        )
        expect(
          outcome(whole([master, listed], (d) => to(d, '20250106T190000')))
            .overrides
        ).toEqual(['20250116T010000@20250116'])
      })
    })

    describe('a day named by both a day of the month and one from its end (#367)', () => {
      it('counts it as the day of the month', () => {
        // The 28th and the last from 28 January 2025; 28 February, both,
        // set to 27 March: the 27th and the second last.
        const master = series(
          'FREQ=MONTHLY;BYMONTHDAY=28,-1',
          '20250128T100000',
          '20250128T110000',
          ZONE,
          zoned('EXDATE', '20250428T100000'),
          zoned('EXDATE', '20250430T100000')
        )
        const { written } = later([master], '20250228T100000', (d) =>
          to(d, '20250327T100000')
        )
        expect([outcome(written).rule, outcome(written).exdates]).toEqual([
          'FREQ=MONTHLY;BYMONTHDAY=27,-2',
          ['20250527T100000', '20250530T100000'],
        ])
      })

      it('writes once two exclusions that land on one day', () => {
        // As above from 28 December 2025, 28 and 31 January excluded: both
        // land on 27 February, the 27th and its second last.
        const master = series(
          'FREQ=MONTHLY;BYMONTHDAY=28,-1',
          '20251228T100000',
          '20251228T110000',
          ZONE,
          zoned('EXDATE', '20260128T100000'),
          zoned('EXDATE', '20260131T100000')
        )
        const { written } = later([master], '20260228T100000', (d) =>
          to(d, '20260327T100000')
        )
        expect([outcome(written).rule, outcome(written).exdates]).toEqual([
          'FREQ=MONTHLY;BYMONTHDAY=27,-2',
          ['20260227T100000'],
        ])
      })

      it('leaves two dates that named one instant before the move as they were', () => {
        // Daily at 10:00 from 13 January 2025, 15 January at 15:00 listed
        // twice, in London and in UTC, which read it alike in winter; the
        // series moved an hour on: both go to 16:00, written as before.
        const master = series(
          'FREQ=DAILY',
          '20250113T100000',
          '20250113T110000',
          ZONE,
          zoned('RDATE', '20250115T150000'),
          plain('RDATE', '20250115T150000Z')
        )
        expect(
          outcome(whole([master], (d) => to(d, '20250113T110000'))).rdates
        ).toEqual(['20250115T160000', '20250115T160000Z'])
      })
    })

    it("moves a date listed at seconds past its rule's minute as the rule's own (#374)", () => {
      // Monthly at 09:00 from 15 January 2025, 15 February at 09:00:30
      // listed besides, set to 16 March: the series a month and a day on,
      // and the date where it was put.
      const master = series(
        'FREQ=MONTHLY',
        '20250115T090000',
        '20250115T100000',
        ZONE,
        zoned('RDATE', '20250215T090030')
      )
      const { written } = later([master], '20250215T090030', (d) =>
        to(d, '20250316T090000')
      )
      expect([outcome(written).start, outcome(written).rdates]).toEqual([
        '20250216T090000',
        ['20250316T090030'],
      ])
    })

    it('finds a date listed before its start as the next occurrence (#375)', () => {
      const master = series(
        'FREQ=DAILY;COUNT=3',
        '20241021T100000',
        '20241021T110000',
        ZONE,
        zoned('RDATE', '20241021T080000')
      )
      expect(following(master, at('20241020T120000'), ZONE, ZONE)).toBe(
        at('20241021T080000')
      )
    })
  })

  describe('as the round-8 rulings have them', () => {
    const YORK = 'America/New_York'
    const TOKYO = 'Asia/Tokyo'
    const day = (name: string, value: string): Property => ({
      name,
      params: { VALUE: ['DATE'] },
      value,
    })
    /** The draft moved to the London reading `value`, YYYYMMDDTHHMMSS. */
    const to = (draft: EventDraft, value: string) =>
      shiftedStart(
        draft,
        `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`,
        Number(value.slice(9, 11)) * 60 + Number(value.slice(11, 13))
      )
    const items = (component: Component, name: string) =>
      component.properties.filter((item) => item.name === name)
    /** "All events" saved from the editor opened on the occurrence at `value`. */
    const later = (
      components: Component[],
      value: string,
      change: (draft: EventDraft) => EventDraft
    ) => {
      const start = at(value)
      const opened = openedDraft(components, start, 'cal1', ZONE, true)!
      return {
        written: savedComponents(
          components,
          change(opened),
          'all',
          start,
          ZONE
        ),
        saved: savedDraft(components, change(opened), start, ZONE),
      }
    }
    /** Made all day on `date`, YYYY-MM-DD, or where it is. */
    const allday =
      (date?: string) =>
      (draft: EventDraft): EventDraft => ({
        ...draft,
        allday: true,
        start: date ?? draft.start,
        finish: date ?? draft.start,
      })
    const refused = (run: () => unknown) => {
      try {
        run()
        return false
      } catch (error) {
        if (error instanceof Unmovable) return true
        throw error
      }
    }
    const override = (components: Component[]) =>
      components.find((item) => property(item, 'RECURRENCE-ID'))

    describe('a timed series made all day, its dates mapped by their days (#376)', () => {
      // Mondays at 09:00 from 14 September 2026, Wednesday 16th listed at
      // `listed`.
      const weekly = (listed: string, ...more: Property[]) =>
        series(
          'FREQ=WEEKLY;BYDAY=MO',
          '20260914T090000',
          '20260914T100000',
          ZONE,
          zoned('RDATE', listed),
          ...more
        )
      const renamed = (named: string) => ({
        name: 'VEVENT',
        properties: [
          plain('UID', 'uid-1@mochi'),
          plain('SUMMARY', 'Standup, renamed'),
          zoned('RECURRENCE-ID', named),
          zoned('DTSTART', named),
          zoned('DTEND', `${named.slice(0, 9)}${named.slice(9, 11)}3000`),
        ],
        components: [],
      })

      it.each([
        ['earlier than its start', '20260916T060000'],
        ['later than its start', '20260916T150000'],
      ])(
        'writes a date listed %s on its day, and keeps its override naming it',
        (_, listed) => {
          const written = whole([weekly(listed), renamed(listed)], allday())
          const kept = override(written)
          expect([
            propertyValue(written[0], 'DTSTART'),
            outcome(written).rdates,
            kept && propertyValue(kept, 'SUMMARY'),
            kept && propertyValue(kept, 'RECURRENCE-ID'),
          ]).toEqual(['20260914', ['20260916'], 'Standup, renamed', '20260916'])
        }
      )

      it('moves a date listed with the days its start moves, made all day a day on', () => {
        const written = whole([weekly('20260916T060000')], allday('2026-09-15'))
        expect(outcome(written).rdates).toEqual(['20260917'])
      })

      it('keeps an override of a date listed on its day where "This and following" makes it all day', () => {
        // Listed on Wednesday 23rd at 15:00; cut at Monday the 21st.
        const split = onward(
          [weekly('20260923T150000'), renamed('20260923T150000')],
          '20260921T090000',
          allday()
        )
        const kept = override(split.after)
        expect([
          outcome(split.after).rdates,
          kept && propertyValue(kept, 'RECURRENCE-ID'),
        ]).toEqual([['20260923'], '20260923'])
      })

      it('writes two dates listed on one day once, its series at midnight made all day where it is (#382)', () => {
        // Nothing moves, so the two keep their instants, 12:00 and 15:00,
        // but both are written as the 16th.
        const midnight = series(
          'FREQ=WEEKLY;BYDAY=MO',
          '20260914T000000',
          '20260914T010000',
          ZONE,
          zoned('RDATE', '20260916T120000'),
          zoned('RDATE', '20260916T150000')
        )
        expect(outcome(whole([midnight], allday())).rdates).toEqual([
          '20260916',
        ])
      })

      it('writes two dates listed on one day once (#382)', () => {
        const written = whole(
          [weekly('20260916T120000', zoned('RDATE', '20260916T150000'))],
          allday()
        )
        expect(outcome(written).rdates).toEqual(['20260916'])
      })
    })

    describe('a series naming times of day made all day (#381)', () => {
      it.each([
        ['FREQ=DAILY;BYHOUR=9', 'FREQ=DAILY'],
        ['FREQ=DAILY;BYHOUR=9;BYMINUTE=0', 'FREQ=DAILY'],
        ['FREQ=WEEKLY;BYHOUR=9;BYDAY=MO', 'FREQ=WEEKLY;BYDAY=MO'],
      ])('drops the times of %s that name its start alone', (rule, now) => {
        const master = series(rule, '20260914T090000', '20260914T100000')
        expect(propertyValue(whole([master], allday())[0], 'RRULE')).toBe(now)
      })

      it.each([['FREQ=DAILY;BYHOUR=9,17'], ['FREQ=HOURLY']])(
        'refuses %s, which gives other times',
        (rule) => {
          const master = series(rule, '20260914T090000', '20260914T100000')
          expect(refused(() => whole([master], allday()))).toBe(true)
        }
      )
    })

    it('keeps an exclusion that named nothing where its turned rule gives its day none (#380)', () => {
      // Monthly at 09:00 from 28 January 2026, 28 February excluded at
      // 09:00:30, which names nothing; moved to the 31st: the exclusion
      // moves as far as the start.
      const master = series(
        'FREQ=MONTHLY',
        '20260128T090000',
        '20260128T100000',
        ZONE,
        zoned('EXDATE', '20260228T090030')
      )
      const written = whole([master], (d) => to(d, '20260131T090000'))
      expect([outcome(written).start, outcome(written).exdates]).toEqual([
        '20260131T090000',
        ['20260303T090030'],
      ])
    })

    describe('a series naming times of day moved by months from a start its rule does not give (#385)', () => {
      // The 15th at 09:00 and 17:00 from 12:00 on 15 January 2025, which
      // the rule does not give; 15 February at 17:00 excluded.
      const master = series(
        'FREQ=MONTHLY;BYMONTHDAY=15;BYHOUR=9,17',
        '20250115T120000',
        '20250115T130000',
        ZONE,
        zoned('EXDATE', '20250215T170000')
      )
      const rule = 'FREQ=MONTHLY;BYMONTHDAY=16;BYHOUR=9,17'

      it('keeps its times, February at 09:00 set to 16 March', () => {
        const { written } = later([master], '20250215T090000', (d) =>
          to(d, '20250316T090000')
        )
        expect([
          outcome(written).start,
          outcome(written).rule,
          outcome(written).exdates,
        ]).toEqual(['20250216T170000', rule, ['20250316T170000']])
      })

      it('keeps its times, its first set to 16 February, saved, dragged or copied', () => {
        const start = at('20250115T170000')
        const opened = openedDraft([master], start, 'cal1', ZONE, true)!
        const read = componentDraft(master, 'cal1', ZONE)
        const moved = to(opened, '20250216T170000')
        const dragged = carriedDraft(read, '2025-01-15', '2025-02-16', 1020)
        expect([
          outcome(savedComponents([master], moved, 'all', start, ZONE)).rule,
          outcome(editedComponents([master], dragged, 'all', start, ZONE)).rule,
          formCopy(moved, [master], start, ZONE, 'all', true).repeat.rule,
        ]).toEqual([rule, rule, rule])
      })
    })

    it('refuses a move that would carry two overrides onto one occurrence (#389)', () => {
      // The 28th and the last from 28 November 2025, 28 and 31 January
      // moved to noon; February's set to 27 March: both land on 27 February.
      const master = series(
        'FREQ=MONTHLY;BYMONTHDAY=28,-1',
        '20251128T100000',
        '20251128T110000'
      )
      const moved = [
        aside('20260128T100000', '20260128T120000', '20260128T130000'),
        aside('20260131T100000', '20260131T120000', '20260131T130000'),
      ]
      expect(
        refused(() =>
          later([master, ...moved], '20260228T100000', (d) =>
            to(d, '20260327T100000')
          )
        )
      ).toBe(true)
    })

    it('starts where its first occurrence lands, an occurrence moved within its day (#395)', () => {
      // The 15th from 10 January 2025, which it does not give; 15 February
      // set to 11:00 that day: from 15 January at 11:00.
      const master = series(
        'FREQ=MONTHLY;BYMONTHDAY=15',
        '20250110T100000',
        '20250110T110000'
      )
      const { written } = later([master], '20250215T100000', (d) =>
        to(d, '20250215T110000')
      )
      expect(outcome(written).start).toBe('20250115T110000')
    })

    describe('an exclusion by date of the occurrence it names (#397)', () => {
      // Daily at 05:00 in London from 10 January 2025, which is midnight in
      // New York; 15 January excluded by its date, there.
      const early = series(
        'FREQ=DAILY',
        '20250110T050000',
        '20250110T060000',
        ZONE,
        day('EXDATE', '20250115')
      )

      it.each([
        [
          'as a time, moved off midnight',
          '20250110T060000',
          [zoned('EXDATE', '20250115T060000')],
        ],
        [
          'as a date, moved a day on',
          '20250111T050000',
          [day('EXDATE', '20250116')],
        ],
      ])('carries it with that occurrence, written %s', (_, moved, exdates) => {
        const written = whole([early], (d) => to(d, moved), YORK)
        expect(items(written[0], 'EXDATE')).toEqual(exdates)
      })

      it('carries it with that occurrence, the series made all day a day on', () => {
        // Daily at 15:00 in London, which is midnight in Tokyo; 16 January
        // excluded by its date, there: 15 January's occurrence, which is 16
        // January's all day.
        const late = series(
          'FREQ=DAILY',
          '20250110T150000',
          '20250110T160000',
          ZONE,
          day('EXDATE', '20250116')
        )
        const written = whole([late], allday('2025-01-11'), TOKYO)
        expect(items(written[0], 'EXDATE')).toEqual([day('EXDATE', '20250116')])
      })
    })

    it('moves a date its rule does not give as far as its first occurrence moves (#398)', () => {
      // The 15th from 10 January 2025, which it does not give, 20 February
      // listed; 15 February set to 16 March: 15 January's goes to 16
      // February, 32 days on, and the date listed with it.
      const master = series(
        'FREQ=MONTHLY;BYMONTHDAY=15',
        '20250110T100000',
        '20250110T110000',
        ZONE,
        zoned('RDATE', '20250220T100000')
      )
      const { written } = later([master], '20250215T100000', (d) =>
        to(d, '20250316T100000')
      )
      expect(outcome(written).rdates).toEqual(['20250324T100000'])
    })
  })

  describe('as the round-9 rulings have them', () => {
    /** The draft moved to the London reading `value`, YYYYMMDDTHHMMSS. */
    const to = (draft: EventDraft, value: string) =>
      shiftedStart(
        draft,
        `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`,
        Number(value.slice(9, 11)) * 60 + Number(value.slice(11, 13))
      )
    /** "All events" saved from the editor opened on `value`, changed by `change`. */
    const later = (
      components: Component[],
      value: string,
      change: (draft: EventDraft) => EventDraft
    ) => {
      const start = at(value)
      const opened = openedDraft(components, start, 'cal1', ZONE, true)!
      return savedComponents(components, change(opened), 'all', start, ZONE)
    }
    /** "All events" with the occurrence at `value` dropped at `drop` in the grid. */
    const dropped = (components: Component[], value: string, drop: string) => {
      const start = at(value)
      const opened = openedDraft(components, start, 'cal1', ZONE, true)!
      const read = componentDraft(components[0], 'cal1', ZONE)
      const { start: opens, finish: closes } = draftInstants(read)
      const draft = droppedDraft(read, opened, at(drop), closes - opens)
      return {
        written: editedComponents(components, draft, 'all', start, ZONE),
        lands: landing(components, draft, 'all', start, ZONE),
      }
    }
    const allday = (draft: EventDraft): EventDraft => ({
      ...draft,
      allday: true,
      finish: draft.start,
    })

    describe('a monthly series moved within its day from a start its rule does not give (#400)', () => {
      it.each([
        // Mondays and Wednesdays from Sunday 5 January 2025; Monday 13th's.
        ['FREQ=MONTHLY;BYDAY=MO,WE', '20250105T090000', '20250113T090000'],
        // The first and third Mondays from Wednesday 1 January; the 20th's.
        ['FREQ=MONTHLY;BYDAY=1MO,3MO', '20250101T090000', '20250120T090000'],
        // Friday the 13th from Wednesday 1 January; 13 June's.
        [
          'FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13',
          '20250101T090000',
          '20250613T090000',
        ],
      ])(
        'keeps the days %s names, an occurrence set to 10:00, saved, dragged or copied',
        (rule, start, opened) => {
          const master = series(rule, start, `${start.slice(0, 9)}100000`)
          const moved = `${opened.slice(0, 9)}100000`
          const draft = to(
            openedDraft([master], at(opened), 'cal1', ZONE, true)!,
            moved
          )
          expect([
            outcome(later([master], opened, (d) => to(d, moved))).rule,
            outcome(dropped([master], opened, moved).written).rule,
            formCopy(draft, [master], at(opened), ZONE, 'all', true).repeat
              .rule,
          ]).toEqual([rule, rule, rule])
        }
      )

      it('keeps the days it names, made all day on its day', () => {
        const master = series(
          'FREQ=MONTHLY;BYDAY=MO,WE',
          '20250105T090000',
          '20250105T100000'
        )
        expect(outcome(later([master], '20250113T090000', allday)).rule).toBe(
          'FREQ=MONTHLY;BYDAY=MO,WE'
        )
      })
    })

    describe('a monthly series naming its times, moved within its day from a start its rule does not give (#401)', () => {
      // The 15th at 09:00 and 17:00 from 12:00 on 15 January 2025, which the
      // rule does not give; 15 February at 17:00 excluded.
      const monthly = (...more: Property[]) =>
        series(
          'FREQ=MONTHLY;BYMONTHDAY=15;BYHOUR=9,17',
          '20250115T120000',
          '20250115T130000',
          ZONE,
          zoned('EXDATE', '20250215T170000'),
          ...more
        )

      it('moves what it carries as far as the occurrence, 15 April at 09:00 set to 10:00', () => {
        // 20 February listed at 09:00, and 15 March's moved to 11:00.
        const components = [
          monthly(zoned('RDATE', '20250220T090000')),
          aside('20250315T090000', '20250315T110000', '20250315T120000'),
        ]
        expect(
          outcome(
            later(components, '20250415T090000', (d) =>
              to(d, '20250415T100000')
            )
          )
        ).toEqual({
          start: '20250115T180000',
          rule: 'FREQ=MONTHLY;BYMONTHDAY=15;BYHOUR=10,18',
          exdates: ['20250215T180000'],
          rdates: ['20250220T100000'],
          overrides: ['20250315T100000@20250315T120000'],
        })
      })

      it('moves what it carries as far as the occurrence, 15 March at 17:00 set to 16:00', () => {
        const written = later([monthly()], '20250315T170000', (d) =>
          to(d, '20250315T160000')
        )
        expect([outcome(written).rule, outcome(written).exdates]).toEqual([
          'FREQ=MONTHLY;BYMONTHDAY=15;BYHOUR=8,16',
          ['20250215T160000'],
        ])
      })

      it('writes and draws what it carries as far as the occurrence, 15 February at 09:00 dropped at 10:00', () => {
        const components = [monthly(zoned('RDATE', '20250220T090000'))]
        const { written, lands } = dropped(
          components,
          '20250215T090000',
          '20250215T100000'
        )
        expect([
          outcome(written).exdates,
          outcome(written).rdates,
          lands?.(at('20250220T090000')),
        ]).toEqual([
          ['20250215T180000'],
          ['20250220T100000'],
          at('20250220T100000'),
        ])
      })

      it('moves what a yearly series carries as far as the occurrence', () => {
        // The 15th of March at 09:00 and 17:00 from 12:00 on 15 March 2025;
        // 2026's 17:00 excluded; 2027's 09:00 set to 10:00.
        const yearly = series(
          'FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=15;BYHOUR=9,17',
          '20250315T120000',
          '20250315T130000',
          ZONE,
          zoned('EXDATE', '20260315T170000')
        )
        const written = later([yearly], '20270315T090000', (d) =>
          to(d, '20270315T100000')
        )
        expect([outcome(written).rule, outcome(written).exdates]).toEqual([
          'FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=15;BYHOUR=10,18',
          ['20260315T180000'],
        ])
      })
    })

    it('drops a date listed and the exclusion that cancels it where the series is made all day (#402)', () => {
      // Mondays at 09:00 from 14 September 2026; the 21st also listed at
      // 15:00, which is excluded, so the 21st keeps its 09:00.
      const master = series(
        'FREQ=WEEKLY;BYDAY=MO',
        '20260914T090000',
        '20260914T100000',
        ZONE,
        zoned('RDATE', '20260921T150000'),
        zoned('EXDATE', '20260921T150000')
      )
      const written = whole([master], allday)
      expect([outcome(written).rdates, outcome(written).exdates]).toEqual([
        [],
        [],
      ])
    })

    it('moves an override stored twice, rather than refuse (#403)', () => {
      // Mondays at 09:00 from 14 September 2026, the 21st's override stored
      // twice; moved a day on.
      const master = series(
        'FREQ=WEEKLY;BYDAY=MO',
        '20260914T090000',
        '20260914T100000'
      )
      const twice = [
        aside('20260921T090000', '20260921T090000', '20260921T100000'),
        aside('20260921T090000', '20260921T090000', '20260921T100000'),
      ]
      expect(
        outcome(whole([master, ...twice], (d) => to(d, '20260915T090000')))
          .overrides
      ).toEqual([
        '20260922T090000@20260922T090000',
        '20260922T090000@20260922T090000',
      ])
    })

    describe('a daily or weekly series moved within its day from a start its rule does not give (#414)', () => {
      it('moves a weekly series from Sunday 23:00 to where its first lands, saved or dragged', () => {
        // Mondays at 09:00, written from Sunday 12 January 2025 at 23:00;
        // the 13th's set to 10:00: from the 13th at 10:00.
        const master = series(
          'FREQ=WEEKLY;BYDAY=MO;BYHOUR=9',
          '20250112T230000',
          '20250112T235900'
        )
        const head = (written: Component[]) => [
          propertyValue(written[0], 'DTSTART'),
          propertyValue(written[0], 'RRULE'),
        ]
        const now = ['20250113T100000', 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=10']
        expect([
          head(
            later([master], '20250113T090000', (d) => to(d, '20250113T100000'))
          ),
          head(dropped([master], '20250113T090000', '20250113T100000').written),
        ]).toEqual([now, now])
      })

      it('moves a daily series from noon to where its first lands', () => {
        // Daily at 09:00, written from 12:00 on 6 January 2025; the 8th's
        // set to 10:00: from the 7th at 10:00.
        const master = series(
          'FREQ=DAILY;BYHOUR=9',
          '20250106T120000',
          '20250106T130000'
        )
        const [head] = later([master], '20250108T090000', (d) =>
          to(d, '20250108T100000')
        )
        expect([
          propertyValue(head, 'DTSTART'),
          propertyValue(head, 'RRULE'),
        ]).toEqual(['20250107T100000', 'FREQ=DAILY;BYHOUR=10'])
      })
    })

    describe('times of day "This and following" makes all day, judged on the new series (#412)', () => {
      it('drops the time of a cut at an occurrence its rule gives, from a start it does not', () => {
        // Daily at 09:00 from 12:00 on 6 January 2025; cut at the 8th.
        const master = series(
          'FREQ=DAILY;BYHOUR=9',
          '20250106T120000',
          '20250106T130000'
        )
        const split = onward([master], '20250108T090000', allday)
        expect(propertyValue(split.after[0], 'RRULE')).toBe('FREQ=DAILY')
      })

      it('drops the time of a cut at a date listed at another time', () => {
        // Daily at 09:00 from 6 January 2025, the 8th listed at 15:00 too;
        // cut there.
        const master = series(
          'FREQ=DAILY;BYHOUR=9',
          '20250106T090000',
          '20250106T100000',
          ZONE,
          zoned('RDATE', '20250108T150000')
        )
        const split = onward([master], '20250108T150000', allday)
        expect([
          propertyValue(split.after[0], 'DTSTART'),
          propertyValue(split.after[0], 'RRULE'),
        ]).toEqual(['20250108', 'FREQ=DAILY'])
      })
    })
  })
})
