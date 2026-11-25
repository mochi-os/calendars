// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
/* eslint-disable lingui/no-unlocalized-strings -- every literal here is an
   iCalendar protocol token, never shown to anyone. */
// The editor's own model of an event and the iCalendar component tree the
// server stores. Everything here is pure: a day is YYYY-MM-DD as it reads in
// the named zone, a time is minutes since midnight, and instants are unix
// seconds.
import {
  addDays,
  currentZone,
  daysBetween,
  descriptionText,
  timestampAt,
  zonedDay,
  zonedMinutes,
} from '@mochi/web'
import type { Component, Property } from '@/api/types/events'

export type Frequency = 'never' | 'daily' | 'weekly' | 'monthly' | 'yearly'
type Ending = 'never' | 'until' | 'count'

export interface Repeat {
  frequency: Frequency
  /** Every n days, weeks, months or years. */
  interval: number
  /** Weekly only: 0 = Sunday through 6 = Saturday. */
  weekdays: number[]
  ending: Ending
  /** The last day the series may fall on, when ending is "until". */
  until: string
  /** How many occurrences, when ending is "count". */
  count: number
  /**
   * The RRULE as it was read, written back as it is for as long as the
   * settings above are untouched, so a rule the editor cannot express, such
   * as the second Tuesday of every month, survives a title change or a move.
   * "" once the settings change, or for an event that does not repeat.
   */
  rule: string
}

export interface EventDraft {
  title: string
  calendar: string
  allday: boolean
  start: string
  /** Minutes since midnight; ignored for an all-day event. */
  startTime: number
  /** The last day of an all-day event, or the day the event ends on. */
  finish: string
  finishTime: number
  /**
   * The zone each end's clock reads in. A flight is 10:00 Europe/London to
   * 13:00 America/New_York; most events have the same zone at both ends.
   */
  zone: { start: string; finish: string }
  /**
   * The zone a floating event, one whose times name no zone, was read in: an
   * end still in it is written floating again, and one moved to another zone
   * is pinned there. Left out for any other event.
   */
  floating?: string
  location: string
  /** Optional event-specific colour; blank uses the calendar colour. */
  colour?: string
  /** A web address attached to the event. */
  url?: string
  /**
   * Whether the event is only tentative, its STATUS. Left out, the event
   * keeps the status it has.
   */
  tentative?: boolean
  /** The description as text, which is what the editor shows and edits. */
  description: string
  /**
   * The description as the event holds it, which may be HTML, as a Google
   * calendar's is. While `description` still reads as its text, the event
   * keeps this as it was, markup and all.
   */
  original: string
  repeat: Repeat
  /**
   * Each reminder the editor can say, in minutes before the start, in the
   * order the event holds them.
   */
  reminders: number[]
}

/** The default reminder preference's value for none. */
export const NO_REMINDER = -1

/** The reminders the editor offers, in minutes before the start. */
export const REMINDER_LEADS = [0, 5, 15, 30, 60, 1440]

/** The reminders a new event opens with, from the default reminder preference. */
function defaultReminders(preference: number): number[] {
  return preference === NO_REMINDER ? [] : [preference]
}

/**
 * The reminder "Add reminder" adds: at the time of the event first, then each
 * one longer, the shortest offered the event lacks. With every one taken, the
 * longest again.
 */
export function nextReminder(reminders: number[]): number {
  return (
    REMINDER_LEADS.find((minutes) => !reminders.includes(minutes)) ??
    REMINDER_LEADS[REMINDER_LEADS.length - 1]
  )
}

export function emptyRepeat(): Repeat {
  return {
    frequency: 'never',
    interval: 1,
    weekdays: [],
    ending: 'never',
    until: '',
    count: 10,
    rule: '',
  }
}

// The property another client keeps a rich copy of the description in, which
// Thunderbird and Outlook show in preference to DESCRIPTION.
const ALTERNATIVE = 'X-ALT-DESC'

// Properties the editor owns; anything else on an edited event is carried
// through untouched, so a property a phone wrote survives a web edit.
const MANAGED = new Set([
  'SUMMARY',
  'DTSTART',
  'DTEND',
  'DURATION',
  'LOCATION',
  'COLOR',
  'URL',
  'DESCRIPTION',
  'RRULE',
  'UID',
  'DTSTAMP',
])

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']

// --- Reading and writing property values ---

export function property(
  component: Component,
  name: string
): Property | undefined {
  return component.properties.find((item) => item.name === name)
}

// propertyValue, utcValue, propertyInstant, repeatRule, ruleRepeat,
// reminderTrigger, triggerMinutes, alarmMinutes and movedDraft are exported for
// ical.test.ts as well as used here: pure helpers, tested directly.

export function propertyValue(component: Component, name: string): string {
  return property(component, name)?.value ?? ''
}

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value)
}

/** A DATE value: 20260916. */
function dateValue(day: string): string {
  return day.replace(/-/g, '')
}

/** A local DATE-TIME value: 20260916T090000. */
function dateTimeValue(day: string, minutes: number): string {
  const hour = Math.floor(minutes / 60)
  return `${dateValue(day)}T${pad(hour)}${pad(minutes % 60)}00`
}

/**
 * A floating DATE-TIME value, as the clock reads at `seconds` in `timezone`:
 * 20260916T095959. Offsets from UTC are whole minutes, so the seconds need no
 * zone.
 */
function floatingValue(seconds: number, timezone: string): string {
  const date = new Date(seconds * 1000)
  const minutes = zonedMinutes(date, timezone)
  return `${dateValue(zonedDay(date, timezone))}T${pad(Math.floor(minutes / 60))}${pad(minutes % 60)}${pad(((seconds % 60) + 60) % 60)}`
}

/** Whether a property is a floating DATE-TIME: no zone, not in UTC and not a whole day. */
function isFloating(item: Property | undefined): boolean {
  if (!item || !item.value) return false
  const value = item.value.trim()
  return (
    !item.params?.TZID?.[0] && !/^\d{8}$/.test(value) && !value.endsWith('Z')
  )
}

/** A UTC DATE-TIME value: 20260916T080000Z. */
export function utcValue(seconds: number): string {
  const date = new Date(seconds * 1000)
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  )
}

/**
 * The instant a DTSTART-style property names, in unix seconds, and whether it
 * is a whole-day value. A floating time is read in `timezone`, as the server
 * reads it.
 */
export function propertyInstant(
  item: Property | undefined,
  timezone: string
): { seconds: number; allday: boolean; zone: string } | null {
  if (!item || !item.value) return null
  const value = item.value.trim()
  const zone = item.params?.TZID?.[0] ?? ''
  if (/^\d{8}$/.test(value)) {
    const day = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`
    return { seconds: timestampAt(day, 0, timezone), allday: true, zone }
  }
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(value)
  if (!match) return null
  const [, year, month, day, hour, minute, second, utc] = match
  if (utc === 'Z') {
    return {
      seconds:
        Date.UTC(
          Number(year),
          Number(month) - 1,
          Number(day),
          Number(hour),
          Number(minute),
          Number(second)
        ) / 1000,
      allday: false,
      zone: '',
    }
  }
  return {
    seconds: timestampAt(
      `${year}-${month}-${day}`,
      Number(hour) * 60 + Number(minute),
      zone || timezone
    ),
    allday: false,
    zone,
  }
}

// --- Repeat ---

/** The parts of a rule the editor's settings can hold. */
const PLAIN = new Set(['FREQ', 'INTERVAL', 'BYDAY', 'UNTIL', 'COUNT'])

/**
 * True when the editor's settings can say everything a rule says: a plain
 * frequency, an interval, weekdays on a weekly rule, and an end by date or
 * count. A rule with more, a BYMONTHDAY, a BYSETPOS, an ordinal weekday, is
 * shown as custom and kept as written.
 */
export function expressible(rule: string): boolean {
  if (!rule) return true
  const fields = new Map<string, string>()
  for (const part of rule.split(';')) {
    const at = part.indexOf('=')
    if (at <= 0) return false
    fields.set(
      part.slice(0, at).trim().toUpperCase(),
      part.slice(at + 1).trim()
    )
  }
  for (const key of fields.keys()) if (!PLAIN.has(key)) return false
  const frequency = (fields.get('FREQ') ?? '').toUpperCase()
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(frequency))
    return false
  if (fields.has('UNTIL') && fields.has('COUNT')) return false
  const byday = fields.get('BYDAY')
  if (byday !== undefined) {
    if (frequency !== 'WEEKLY') return false
    for (const token of byday.split(',')) {
      if (!WEEKDAYS.includes(token.trim().toUpperCase())) return false
    }
  }
  return true
}

/**
 * An RRULE value from the editor's repeat settings: the rule as it was read
 * while the settings are untouched, else one built from them. A `floating`
 * series ends floating, as its start is.
 */
export function repeatRule(
  repeat: Repeat,
  timezone: string,
  allday = false,
  floating = false
): string {
  if (repeat.rule) return keptRule(repeat, timezone, allday, floating)
  if (repeat.frequency === 'never') return ''
  const parts = [`FREQ=${repeat.frequency.toUpperCase()}`]
  if (repeat.interval > 1) parts.push(`INTERVAL=${repeat.interval}`)
  if (repeat.frequency === 'weekly' && repeat.weekdays.length) {
    const days = [...repeat.weekdays]
      .sort((a, b) => a - b)
      .map((day) => WEEKDAYS[day])
    parts.push(`BYDAY=${days.join(',')}`)
  }
  if (repeat.ending === 'until' && repeat.until) {
    parts.push(`UNTIL=${untilValue(repeat.until, timezone, allday, floating)}`)
  } else if (repeat.ending === 'count') {
    parts.push(`COUNT=${Math.max(1, repeat.count)}`)
  }
  return parts.join(';')
}

/**
 * An end on `day`, which takes in the whole of it, in the form the series'
 * start takes, as UNTIL must: the date itself for a whole-day series, else
 * the last second of the day in `timezone`, in UTC, or as the clock reads
 * then for a floating series.
 */
function untilValue(
  day: string,
  timezone: string,
  allday: boolean,
  floating = false
): string {
  if (allday) return dateValue(day)
  if (floating) return `${dateValue(day)}T235959`
  return utcValue(timestampAt(day, 1440, timezone) - 1)
}

/**
 * A rule kept as it was read, with its UNTIL rewritten in the other form when
 * the series has turned all day or back, so a date never ends a timed series
 * nor a time a whole-day one.
 */
function keptRule(
  repeat: Repeat,
  timezone: string,
  allday: boolean,
  floating: boolean
): string {
  const until = /(^|;)UNTIL=([^;]*)/i.exec(repeat.rule)
  if (!until || !repeat.until) return repeat.rule
  if (/^\d{8}$/.test(until[2].trim()) === allday) return repeat.rule
  return repeat.rule.replace(
    until[0],
    `${until[1]}UNTIL=${untilValue(repeat.until, timezone, allday, floating)}`
  )
}

/**
 * The editor's repeat settings from an RRULE value. `start` is the series'
 * own start, in unix seconds, for a timed series: an end that falls earlier
 * in its day than the series starts lets in no occurrence that day, so the
 * last day is the one before, as a series cut just before an occurrence ends
 * a second before it.
 */
export function ruleRepeat(
  rule: string,
  timezone: string,
  start?: number
): Repeat {
  const out = emptyRepeat()
  if (!rule.trim()) return out
  out.rule = rule.trim()
  const fields = new Map<string, string>()
  for (const part of rule.split(';')) {
    const at = part.indexOf('=')
    if (at > 0) fields.set(part.slice(0, at).toUpperCase(), part.slice(at + 1))
  }
  const frequency = (fields.get('FREQ') ?? '').toLowerCase()
  if (
    frequency === 'daily' ||
    frequency === 'weekly' ||
    frequency === 'monthly' ||
    frequency === 'yearly'
  ) {
    out.frequency = frequency
  }
  const interval = Number(fields.get('INTERVAL') ?? '1')
  if (Number.isFinite(interval) && interval > 0) out.interval = interval
  const byday = fields.get('BYDAY')
  if (byday) {
    out.weekdays = byday
      .split(',')
      .map((token) => WEEKDAYS.indexOf(token.trim().slice(-2).toUpperCase()))
      .filter((day) => day >= 0)
  }
  const until = fields.get('UNTIL')
  if (until) {
    const instant = propertyInstant(
      { name: 'UNTIL', params: {}, value: until },
      timezone
    )
    if (instant) {
      out.ending = 'until'
      out.until = lastDay(
        instant.seconds,
        timezone,
        instant.allday ? undefined : start
      )
    }
  } else if (fields.get('COUNT')) {
    const count = Number(fields.get('COUNT'))
    if (Number.isFinite(count) && count > 0) {
      out.ending = 'count'
      out.count = count
    }
  }
  return out
}

/**
 * The last day a series' UNTIL lets in, read in `timezone`: the day the end
 * falls on, or the day before when its clock reads earlier than the series'
 * `start` does. With no start, the day it falls on.
 */
function lastDay(until: number, timezone: string, start?: number): string {
  const day = zonedDay(new Date(until * 1000), timezone)
  if (start === undefined) return day
  // Offsets from UTC are whole minutes, so the seconds need no zone.
  const clock = (seconds: number) =>
    zonedMinutes(new Date(seconds * 1000), timezone) * 60 +
    (((seconds % 60) + 60) % 60)
  return clock(until) < clock(start) ? addDays(day, -1) : day
}

// --- Reminders ---

/** A TRIGGER duration for a reminder that many minutes before the start. */
export function reminderTrigger(minutes: number): string {
  if (minutes <= 0) return 'PT0M'
  if (minutes % 1440 === 0) return `-P${minutes / 1440}D`
  if (minutes % 60 === 0) return `-PT${minutes / 60}H`
  return `-PT${minutes}M`
}

/**
 * An iCalendar duration value read as its sign, its whole days (weeks
 * counted as seven) and the exact seconds of its time part; null when the
 * value is not one.
 */
function durationParts(
  value: string
): { negative: boolean; days: number; seconds: number } | null {
  const match =
    /^([+-]?)P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(
      value.trim().toUpperCase()
    )
  if (!match) return null
  const [, sign, weeks, days, hours, minutes, seconds] = match
  return {
    negative: sign === '-',
    days: Number(weeks ?? 0) * 7 + Number(days ?? 0),
    seconds:
      Number(hours ?? 0) * 3600 +
      Number(minutes ?? 0) * 60 +
      Number(seconds ?? 0),
  }
}

/** The minutes before the start a TRIGGER names; null when it is not one. */
export function triggerMinutes(trigger: string): number | null {
  const parts = durationParts(trigger)
  if (!parts) return null
  const total = parts.days * 1440 + parts.seconds / 60
  if (total === 0) return 0
  return parts.negative ? total : -total
}

/**
 * The minutes before the start an alarm fires, when the reminder setting can
 * say it: a duration relative to the start, at or before it. An alarm relative
 * to the end, after the start or at a fixed time is null; the editor leaves it
 * as it is.
 */
export function alarmMinutes(alarm: Component): number | null {
  const trigger = property(alarm, 'TRIGGER')
  if (!trigger) return null
  const related = trigger.params?.RELATED?.[0]?.toUpperCase()
  const kind = trigger.params?.VALUE?.[0]?.toUpperCase()
  if (related === 'END' || kind === 'DATE-TIME') return null
  const minutes = triggerMinutes(trigger.value)
  return minutes !== null && minutes >= 0 ? minutes : null
}

function alarm(minutes: number, summary: string): Component {
  return {
    name: 'VALARM',
    properties: [
      { name: 'ACTION', params: {}, value: 'DISPLAY' },
      { name: 'DESCRIPTION', params: {}, value: summary },
      { name: 'TRIGGER', params: {}, value: reminderTrigger(minutes) },
    ],
    components: [],
  }
}

/** The instants a timed draft's two ends name, each read in its own zone. */
export function draftInstants(draft: EventDraft): {
  start: number
  finish: number
} {
  if (draft.allday) {
    return {
      start: timestampAt(draft.start, 0, draft.zone.start),
      finish: timestampAt(addDays(draft.finish, 1), 0, draft.zone.finish),
    }
  }
  return {
    start: timestampAt(draft.start, draft.startTime, draft.zone.start),
    finish: timestampAt(draft.finish, draft.finishTime, draft.zone.finish),
  }
}

// --- Draft to components ---

/** Whether an end still in `zone` floats: the draft's times were read floating there. */
function floats(draft: EventDraft, zone: string): boolean {
  return Boolean(draft.floating) && draft.floating === zone
}

/**
 * A timed end of the draft, `name`, at `minutes` on `day` in `zone`: floating
 * while the draft's times float there; in UTC form while the end is in UTC
 * and `previous`, the component it rewrites, held its start in that form, so
 * a series stored in UTC is written as it was; and otherwise under the
 * zone's TZID.
 */
function stamped(
  name: string,
  draft: EventDraft,
  day: string,
  minutes: number,
  zone: string,
  previous?: Component
): Property {
  const value = dateTimeValue(day, minutes)
  if (floats(draft, zone)) return { name, params: {}, value }
  const dtstart = previous ? property(previous, 'DTSTART') : undefined
  if (
    zone === 'UTC' &&
    dtstart &&
    !dtstart.params?.TZID?.[0] &&
    dtstart.value.trim().endsWith('Z')
  ) {
    return { name, params: {}, value: `${value}Z` }
  }
  return { name, params: { TZID: [zone] }, value }
}

function startProperty(draft: EventDraft, previous?: Component): Property {
  if (draft.allday) {
    return {
      name: 'DTSTART',
      params: { VALUE: ['DATE'] },
      value: dateValue(draft.start),
    }
  }
  return stamped(
    'DTSTART',
    draft,
    draft.start,
    draft.startTime,
    draft.zone.start,
    previous
  )
}

function finishProperty(draft: EventDraft, previous?: Component): Property {
  if (draft.allday) {
    // DTEND is exclusive, so a one-day event ends on the following day.
    return {
      name: 'DTEND',
      params: { VALUE: ['DATE'] },
      value: dateValue(addDays(draft.finish, 1)),
    }
  }
  return stamped(
    'DTEND',
    draft,
    draft.finish,
    draft.finishTime,
    draft.zone.finish,
    previous
  )
}

/**
 * The VEVENT an editor draft describes. Properties the editor does not own are
 * carried over from `previous`, as are that component's own sub-components.
 * Its alarms are paired with the draft's reminders: one the reminder setting
 * cannot say is kept, and so is each one it can whose reminder the draft
 * still has, action, description and all; a reminder no alarm holds is a new
 * one.
 */
export function draftComponent(
  draft: EventDraft,
  previous?: Component
): Component {
  // A description edited here leaves behind the rich copy another client
  // kept beside it, which would go on showing the old text there.
  const edited = draft.description !== descriptionText(draft.original)
  // Tentative is the one status the editor sets. Turned off, it goes, and a
  // confirmed or cancelled event keeps its status.
  const tentative =
    draft.tentative ?? (previous ? isTentative(previous) : false)
  const kept = (previous?.properties ?? []).filter(
    (item) =>
      !MANAGED.has(item.name) &&
      !(edited && item.name.toUpperCase() === ALTERNATIVE) &&
      !(
        item.name === 'STATUS' &&
        (tentative || item.value.toUpperCase() === 'TENTATIVE')
      )
  )
  const properties: Property[] = [
    { name: 'SUMMARY', params: {}, value: draft.title },
    startProperty(draft, previous),
    finishProperty(draft, previous),
  ]
  if (draft.location) {
    properties.push({ name: 'LOCATION', params: {}, value: draft.location })
  }
  const colour =
    draft.colour ?? (previous ? propertyValue(previous, 'COLOR') : '')
  const url = draft.url ?? (previous ? propertyValue(previous, 'URL') : '')
  if (colour) properties.push({ name: 'COLOR', params: {}, value: colour })
  if (url) properties.push({ name: 'URL', params: {}, value: url })
  if (tentative) {
    properties.push({ name: 'STATUS', params: {}, value: 'TENTATIVE' })
  }
  const description = edited ? draft.description : draft.original
  if (description) {
    properties.push({ name: 'DESCRIPTION', params: {}, value: description })
  }
  const rule = repeatRule(
    draft.repeat,
    draft.zone.start,
    draft.allday,
    floats(draft, draft.zone.start)
  )
  if (rule) properties.push({ name: 'RRULE', params: {}, value: rule })

  const components = [
    ...(previous?.components ?? []).filter((item) => item.name !== 'VALARM'),
    ...pairedAlarms(
      (previous?.components ?? []).filter((item) => item.name === 'VALARM'),
      draft.reminders,
      draft.title
    ),
  ]
  return {
    name: 'VEVENT',
    properties: [...properties, ...kept],
    components,
  }
}

/**
 * The alarms an event holds once its reminders are `reminders`, over the
 * `held` alarms it had. One with no trigger goes; one the reminder setting
 * cannot say is kept as it is. Each one it can is kept whole while the
 * reminders still hold its minutes, or dropped; the form shows alarms at the
 * same minutes as one reminder, so a reminder kept keeps each of them. A
 * reminder no alarm holds becomes a new one, described by `summary`.
 */
function pairedAlarms(
  held: Component[],
  reminders: number[],
  summary: string
): Component[] {
  const wanted = new Set(reminders)
  const out: Component[] = []
  const covered = new Set<number>()
  for (const item of held) {
    if (!property(item, 'TRIGGER')) continue
    const minutes = alarmMinutes(item)
    if (minutes === null) {
      out.push(item)
    } else if (wanted.has(minutes)) {
      out.push(item)
      covered.add(minutes)
    }
  }
  for (const minutes of wanted) {
    if (!covered.has(minutes)) out.push(alarm(minutes, summary))
  }
  return out
}

/**
 * Where an event written with a DURATION rather than a DTEND ends, in the
 * form componentDraft holds an end: the last second of an all-day event's
 * last day. Weeks and days are calendar days in the start's zone, so a day
 * across a change of clocks still ends at the same time of day; hours,
 * minutes and seconds are exact. An event whose duration is missing or will
 * not read ends where it starts, and an all-day one covers its first day.
 */
function durationFinish(
  start: number,
  value: string,
  allday: boolean,
  zone: string
): number {
  const parts = value ? durationParts(value) : null
  if (!parts || parts.negative) return start
  const from = new Date(start * 1000)
  const day = zonedDay(from, zone)
  if (allday) {
    return timestampAt(addDays(day, Math.max(parts.days, 1)), 0, zone) - 1
  }
  const moved = parts.days
    ? timestampAt(addDays(day, parts.days), zonedMinutes(from, zone), zone)
    : start
  return moved + parts.seconds
}

/** The editor's draft for an existing VEVENT. */
export function componentDraft(
  component: Component,
  calendar: string,
  timezone: string
): EventDraft {
  const dtstart = property(component, 'DTSTART')
  const start = propertyInstant(dtstart, timezone)
  const finish = propertyInstant(property(component, 'DTEND'), timezone)
  // Each end's own zone. A start in UTC keeps UTC, so a series stored in UTC
  // goes on repeating in it unless the user picks another zone; a floating
  // or whole-day start is edited in the user's zone; and a DTEND without a
  // zone follows the start.
  const zone =
    dtstart?.params?.TZID?.[0] ??
    (start && !start.allday && dtstart?.value.trim().endsWith('Z')
      ? 'UTC'
      : timezone)
  const finishZone = property(component, 'DTEND')?.params?.TZID?.[0] ?? zone
  const allday = start?.allday ?? false
  const startSeconds = start?.seconds ?? Math.floor(Date.now() / 1000)
  // A whole-day DTEND is the day after the last. An event written with a
  // DURATION in its place ends that long after it starts, and one with
  // neither ends where it starts.
  const finishSeconds = finish
    ? allday
      ? finish.seconds - 1
      : finish.seconds
    : durationFinish(
        startSeconds,
        propertyValue(component, 'DURATION'),
        allday,
        zone
      )

  const description = propertyValue(component, 'DESCRIPTION')
  // The alarms the reminder setting can say; others are kept as they are.
  const reminders = [
    ...new Set(
      component.components
        .filter((item) => item.name === 'VALARM')
        .map(alarmMinutes)
        .filter((minutes): minutes is number => minutes !== null)
    ),
  ]

  // A floating event's times are read in the user's zone, and are written
  // back floating while they stay in it.
  const floating = isFloating(dtstart) ? { floating: timezone } : {}

  // Each timed end as it is written, so one at a time the clocks skip opens,
  // and saves, as it reads; an end that names no reading of its own reads
  // as its instant does.
  const opens = allday ? null : stored(dtstart, zone, timezone)
  const closes =
    allday || !finish
      ? null
      : stored(property(component, 'DTEND'), finishZone, timezone)

  return {
    title: propertyValue(component, 'SUMMARY'),
    calendar,
    allday,
    start: opens?.day ?? zonedDay(new Date(startSeconds * 1000), zone),
    startTime:
      opens?.minutes ?? zonedMinutes(new Date(startSeconds * 1000), zone),
    finish: closes?.day ?? zonedDay(new Date(finishSeconds * 1000), finishZone),
    finishTime:
      closes?.minutes ??
      zonedMinutes(new Date(finishSeconds * 1000), finishZone),
    zone: { start: zone, finish: finishZone },
    ...floating,
    location: propertyValue(component, 'LOCATION'),
    colour: propertyValue(component, 'COLOR'),
    url: propertyValue(component, 'URL'),
    tentative: isTentative(component),
    description: descriptionText(description),
    original: description,
    repeat: ruleRepeat(
      propertyValue(component, 'RRULE'),
      zone,
      allday ? undefined : startSeconds
    ),
    reminders,
  }
}

/**
 * A date-time property's own clock reading, its day and minutes, when it is
 * written in `zone`: its TZID's, UTC's for one in UTC, or for a floating one
 * the user's `timezone`, which it is read in. A time the clocks skip, such as
 * 02:30 on New York's 10 March 2024, reads as it is written, which no
 * instant reads. Null for a date, a value that will not read, or one written
 * in another zone. The Android client reads an end the same way.
 */
function stored(
  item: Property | undefined,
  zone: string,
  timezone: string
): { day: string; minutes: number } | null {
  if (!item) return null
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})\d{2}(Z?)$/.exec(
    item.value.trim()
  )
  if (!match) return null
  const [, year, month, day, hour, minute, utc] = match
  const own = item.params?.TZID?.[0] ?? (utc ? 'UTC' : timezone)
  if (own !== zone) return null
  return {
    day: `${year}-${month}-${day}`,
    minutes: Number(hour) * 60 + Number(minute),
  }
}

/** Whether a VEVENT is only tentative. */
function isTentative(component: Component): boolean {
  return propertyValue(component, 'STATUS').toUpperCase() === 'TENTATIVE'
}

/** The master VEVENT of a stored event: the one with no RECURRENCE-ID. */
export function masterComponent(
  components: Component[]
): Component | undefined {
  return (
    components.find(
      (item) => item.name === 'VEVENT' && !property(item, 'RECURRENCE-ID')
    ) ?? components.find((item) => item.name === 'VEVENT')
  )
}

/** The override of one occurrence, if the event already carries one. */
export function overrideComponent(
  components: Component[],
  start: number,
  timezone: string
): Component | undefined {
  return components.find((item) => {
    if (item.name !== 'VEVENT') return false
    const id = property(item, 'RECURRENCE-ID')
    if (!id) return false
    const instant = propertyInstant(id, timezone)
    return instant !== null && instant.seconds === start
  })
}

/**
 * The occurrence of its series a listed instance is, as the listing gives a
 * start: an override is listed at its own start, which "This event" may have
 * moved, and names the occurrence it replaces in `occurrence`. A core that
 * predates the field lists an override only where it now falls: the override
 * starting there names it by its RECURRENCE-ID.
 */
export function occurrenceStart(
  components: Component[],
  instance: { start: number; exception?: boolean; occurrence?: number },
  timezone: string
): number {
  if (instance.occurrence !== undefined) return instance.occurrence
  if (!instance.exception) return instance.start
  const moved = components.find(
    (item) =>
      item.name === 'VEVENT' &&
      property(item, 'RECURRENCE-ID') &&
      propertyInstant(property(item, 'DTSTART'), timezone)?.seconds ===
        instance.start
  )
  const id = moved
    ? propertyInstant(property(moved, 'RECURRENCE-ID'), timezone)
    : null
  return id?.seconds ?? instance.start
}

/**
 * A RECURRENCE-ID naming the occurrence that starts at `start`, in the form
 * the master's own DTSTART uses so the two describe the same instant: a
 * floating series' as the clock reads in `timezone`, which it is read in.
 * With `named`, the reading on the series' clock it is written at, which
 * may be one the clocks skip, as the occurrence's own start is.
 */
function recurrenceIdentifier(
  master: Component,
  start: number,
  timezone: string,
  named: { day: string; minutes: number } | null = null
): Property {
  const dtstart = property(master, 'DTSTART')
  const zone = dtstart?.params?.TZID?.[0] ?? ''
  if (dtstart && /^\d{8}$/.test(dtstart.value)) {
    return {
      name: 'RECURRENCE-ID',
      params: { VALUE: ['DATE'] },
      value: dateValue(zonedDay(new Date(start * 1000), zone || timezone)),
    }
  }
  if (isFloating(dtstart)) {
    return {
      name: 'RECURRENCE-ID',
      params: {},
      value: named
        ? dateTimeValue(named.day, named.minutes)
        : floatingValue(start, timezone),
    }
  }
  if (zone) {
    return {
      name: 'RECURRENCE-ID',
      params: { TZID: [zone] },
      value: named
        ? dateTimeValue(named.day, named.minutes)
        : dateTimeValue(
            zonedDay(new Date(start * 1000), zone),
            zonedMinutes(new Date(start * 1000), zone)
          ),
    }
  }
  return { name: 'RECURRENCE-ID', params: {}, value: utcValue(start) }
}

/**
 * The master with an EXDATE of its own for `start`, which removes that one
 * occurrence from the series. An EXDATE already there is left as it is: it
 * may hold its dates under other parameters, a UTC instant or another zone,
 * under which this date would be read wrong.
 */
function withException(
  master: Component,
  start: number,
  timezone: string
): Component {
  const identifier = recurrenceIdentifier(master, start, timezone)
  return {
    ...master,
    properties: [
      ...master.properties,
      { name: 'EXDATE', params: identifier.params, value: identifier.value },
    ],
  }
}

/**
 * Which occurrences an edit lands on: this one, the whole series, or this
 * one and every one after it.
 */
export type Scope = 'one' | 'all' | 'following'

/**
 * The component list to send for an edit. "All events" rewrites the master and
 * keeps any overrides; "This event" leaves the master alone and writes an
 * override for the one occurrence, replacing an earlier override of it.
 */
export function editedComponents(
  components: Component[],
  draft: EventDraft,
  scope: Scope,
  start: number,
  timezone: string
): Component[] {
  const master = masterComponent(components)
  if (!master) return [draftComponent(draft)]
  if (scope === 'all') {
    const rewritten = draftComponent(draft, master)
    // A series that moved, or now repeats in another zone, takes its
    // overrides and listed dates along, by as far as the clock moved its
    // start, from the clock where it repeated to the one where it repeats.
    const first = masterStart(master, timezone)
    const begins = draftInstants(draft).start
    const zone = zoning(master, draft, timezone)
    if (first === null) {
      return [rewritten, ...components.filter((item) => item !== master)]
    }
    // Measured between the starts as they are written, so a start written at
    // a time the clocks skip moves from its reading, not its instant's.
    const shift = shifting(first, begins, zone, timezone, {
      from: live(property(master, 'DTSTART'), first, zone.source, timezone),
      to: live(property(rewritten, 'DTSTART'), begins, zone.target, timezone),
    })
    if (shift.still) {
      return [rewritten, ...components.filter((item) => item !== master)]
    }
    const { after: dates } = cutDates(
      master.properties,
      -Infinity,
      shift,
      timezone
    )
    const head: Component = {
      ...rewritten,
      properties: [
        ...rewritten.properties.filter(
          (item) => item.name !== 'RDATE' && item.name !== 'EXDATE'
        ),
        ...dates.filter(
          (item) => item.name === 'RDATE' || item.name === 'EXDATE'
        ),
      ],
    }
    return [
      head,
      ...components.filter((item) => item !== master && item.name !== 'VEVENT'),
      ...carriedOverrides(
        components,
        master,
        head,
        -Infinity,
        shift,
        draft.calendar,
        timezone
      ),
    ]
  }
  const existing = overrideComponent(components, start, timezone)
  // An override carries no rule of its own: it describes one occurrence.
  const single = draftComponent(
    { ...draft, repeat: emptyRepeat() },
    existing ?? master
  )
  const identifier = recurrenceIdentifier(master, start, timezone)
  // An override describes one occurrence: the series' own rule and the dates
  // it adds or excludes belong to the master alone.
  const series = new Set(['RECURRENCE-ID', 'RRULE', 'RDATE', 'EXDATE'])
  const override: Component = {
    ...single,
    properties: [
      ...single.properties.filter((item) => !series.has(item.name)),
      identifier,
    ],
  }
  const rest = components.filter((item) => item !== existing)
  return [...rest, override]
}

/**
 * The component list to send when one occurrence of a series is deleted: the
 * master gains an exception for it and any override of it is dropped.
 */
export function deletedOccurrence(
  components: Component[],
  start: number,
  timezone: string
): Component[] | null {
  const master = masterComponent(components)
  if (!master) return null
  const existing = overrideComponent(components, start, timezone)
  return components
    .filter((item) => item !== existing)
    .map((item) =>
      item === master ? withException(item, start, timezone) : item
    )
}

// --- Splitting a series ---

/** The draft with both ends moved by `seconds`, its length and zones kept. */
export function movedDraft(draft: EventDraft, seconds: number): EventDraft {
  if (seconds === 0) return draft
  return shiftedDraft(draft, (instant) => instant + seconds)
}

/**
 * The draft with each end moved as `shift` moves its instant, its end as
 * `ending` does where given, then read in its own zone. An all-day draft
 * moves by whole days, as many as its first day moved, so a change of clocks
 * between its first day and its last cannot move the last a day further than
 * the first.
 */
function shiftedDraft(
  draft: EventDraft,
  shift: (seconds: number) => number,
  ending: (seconds: number) => number = shift
): EventDraft {
  const { start, finish } = draftInstants(draft)
  const from = new Date(shift(start) * 1000)
  if (draft.allday) {
    const days = daysBetween(draft.start, zonedDay(from, draft.zone.start))
    return {
      ...draft,
      start: addDays(draft.start, days),
      finish: addDays(draft.finish, days),
    }
  }
  const to = new Date(ending(finish) * 1000)
  return {
    ...draft,
    start: zonedDay(from, draft.zone.start),
    startTime: zonedMinutes(from, draft.zone.start),
    finish: zonedDay(to, draft.zone.finish),
    finishTime: zonedMinutes(to, draft.zone.finish),
  }
}

// Clock readings are counted in seconds from midnight on this day.
const EPOCH = '1970-01-01'

/**
 * How the clock reads at `seconds` in `zone`, as seconds from midnight on
 * 1 January 1970 by that clock. Offsets from UTC are whole minutes, so the
 * seconds need no zone.
 */
function reading(seconds: number, zone: string): number {
  const date = new Date(seconds * 1000)
  return (
    daysBetween(EPOCH, zonedDay(date, zone)) * 86400 +
    zonedMinutes(date, zone) * 60 +
    (((seconds % 60) + 60) % 60)
  )
}

/** A clock reading, `day` at `minutes`, as reading counts it. */
function clocked(day: string, minutes: number): number {
  return daysBetween(EPOCH, day) * 86400 + minutes * 60
}

/** The day and minutes of a clock reading as reading counts it. */
function parted(clock: number): { day: string; minutes: number } {
  return {
    day: addDays(EPOCH, Math.floor(clock / 86400)),
    minutes: Math.floor((((clock % 86400) + 86400) % 86400) / 60),
  }
}

/** The instant a clock reading names in `zone`, where timestampAt places it. */
function placing(clock: number, zone: string): number {
  return (
    timestampAt(EPOCH, Math.floor(clock / 60), zone) +
    (((clock % 60) + 60) % 60)
  )
}

/**
 * The reading a date-time `item` is written at, as reading counts it, where
 * it is written on `zone`'s clock (by its TZID, or floating in the user's
 * `timezone`) and still names `seconds` there. Undefined for a date, one in
 * UTC, one written in another zone, and one whose reading no longer names
 * its instant: each of those reads as its instant does.
 */
function live(
  item: Property | undefined,
  seconds: number,
  zone: string,
  timezone: string
): number | undefined {
  const match = item
    ? /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/.exec(item.value.trim())
    : null
  if (!item || !match) return undefined
  const own = item.params?.TZID?.[0] ?? timezone
  if (currentZone(own) !== currentZone(zone)) return undefined
  const [, year, month, day, hour, minute, second] = match
  const clock =
    clocked(`${year}-${month}-${day}`, Number(hour) * 60 + Number(minute)) +
    Number(second)
  return placing(clock, zone) === seconds ? clock : undefined
}

/**
 * The day, minutes and seconds a reading the listing gives an occurrence,
 * "YYYYMMDDTHHMMSS", names (Instance.reading); undefined for none.
 */
export function readingOf(
  value: string | undefined
): { day: string; minutes: number; seconds: number } | undefined {
  const match = value
    ? /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/.exec(value.trim())
    : null
  if (!match) return undefined
  const [, year, month, day, hour, minute, second] = match
  return {
    day: `${year}-${month}-${day}`,
    minutes: Number(hour) * 60 + Number(minute),
    seconds: Number(second),
  }
}

/**
 * The reading the occurrence of `master`'s series at `start` is written at
 * on `zone`'s clock: the series' start's time of day on the occurrence's
 * day, where the start is written on that clock and the reading names
 * `start`. An occurrence the clocks skip, such as 02:30 on New York's 10
 * March 2024 for a series at 02:30, falls on the day before or after the
 * reading its instant gives, so each is tried. Where the clocks skip a whole
 * day, as Kiritimati's did on 31 December 1994, that day's reading and the
 * next day's name the same instant, and the occurrence is on the day the
 * series' rule or listed dates give (generates); on the instant's own day
 * where both or neither are. Undefined otherwise. The listing gives the
 * reading itself where the zone skips it (Instance.reading), `given`, which
 * is taken first: it holds where the series cannot, as for a listed date at
 * another time of day or an occurrence a later override moved.
 */
function occurred(
  master: Component,
  start: number,
  zone: string,
  timezone: string,
  given?: string
): number | undefined {
  // The reading the listing gives the occurrence where its zone skips it,
  // the server's own word on which it is, while it names the occurrence.
  const stated = readingOf(given)
  if (stated) {
    const clock = clocked(stated.day, stated.minutes) + stated.seconds
    if (placing(clock, zone) === start) return clock
  }
  const dtstart = property(master, 'DTSTART')
  const first = masterStart(master, timezone)
  const own = first === null ? undefined : live(dtstart, first, zone, timezone)
  if (own === undefined) return undefined
  const time = ((own % 86400) + 86400) % 86400
  const day = Math.floor(reading(start, zone) / 86400)
  const found = [day, day - 1, day + 1]
    .map((near) => near * 86400 + time)
    .filter((clock) => placing(clock, zone) === start)
  if (found.length < 2) return found[0]
  const listed = (clock: number) =>
    master.properties.some(
      (item) =>
        item.name === 'RDATE' &&
        item.value
          .split(',')
          .some(
            (value) => live({ ...item, value }, start, zone, timezone) === clock
          )
    )
  const rule = property(master, 'RRULE')?.value
  const opening = parted(own).day
  return (
    found.find(
      (clock) =>
        listed(clock) ||
        (rule !== undefined &&
          generates(rule, opening, parted(clock).day) === true)
    ) ?? found[0]
  )
}

/**
 * Whether the series whose rule is `rule` and whose first day is `first`
 * has an occurrence on `day`, both YYYY-MM-DD on the clock it repeats on:
 * by its frequency and interval counted from the first day, and by the
 * months, days of the month and weekdays the rule names, or the first day's
 * where it names none (RFC 5545 3.3.10). Undefined for a rule it does not
 * read: one naming week numbers, days of the year, set positions or times
 * of day.
 */
function generates(
  rule: string,
  first: string,
  day: string
): boolean | undefined {
  const parts = new Map(
    rule.split(';').map((part) => {
      const [name, value = ''] = part.split('=')
      return [name.trim().toUpperCase(), value.trim().toUpperCase()]
    })
  )
  const unread = [
    'BYWEEKNO',
    'BYYEARDAY',
    'BYSETPOS',
    'BYHOUR',
    'BYMINUTE',
    'BYSECOND',
  ]
  if (unread.some((name) => parts.has(name))) return undefined
  const began = daysBetween(first, day)
  if (began < 0) return false
  const list = (name: string) =>
    parts
      .get(name)
      ?.split(',')
      .filter((value) => value !== '')
  const weekdays = list('BYDAY')?.map((value) =>
    /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(value)
  )
  if (weekdays?.some((match) => !match)) return undefined
  const months = list('BYMONTH')?.map(Number)
  const monthdays = list('BYMONTHDAY')?.map(Number)
  const [year, month, date] = day.split('-').map(Number)
  const opens = first.split('-').map(Number)
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay()
  const length = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const frequency = parts.get('FREQ')
  const interval = Math.max(1, Number(parts.get('INTERVAL') ?? 1) || 1)
  if (months && !months.includes(month)) return false
  if (
    monthdays &&
    !monthdays.some((n) => n === date || (n < 0 && length + n + 1 === date))
  ) {
    return false
  }
  if (weekdays) {
    // Which such weekday of the month, or of the year for a yearly rule
    // naming no month, from its start and from its end.
    const yearly = frequency === 'YEARLY' && !months
    const position = yearly ? daysBetween(`${year}-01-01`, day) + 1 : date
    const count = yearly
      ? daysBetween(`${year}-01-01`, `${year + 1}-01-01`)
      : length
    const forward = Math.floor((position - 1) / 7) + 1
    const backward = -(Math.floor((count - position) / 7) + 1)
    const counted = frequency === 'MONTHLY' || frequency === 'YEARLY'
    const named = weekdays.some((match) => {
      const nth = match![1] ? Number(match![1]) : 0
      return (
        WEEKDAYS.indexOf(match![2]) === weekday &&
        (nth === 0 || (counted && (nth === forward || nth === backward)))
      )
    })
    if (!named) return false
  }
  switch (frequency) {
    case 'DAILY':
      return began % interval === 0
    case 'WEEKLY': {
      // Weeks counted from the week the first day falls in, each beginning
      // on WKST, Monday where the rule names none.
      const opening = WEEKDAYS.indexOf(parts.get('WKST') ?? 'MO')
      const back = (on: string) =>
        addDays(
          on,
          -((new Date(`${on}T00:00:00Z`).getUTCDay() - opening + 7) % 7)
        )
      const weeks = daysBetween(back(first), back(day)) / 7
      if (weeks % interval !== 0) return false
      return weekdays
        ? true
        : weekday === new Date(`${first}T00:00:00Z`).getUTCDay()
    }
    case 'MONTHLY':
      if (((year - opens[0]) * 12 + month - opens[1]) % interval !== 0)
        return false
      return weekdays || monthdays ? true : date === opens[2]
    case 'YEARLY':
      if ((year - opens[0]) % interval !== 0) return false
      if (weekdays || monthdays) return true
      return (months ? true : month === opens[1]) && date === opens[2]
    default:
      return undefined
  }
}

/**
 * How a series' move carries a date along (shifting): where a date at
 * `seconds`, written as `item`, lands; with clock, the reading to write it
 * at where it is written on the clock the series now repeats on, else null
 * to write it as its instant reads (valueLike); and still where nothing
 * moves.
 */
type Shift = ((seconds: number, item?: Property) => number) & {
  clock: (
    seconds: number,
    item: Property
  ) => { day: string; minutes: number } | null
  still: boolean
}

/**
 * How a date a series carries moves when the series' start moves from
 * `from` to `to`, unix seconds, written at the readings `clocks.from` and
 * `clocks.to` where given (live, occurred), and the zone it repeats in from
 * `zone.source` to `zone.target` (zoning): the date's reading on the source
 * zone's clock moves by as far as the start's reading moved, from the source
 * zone's clock to the target's, and is read back on the target's. A date
 * across a change of clocks from the start then keeps its time of day, as
 * the occurrence it names does, where a move by the same seconds would land
 * it an hour off, and a series that changes zone takes each date onto the
 * new zone's clock, whose changes may fall on other days than the old one's.
 * A date written on the source clock moves from its reading as written, so
 * one written at a time the clocks skip, such as 02:30 on New York's 10
 * March 2024, moves from 02:30 rather than the 01:30 its instant reads, and
 * goes on naming the occurrence it names; one written on the target clock is
 * written at its moved reading. A reading the clocks skip or read twice
 * falls where timestampAt puts it, which is where the server places the
 * series' own occurrence then. The Android client moves them the same way.
 */
function shifting(
  from: number,
  to: number,
  zone: { source: string; target: string },
  timezone: string,
  clocks: { from?: number; to?: number } = {}
): Shift {
  const distance =
    (clocks.to ?? reading(to, zone.target)) -
    (clocks.from ?? reading(from, zone.source))
  const still =
    distance === 0 && currentZone(zone.source) === currentZone(zone.target)
  const base = (seconds: number, item?: Property) =>
    live(item, seconds, zone.source, timezone) ?? reading(seconds, zone.source)
  const shift = ((seconds: number, item?: Property) =>
    still
      ? seconds
      : placing(base(seconds, item) + distance, zone.target)) as Shift
  shift.clock = (seconds, item) => {
    const own = /^\d{8}T\d{6}$/.test(item.value.trim())
      ? (item.params?.TZID?.[0] ?? timezone)
      : null
    if (own === null || currentZone(own) !== currentZone(zone.target))
      return null
    return parted(base(seconds, item) + distance)
  }
  shift.still = still
  return shift
}

/**
 * The zone a series repeats in, as the start `dtstart` names it: its own
 * zone, the user's for a floating series, and UTC for one written in UTC. A
 * series of whole days repeats in the user's zone, whose midnights its days
 * are read at (propertyInstant).
 */
function repeats(dtstart: Property | undefined, timezone: string): string {
  if (!dtstart || /^\d{8}$/.test(dtstart.value.trim())) return timezone
  const zone = dtstart.params?.TZID?.[0]
  if (zone) return zone
  return isFloating(dtstart) ? timezone : 'UTC'
}

/**
 * The zone `master`'s series repeats in and the one it repeats in once
 * `draft` rewrites it, which writes its start as startProperty does: the
 * editor may set another zone in the same save as it moves the series.
 */
function zoning(
  master: Component,
  draft: EventDraft,
  timezone: string
): { source: string; target: string } {
  return {
    source: repeats(property(master, 'DTSTART'), timezone),
    target: repeats(startProperty(draft, master), timezone),
  }
}

/**
 * The instant a series' master begins, or null for a component without a
 * readable DTSTART.
 */
function masterStart(master: Component, timezone: string): number | null {
  return propertyInstant(property(master, 'DTSTART'), timezone)?.seconds ?? null
}

/**
 * The draft of the occurrence at `start`, as the editor holds it, moved back
 * onto its series' start, which is what saving it to the whole series writes:
 * the series' start moves by as far as the clock moved the occurrence from
 * its place in the series, from the clock where the series repeated to the
 * one where the draft has it repeat (shifting), and both ends move with it,
 * so the draft keeps its length. An occurrence moved across a change of
 * clocks from its place, or into a zone whose clocks change on other days,
 * then moves the series by the days and time of day the clock moved, not by
 * the seconds, which are an hour off. The series' start is read as it is
 * written, so one written at a time the clocks skip, such as 02:30 on New
 * York's 10 March 2024, keeps that reading where it lands, as its end does
 * where its reading places at the moved end. The move is measured from the
 * occurrence's reading in the series (occurred), which the editor opens it
 * at, to the draft's own as written, so an occurrence at 02:30 that day
 * moved to 03:30, or only to another zone, takes the series there and not
 * an hour further. A draft already on the series' start is as it is. The
 * Android client moves its form back the same way (landing).
 */
function seriesDraft(
  draft: EventDraft,
  master: Component,
  start: number,
  timezone: string,
  given?: string
): EventDraft {
  const first = masterStart(master, timezone)
  if (first === null) return draft
  const begins = draftInstants(draft).start
  const zone = zoning(master, draft, timezone)
  const own = componentDraft(master, draft.calendar, timezone)
  if (draft.allday || own.allday) {
    return movedDraft(
      draft,
      shifting(start, begins, zone, timezone)(first) - begins
    )
  }
  const written = live(
    property(master, 'DTSTART'),
    first,
    zone.source,
    timezone
  )
  const base = written ?? reading(first, zone.source)
  // From the occurrence's reading in the series, which the form opens it at
  // (occurrenceDraft), to the draft's own as written.
  const from =
    occurred(master, start, zone.source, timezone, given) ??
    reading(start, zone.source)
  const to =
    live(startProperty(draft, master), begins, zone.target, timezone) ??
    reading(begins, zone.target)
  const distance = to - from
  const opens = parted(base + distance)
  const lands = placing(base + distance, zone.target)
  if (lands === begins) return draft
  const moved = movedDraft(draft, lands - begins)
  const closes = parted(clocked(own.finish, own.finishTime) + distance)
  const kept =
    timestampAt(closes.day, closes.minutes, moved.zone.finish) ===
    draftInstants(moved).finish
  return {
    ...moved,
    start: opens.day,
    startTime: opens.minutes,
    ...(kept ? { finish: closes.day, finishTime: closes.minutes } : {}),
  }
}

/**
 * A draft of the series as it stands at the occurrence starting at `start`:
 * the master's own draft with its dates moved onto that occurrence. This is
 * what a change to this occurrence and the ones after it starts from. Its
 * start reads as the series writes the occurrence (occurred), so one the
 * clocks skip, such as 02:30 on New York's 10 March 2024 for a series at
 * 02:30, opens at 02:30, as the series' first occurrence does, not at the
 * 01:30 its instant reads; its end reads likewise where that reading
 * places at the occurrence's end. `given` is the reading the listing gives
 * it where its zone skips it, taken first (occurred). The Android client
 * opens an occurrence the same way (opening).
 */
export function occurrenceDraft(
  master: Component,
  start: number,
  calendar: string,
  timezone: string,
  given?: string
): EventDraft {
  const draft = componentDraft(master, calendar, timezone)
  const moved = drawnDraft(master, start, calendar, timezone)
  if (draft.allday) return moved
  const zone = repeats(property(master, 'DTSTART'), timezone)
  const clock = occurred(master, start, zone, timezone, given)
  if (
    clock === undefined ||
    currentZone(zone) !== currentZone(draft.zone.start)
  ) {
    return moved
  }
  const distance = clock - clocked(draft.start, draft.startTime)
  const opens = parted(clock)
  const closes = parted(clocked(draft.finish, draft.finishTime) + distance)
  const kept =
    timestampAt(closes.day, closes.minutes, moved.zone.finish) ===
    draftInstants(moved).finish
  return {
    ...moved,
    start: opens.day,
    startTime: opens.minutes,
    ...(kept ? { finish: closes.day, finishTime: closes.minutes } : {}),
  }
}

/**
 * Whether a timed draft is written at a reading its instants do not read,
 * at either end, such as 02:30 on New York's 10 March 2024, which the
 * server places at 01:30 in winter time.
 */
export function skewed(draft: EventDraft): boolean {
  if (draft.allday) return false
  const instants = draftInstants(draft)
  const reads = (day: string, minutes: number, seconds: number, zone: string) =>
    zonedDay(new Date(seconds * 1000), zone) === day &&
    zonedMinutes(new Date(seconds * 1000), zone) === minutes
  return !(
    reads(draft.start, draft.startTime, instants.start, draft.zone.start) &&
    reads(draft.finish, draft.finishTime, instants.finish, draft.zone.finish)
  )
}

/**
 * Where a move that `change` makes of a draft, given the occurrence dragged
 * as the editor opens it (`opened`), puts the occurrence of `master`'s
 * series starting at `start`: the instants of its draft (occurrenceDraft)
 * once changed, which is where the series' own move puts it. Only where its
 * instants would place it elsewhere: when the series writes it at a reading
 * its instants do not read, such as 02:30 on New York's 10 March 2024, or,
 * with `every`, for every occurrence, as when the occurrence dragged is
 * such a one and the move is measured from its reading. Null otherwise, and
 * for one the change makes all day. `given` is the reading the listing
 * gives the occurrence (occurrenceDraft).
 */
export function landed(
  master: Component,
  start: number,
  calendar: string,
  timezone: string,
  change: (draft: EventDraft, opened: EventDraft) => EventDraft,
  opened: EventDraft,
  every = false,
  given?: string
): { start: number; finish: number } | null {
  const own = occurrenceDraft(master, start, calendar, timezone, given)
  if (own.allday || (!every && !skewed(own))) return null
  const moved = change(own, opened)
  return moved.allday ? null : draftInstants(moved)
}

/**
 * `draft` moved by as far as the clock moved the occurrence dragged, as the
 * editor opens it (`opened`), to the reading the drop at `start` names on
 * the draft's clock: by the days and time of day between, so one written at
 * a time the clocks skip, such as 02:30 on New York's 10 March 2024, which
 * the server places at 01:30 in winter time, moves from 02:30. Its end
 * follows `length` seconds after its start. The Android client moves a form
 * the same way (dropped).
 */
export function droppedDraft(
  draft: EventDraft,
  opened: EventDraft,
  start: number,
  length: number
): EventDraft {
  const zone = draft.zone.start
  // A reading to the minute, as a draft holds one.
  const minute = (seconds: number) =>
    Math.floor(reading(seconds, zone) / 60) * 60
  const from =
    currentZone(opened.zone.start) === currentZone(zone)
      ? clocked(opened.start, opened.startTime)
      : minute(draftInstants(opened).start)
  const clock = clocked(draft.start, draft.startTime) + minute(start) - from
  const opens = parted(clock)
  const ends = new Date((placing(clock, zone) + length) * 1000)
  return {
    ...draft,
    allday: false,
    start: opens.day,
    startTime: opens.minutes,
    finish: zonedDay(ends, draft.zone.finish),
    finishTime: zonedMinutes(ends, draft.zone.finish),
  }
}

/**
 * The draft of the occurrence starting at `start` as its instants read: the
 * master's own draft moved onto it by the seconds between. A drag of one
 * occurrence alone lands where it is drawn, so it starts from this rather
 * than from occurrenceDraft.
 */
export function drawnDraft(
  master: Component,
  start: number,
  calendar: string,
  timezone: string
): EventDraft {
  const draft = componentDraft(master, calendar, timezone)
  const first = masterStart(master, timezone)
  return first === null ? draft : movedDraft(draft, start - first)
}

/**
 * The draft the editor opens an occurrence of a series on, as the Android
 * editor does: the occurrence's own override where it has one, else the
 * master moved onto the occurrence, so the form shows the day that was
 * opened. An override carries no rule, so its draft takes the series' own,
 * which "All events" and "This and following" keep and "This event" drops.
 * An event that does not repeat reads as it is. `given` is the reading the
 * listing gives the occurrence (occurrenceDraft).
 */
export function openedDraft(
  components: Component[],
  start: number,
  calendar: string,
  timezone: string,
  recurring: boolean,
  given?: string
): EventDraft | null {
  const master = masterComponent(components)
  if (!master) return null
  if (!recurring) return componentDraft(master, calendar, timezone)
  const own = overrideComponent(components, start, timezone)
  if (!own) return occurrenceDraft(master, start, calendar, timezone, given)
  return {
    ...componentDraft(own, calendar, timezone),
    repeat: componentDraft(master, calendar, timezone).repeat,
  }
}

/**
 * What saving the editor's draft for the occurrence at `start` writes. The
 * draft holds that occurrence's dates (openedDraft), so "All events" first
 * moves it back onto the series' start (seriesDraft): the series lands where
 * the form puts this occurrence, measured from its place in the series. The
 * draft also replaces the occurrence's own override, if it had one, rather
 * than leaving it over the series. `given` is the reading the listing gives
 * the occurrence (occurred).
 */
export function savedComponents(
  components: Component[],
  draft: EventDraft,
  scope: Scope,
  start: number,
  timezone: string,
  given?: string
): Component[] {
  const master = masterComponent(components)
  if (scope !== 'all' || !master) {
    return editedComponents(components, draft, scope, start, timezone)
  }
  const written = seriesDraft(draft, master, start, timezone, given)
  return editedComponents(
    replaced(components, start, timezone),
    written,
    'all',
    start,
    timezone
  )
}

/**
 * The two events saving the editor's draft for "This and following" writes,
 * as splitSeries builds them, less the override of the occurrence the draft
 * was opened on, which the new series' first occurrence now describes. Null
 * on the series' first occurrence, as splitSeries. `given` is the reading
 * the listing gives the occurrence (occurred).
 */
export function savedSplit(
  components: Component[],
  draft: EventDraft,
  start: number,
  timezone: string,
  given?: string
): { before: Component[]; after: Component[] } | null {
  return splitSeries(
    replaced(components, start, timezone),
    draft,
    start,
    timezone,
    given
  )
}

/**
 * The event without the override of the occurrence at `start`. Only the
 * editor drops it: a drag starts from the master and moves the override
 * along with its occurrence.
 */
function replaced(
  components: Component[],
  start: number,
  timezone: string
): Component[] {
  const own = overrideComponent(components, start, timezone)
  return own ? components.filter((item) => item !== own) : components
}

/** Each value of a list-valued date property, with the instant it names. */
function dateList(
  item: Property,
  timezone: string
): { value: string; seconds: number | null }[] {
  return item.value.split(',').map((value) => ({
    value: value.trim(),
    seconds: propertyInstant({ ...item, value }, timezone)?.seconds ?? null,
  }))
}

/**
 * A value in the form another value of the same property takes: a whole
 * day, a UTC instant, or a local time in the property's zone.
 */
function valueLike(
  sample: Property,
  seconds: number,
  timezone: string
): string {
  const first = sample.value.split(',')[0].trim()
  const zone = sample.params?.TZID?.[0] ?? ''
  const date = new Date(seconds * 1000)
  if (/^\d{8}$/.test(first)) return dateValue(zonedDay(date, zone || timezone))
  if (first.endsWith('Z')) return utcValue(seconds)
  return dateTimeValue(
    zonedDay(date, zone || timezone),
    zonedMinutes(date, zone || timezone)
  )
}

/**
 * The master's list-valued dates, RDATE and EXDATE, kept to one side of a
 * cut: `before` keeps those naming instants before `start`, `after` the rest,
 * each moved as `shift` moves it (shifting): at its moved reading where it is
 * written in the zone the series now repeats in, so one written at a time
 * the clocks skip goes on naming the occurrence it names, else as its moved
 * instant reads. Each date is written as a property of its own under the
 * parameters of the one it came from, never as a list.
 */
function cutDates(
  properties: Property[],
  start: number,
  shift: Shift,
  timezone: string
): { before: Property[]; after: Property[] } {
  const before: Property[] = []
  const after: Property[] = []
  for (const item of properties) {
    if (item.name !== 'RDATE' && item.name !== 'EXDATE') {
      before.push(item)
      after.push(item)
      continue
    }
    for (const entry of dateList(item, timezone)) {
      if (!entry.value) continue
      if (entry.seconds === null || entry.seconds < start) {
        before.push({ ...item, value: entry.value })
        continue
      }
      const single = { ...item, value: entry.value }
      const clock = shift.clock(entry.seconds, single)
      after.push({
        ...item,
        value: clock
          ? dateTimeValue(clock.day, clock.minutes)
          : valueLike(item, shift(entry.seconds, single), timezone),
      })
    }
  }
  return { before, after }
}

/**
 * The series cut to end just before the occurrence at `start`: the master's
 * rule gains an UNTIL there and loses any COUNT, and the overrides and listed
 * dates from that occurrence on are dropped. A series of listed dates alone,
 * with no rule, keeps those before the occurrence. Null when the occurrence
 * is the series' first, since nothing would be left, or when the event is no
 * series. The Android client cuts a series the same way (truncated).
 */
export function truncatedSeries(
  components: Component[],
  start: number,
  timezone: string
): Component[] | null {
  const master = masterComponent(components)
  if (!master) return null
  const rule = propertyValue(master, 'RRULE')
  const first = masterStart(master, timezone)
  if (
    (!rule && !property(master, 'RDATE')) ||
    first === null ||
    start <= first
  ) {
    return null
  }
  const dtstart = property(master, 'DTSTART')!
  const zone = dtstart.params?.TZID?.[0] ?? ''
  // UNTIL is inclusive, and takes the form of DTSTART: the day before for
  // a whole-day series, otherwise the second before, in UTC, or as the
  // clock reads for a floating series, whose UNTIL must float too.
  const until = /^\d{8}$/.test(dtstart.value)
    ? dateValue(addDays(zonedDay(new Date(start * 1000), zone || timezone), -1))
    : isFloating(dtstart)
      ? floatingValue(start - 1, timezone)
      : utcValue(start - 1)
  const parts = rule.split(';').filter((part) => !/^(UNTIL|COUNT)=/i.test(part))
  parts.push(`UNTIL=${until}`)
  const { before } = cutDates(
    master.properties,
    start,
    shifting(start, start, { source: 'UTC', target: 'UTC' }, timezone),
    timezone
  )
  const properties = before.map((item) =>
    item.name === 'RRULE' ? { ...item, value: parts.join(';') } : item
  )
  const kept = components.filter((item) => {
    if (item === master) return false
    if (item.name !== 'VEVENT') return true
    const id = property(item, 'RECURRENCE-ID')
    const instant = id ? propertyInstant(id, timezone) : null
    return instant === null || instant.seconds < start
  })
  return [{ ...master, properties }, ...kept]
}

/**
 * An edit of the occurrence at `start` and every one after it: the series is
 * cut in two. `before` is the old event, ending just before the occurrence;
 * `after` is a new event whose master is `draft`, the series as it now goes
 * on from there, so the draft's dates are where this occurrence lands. The
 * old overrides and listed dates from the cut onwards move to the new event,
 * shifted as the draft shifted the occurrence, by the clock where the series
 * repeated onto the one where it now repeats (shifting), and its rule keeps
 * the old one's end; a COUNT is left for the server to shorten by the
 * occurrences the old event keeps. Null when the occurrence is the series'
 * first, which makes the edit one of the whole series. `given` is the
 * reading the listing gives the occurrence (occurred).
 */
export function splitSeries(
  components: Component[],
  draft: EventDraft,
  start: number,
  timezone: string,
  given?: string
): { before: Component[]; after: Component[] } | null {
  const before = truncatedSeries(components, start, timezone)
  const master = masterComponent(components)
  if (!before || !master) return null
  // Measured from the occurrence's reading in the series to the new
  // series' start as it is written, as editedComponents measures a move.
  const zone = zoning(master, draft, timezone)
  const begins = draftInstants(draft).start
  const head = draftComponent(draft, master)
  const shift = shifting(start, begins, zone, timezone, {
    from: occurred(master, start, zone.source, timezone, given),
    to: live(property(head, 'DTSTART'), begins, zone.target, timezone),
  })
  const { after: dates } = cutDates(master.properties, start, shift, timezone)
  const listed = dates.filter(
    (item) => item.name === 'RDATE' || item.name === 'EXDATE'
  )
  const properties = [
    ...head.properties.filter(
      (item) => item.name !== 'RDATE' && item.name !== 'EXDATE'
    ),
    ...listed,
  ]
  const carried = carriedOverrides(
    components,
    master,
    head,
    start,
    shift,
    draft.calendar,
    timezone
  )
  return { before, after: [{ ...head, properties }, ...carried] }
}

/**
 * The overrides of occurrences at or after `from`, following a master that
 * moved as `shift` moves a date (shifting): each keeps its own title and
 * zones, moves by the same shift, its start and its end each, and names its
 * occurrence, moved likewise, as the new master does. Each is moved from its
 * reading as written, so one written at a time the clocks skip goes on
 * naming the occurrence it replaces, and is written at its moved reading
 * where it is written in the zone the series now repeats in.
 */
function carriedOverrides(
  components: Component[],
  master: Component,
  head: Component,
  from: number,
  shift: Shift,
  calendar: string,
  timezone: string
): Component[] {
  const series = new Set(['RECURRENCE-ID', 'RRULE', 'RDATE', 'EXDATE'])
  const out: Component[] = []
  for (const item of components) {
    if (item === master || item.name !== 'VEVENT') continue
    const id = property(item, 'RECURRENCE-ID')
    const instant = id ? propertyInstant(id, timezone) : null
    if (!id || instant === null || instant.seconds < from) continue
    const occurrence = shift(instant.seconds, id)
    const named = shift.clock(instant.seconds, id)
    // An override stays as it is while its occurrence does, by instant and
    // by reading: one moved from 01:45 to 02:45 on a day the clocks skip
    // from 02:00 to 03:00 names the same instant, at a new reading.
    if (
      occurrence === instant.seconds &&
      (!named || dateTimeValue(named.day, named.minutes) === id.value.trim())
    ) {
      out.push(item)
      continue
    }
    const read = componentDraft(item, calendar, timezone)
    const opens = property(item, 'DTSTART')
    const closes = property(item, 'DTEND')
    const moved = shiftedDraft(
      read,
      (seconds) => shift(seconds, opens),
      (seconds) => shift(seconds, closes)
    )
    // Each end written on the series' clock keeps its moved reading, which
    // may be one the clocks skip; where it reads its own instant, as
    // shiftedDraft reads it, the two agree.
    const { start, finish } = draftInstants(read)
    const first = read.allday || !opens ? null : shift.clock(start, opens)
    const last = read.allday || !closes ? null : shift.clock(finish, closes)
    const own = {
      ...moved,
      ...(first ? { start: first.day, startTime: first.minutes } : {}),
      ...(last ? { finish: last.day, finishTime: last.minutes } : {}),
    }
    const rewritten = draftComponent({ ...own, repeat: emptyRepeat() }, item)
    out.push({
      ...rewritten,
      properties: [
        ...rewritten.properties.filter((entry) => !series.has(entry.name)),
        recurrenceIdentifier(head, occurrence, timezone, named),
      ],
    })
  }
  return out
}

// --- Copying ---

/**
 * The draft a copy of an occurrence opens the editor on: for "This event",
 * the occurrence alone, its own override where it has one and otherwise
 * the master moved onto it, with no repeat; for "All events", the whole
 * series as its master describes it. Null without a master to copy.
 * `given` is the reading the listing gives the occurrence (occurrenceDraft).
 */
export function copyDraft(
  components: Component[],
  start: number,
  calendar: string,
  timezone: string,
  scope: 'one' | 'all',
  given?: string
): EventDraft | null {
  const master = masterComponent(components)
  if (!master) return null
  if (scope === 'all') return componentDraft(master, calendar, timezone)
  const override = overrideComponent(components, start, timezone)
  const own = override
    ? componentDraft(override, calendar, timezone)
    : occurrenceDraft(master, start, calendar, timezone, given)
  return { ...own, repeat: emptyRepeat() }
}

/**
 * The draft a copy opens on when the editor holds changes not yet saved: the
 * form as it stands, so nothing typed is lost, while the stored event is left
 * as it is. A one-off event copies as the form reads. The form of a series
 * holds the opened occurrence's dates (openedDraft), so "This event" copies it
 * where it is, with no repeat, and "All events" moves it back to the series'
 * start as saving does (seriesDraft), override or not. `given` is the
 * reading the listing gives the occurrence (occurred).
 */
export function formCopy(
  draft: EventDraft,
  components: Component[],
  start: number,
  timezone: string,
  scope: 'one' | 'all',
  recurring: boolean,
  given?: string
): EventDraft {
  const master = masterComponent(components)
  if (!recurring || !master) return draft
  if (scope === 'one') return { ...draft, repeat: emptyRepeat() }
  return seriesDraft(draft, master, start, timezone, given)
}

/**
 * The zone an end of an occurrence as the listing gives it (Instance.zone)
 * is shown in apart from the user's own: the one it was written in, unless
 * it names none or UTC, under any of UTC's names. UTC is how a client writes
 * an instant, not a place's clock, so an occurrence written in it reads, and
 * moves on its own, in the user's zone; only a series moved whole or from
 * one occurrence on keeps to it, as it repeats in it.
 */
export function regional(zone: string | undefined): string | undefined {
  if (!zone) return undefined
  try {
    const named = new Intl.DateTimeFormat('en-US', { timeZone: zone }) // i18n-format-ok: resolves the zone's name, formats nothing
    return named.resolvedOptions().timeZone === 'UTC' ? undefined : zone
  } catch {
    return zone
  }
}

/**
 * `draft` moved `days` days as one occurrence alone moves: each end written
 * in UTC by `timezone`'s clock, the user's, so it keeps the time of day it
 * is drawn at there across a change of clocks (regional), and each other end
 * by its own. The ends stay written in the zones they were.
 */
export function clockedDraft(
  draft: EventDraft,
  days: number,
  timezone: string
): EventDraft {
  const instants = draftInstants(draft)
  const end = (day: string, minutes: number, seconds: number, zone: string) => {
    if (regional(zone)) return { day: addDays(day, days), minutes }
    const at = new Date(seconds * 1000)
    const moved = new Date(
      timestampAt(
        addDays(zonedDay(at, timezone), days),
        zonedMinutes(at, timezone),
        timezone
      ) * 1000
    )
    return { day: zonedDay(moved, zone), minutes: zonedMinutes(moved, zone) }
  }
  const opens = end(
    draft.start,
    draft.startTime,
    instants.start,
    draft.zone.start
  )
  const closes = end(
    draft.finish,
    draft.finishTime,
    instants.finish,
    draft.zone.finish
  )
  return {
    ...draft,
    start: opens.day,
    startTime: opens.minutes,
    finish: closes.day,
    finishTime: closes.minutes,
  }
}

/**
 * The zones the ends of an occurrence as the listing gives it read in when
 * the views show events in their own: each end's own, but the user's,
 * `timezone`, for one written in UTC (regional), and "" for a floating one.
 */
export function shownZone(
  zone: { start: string; finish: string } | undefined,
  timezone: string
): { start: string; finish: string } | undefined {
  if (!zone) return undefined
  const end = (name: string) => (name ? (regional(name) ?? timezone) : '')
  return { start: end(zone.start), finish: end(zone.finish) }
}

/**
 * The draft a copy of an occurrence with no stored event to read opens on,
 * such as a subscribed calendar's or a derived birthday: what the listing
 * itself says about it, as one event. A timed occurrence keeps each end in
 * the zone it was written in, as a copy of a stored event does: an end
 * without one, UTC or floating, is read in the user's zone (regional), and
 * an end without one of its own follows the start.
 */
export function instanceDraft(
  instance: {
    summary: string
    location: string
    description: string
    start: number
    finish: number
    allday: boolean
    date?: string
    zone?: { start: string; finish: string }
  },
  calendar: string,
  reminder: number,
  timezone: string
): EventDraft {
  const begins = new Date(instance.start * 1000)
  const ends = new Date(instance.finish * 1000)
  const zone = regional(instance.zone?.start) ?? timezone
  const finishZone = instance.zone?.finish
    ? (regional(instance.zone.finish) ?? timezone)
    : zone
  // An all-day occurrence is listed by its date and runs to the midnight
  // after its last day, so its last day is one short of its length.
  const date = instance.date ?? zonedDay(begins, timezone)
  const days = Math.max(
    1,
    Math.round((instance.finish - instance.start) / 86400)
  )
  return {
    title: instance.summary,
    calendar,
    allday: instance.allday,
    start: instance.allday ? date : zonedDay(begins, zone),
    startTime: instance.allday ? 0 : zonedMinutes(begins, zone),
    finish: instance.allday
      ? addDays(date, days - 1)
      : zonedDay(ends, finishZone),
    finishTime: instance.allday ? 0 : zonedMinutes(ends, finishZone),
    zone: { start: zone, finish: finishZone },
    location: instance.location,
    colour: '',
    url: '',
    tentative: false,
    description: descriptionText(instance.description),
    original: instance.description,
    repeat: emptyRepeat(),
    reminders: defaultReminders(reminder),
  }
}

// --- New events ---

/**
 * What the next new event takes from the last one saved on this device:
 * whether it was all-day, which only "New event" has nothing else to go on
 * for, and the zones of its two ends, so a run of events entered for a trip
 * reads in the trip's zone. Nothing else carries over.
 */
export interface Remembered {
  allday: boolean
  zone: { start: string; finish: string } | null
}

export const REMEMBERED: Remembered = { allday: false, zone: null }

/** What a saved new event leaves for the next one. */
export function remembered(draft: EventDraft): Remembered {
  return { allday: draft.allday, zone: { ...draft.zone } }
}

/**
 * Where a new event with no time of its own starts on `day`: at the next
 * whole hour when the day is today, at the start of the working hours on any
 * other day, and at tomorrow's working hours once today has no whole hour
 * left. `now` is the minutes past midnight today.
 */
export function defaultStart(
  day: string,
  today: string,
  now: number,
  hours: { start: number }
): { day: string; minutes: number } {
  if (day !== today) return { day, minutes: hours.start * 60 }
  const next = Math.floor(now / 60) + 1
  if (next > 23) return { day: addDays(today, 1), minutes: hours.start * 60 }
  return { day, minutes: next * 60 }
}

/**
 * The times an all-day event starting on `day` holds beneath it, which
 * turning all-day off gives it, in minutes past midnight: where a new event
 * on that day would start, and `duration` minutes later on its last day, held
 * to that day's last minute. Its days never move, so today with no whole hour
 * left starts at the working hours. The Android client gives the same.
 */
export function beneath(
  day: string,
  today: string,
  now: number,
  hours: { start: number },
  duration: number
): { start: number; finish: number } {
  const start = defaultStart(day, today, now, hours).minutes
  return { start, finish: Math.min(start + duration, 24 * 60 - 1) }
}

/**
 * An all-day draft holding the times [beneath] its first day, which turning
 * all-day off gives it; a timed draft as it is.
 */
export function underneath(
  draft: EventDraft,
  today: string,
  now: number,
  hours: { start: number },
  duration: number
): EventDraft {
  if (!draft.allday) return draft
  const times = beneath(draft.start, today, now, hours, duration)
  return { ...draft, startTime: times.start, finishTime: times.finish }
}

/**
 * The day "New event" lands on: today when today is on screen, and otherwise
 * the day the view is on, since a user paging through another week is
 * planning that week. `from` and `days` are the range on screen.
 */
export function creationDay(
  today: string,
  date: string,
  from: string,
  days: number
): string {
  const offset = daysBetween(from, today)
  return offset >= 0 && offset < days ? today : date
}

/**
 * The calendar a new event opens on: the one the preferences name while the
 * user can still write to it, else the built-in default calendar, else the
 * first the user can write to.
 */
export function defaultCalendar(
  calendars: { id: string; readonly: boolean; default?: boolean }[],
  preference: string
): string {
  const writable = calendars.filter((calendar) => !calendar.readonly)
  return (
    (
      writable.find((calendar) => calendar.id === preference) ??
      writable.find((calendar) => calendar.default) ??
      writable[0]
    )?.id ?? ''
  )
}

/**
 * The draft a new event opens on: the span in unix seconds, read in the
 * zones the last new event used, so a tap at ten keeps its instant and the
 * editor shows it on the remembered clock.
 */
export function newDraft(
  from: number,
  to: number,
  options: {
    allday: boolean
    calendar: string
    reminder: number
    zone: { start: string; finish: string }
    /** The user's own zone, which the day clicked on was in. */
    user: string
  }
): EventDraft {
  const { zone } = options
  const begins = new Date(from * 1000)
  const ends = new Date(to * 1000)
  // An all-day event goes on the day that was clicked, which is the user's;
  // read in a remembered zone ahead of or behind it, it would land a day out.
  const day = (date: Date, own: string) =>
    zonedDay(date, options.allday ? options.user : own)
  return {
    title: '',
    calendar: options.calendar,
    allday: options.allday,
    start: day(begins, zone.start),
    startTime: zonedMinutes(begins, zone.start),
    finish: day(ends, zone.finish),
    finishTime: zonedMinutes(ends, zone.finish),
    zone: { ...zone },
    location: '',
    colour: '',
    url: '',
    tentative: false,
    description: '',
    original: '',
    repeat: emptyRepeat(),
    reminders: defaultReminders(options.reminder),
  }
}

/**
 * The draft with its start moved to `day` at `minutes`, and its end moved by
 * as much, so the event keeps its length: an end pushed past midnight lands
 * on the next day rather than stopping at the end of this one.
 */
export function shiftedStart(
  draft: EventDraft,
  day: string,
  minutes: number
): EventDraft {
  const end = draft.finishTime + (minutes - draft.startTime)
  const carry = Math.floor(end / 1440)
  return {
    ...draft,
    start: day,
    startTime: minutes,
    finish: addDays(draft.finish, daysBetween(draft.start, day) + carry),
    finishTime: end - carry * 1440,
  }
}

/**
 * The zones once the start's is set to `zone`: the end follows the start
 * while the two agree, under whichever of their names each was written.
 */
export function startZone(
  zones: { start: string; finish: string },
  zone: string
): { start: string; finish: string } {
  const together = currentZone(zones.finish) === currentZone(zones.start)
  return { start: zone, finish: together ? zone : zones.finish }
}

/**
 * The draft with its end no earlier than its start as instants. A zone
 * change keeps each end's clock reading, so an end zone chosen east of the
 * start can put the end before the start; the end then moves on by whole
 * days until it follows, which is where an eastbound arrival lands anyway.
 */
export function endAfterStart(draft: EventDraft): EventDraft {
  if (draft.allday) return draft
  let out = draft
  for (let step = 0; step < 3; step++) {
    const { start, finish } = draftInstants(out)
    if (finish >= start) return out
    const days = Math.max(1, Math.ceil((start - finish) / 86400))
    out = { ...out, finish: addDays(out.finish, days) }
  }
  return out
}
