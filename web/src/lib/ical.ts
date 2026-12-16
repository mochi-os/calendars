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
   * Weekly only: the weekday its weeks begin on (WKST), where the rule names
   * one, kept through a change to the settings, which do not show it.
   */
  week?: string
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
   * The instant an end was read at where its reading places elsewhere: on
   * the day the clocks go back, the second time a reading comes round,
   * which the reading alone names the first of (standing). An end still at
   * that reading in that zone is that instant, and is written at it: a start
   * in UTC form (stamped), an end as the time the event lasts, or in UTC form
   * in another zone than the start's (finishProperty). One moved to another
   * reading or zone is its reading, as a series' start is whatever it is
   * shown at (bare). Left out for an end with no such instant.
   */
  instants?: { start?: number; finish?: number }
  /**
   * The seconds past its minute each timed end is written at, which the form
   * does not show, as another client may write 09:00:30: kept through every
   * change, so each end is written there again. Left out for an end on the
   * minute.
   */
  seconds?: { start?: number; finish?: number }
  /**
   * The days, YYYY-MM-DD, the occurrence a monthly or yearly series is moved
   * by was moved from and to, which its rule follows (travelled): its start,
   * moved by months to a day the rule gives, does not say how far each day
   * of the month moves, or, moved on to the first month that has its day,
   * how many months.
   */
  carried?: { from: string; to: string }
  /**
   * The zone a floating event, one whose times name no zone, was read in:
   * while both ends are still in it the event is written floating again, and
   * once either is moved to another zone both are pinned, the other under
   * this zone, as an event floats at both ends or at neither. Left out for
   * any other event.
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

/**
 * Whether a weekday's place in its week, 0 to 6 from the week's start, moved
 * by a signed number of days, leaves that week (turned).
 */
function outside(place: number): boolean {
  return place < 0 || place > 6
}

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
    seconds:
      timestampAt(
        `${year}-${month}-${day}`,
        Number(hour) * 60 + Number(minute),
        zone || timezone
      ) + Number(second),
    allday: false,
    zone,
  }
}

// --- Repeat ---

/** The parts of a rule the editor's settings can hold. */
const PLAIN = new Set(['FREQ', 'INTERVAL', 'BYDAY', 'UNTIL', 'COUNT', 'WKST'])

/**
 * True when the editor's settings can say everything a rule says: a plain
 * frequency, an interval, weekdays on a weekly rule, and an end by date or
 * count, with the weekday its weeks begin on, which they keep unseen. A rule
 * with more, a BYMONTHDAY, a BYSETPOS, an ordinal weekday, is shown as
 * custom and kept as written.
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
  const week = fields.get('WKST')
  if (week !== undefined && !WEEKDAYS.includes(week.toUpperCase())) return false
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
  if (repeat.frequency === 'weekly' && repeat.week)
    parts.push(`WKST=${repeat.week}`)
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
  // Each part's name and value as written around any spaces.
  const fields = new Map<string, string>()
  for (const part of rule.split(';')) {
    const at = part.indexOf('=')
    if (at > 0) {
      fields.set(
        part.slice(0, at).trim().toUpperCase(),
        part.slice(at + 1).trim()
      )
    }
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
      // Each weekday once, though ordinals name it several times (1MO,3MO).
      .filter((day, index, all) => day >= 0 && all.indexOf(day) === index)
  }
  const week = fields.get('WKST')?.trim().toUpperCase()
  if (week && WEEKDAYS.includes(week)) out.week = week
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

/**
 * How an end at `seconds` reads on `zone`'s clock, its day and minutes,
 * with the instant itself where that reading places elsewhere: on the day
 * the clocks go back, the second time a reading comes round, which the
 * reading alone names the first of. London's 01:30Z on 27 October 2024
 * reads 01:30, which is 00:30Z (EventDraft.instants).
 */
function standing(
  seconds: number,
  zone: string
): { day: string; minutes: number; instant?: number } {
  const at = new Date(seconds * 1000)
  const day = zonedDay(at, zone)
  const minutes = zonedMinutes(at, zone)
  // To the minute, as a draft holds a reading.
  const minute = seconds - (((seconds % 60) + 60) % 60)
  return timestampAt(day, minutes, zone) === minute
    ? { day, minutes }
    : { day, minutes, instant: seconds }
}

/**
 * Whether `draft`'s start is written at its reading, whatever instant it is
 * shown at: a series', which repeats on its zone's clock, and a floating
 * one, which names no zone and has no form for an instant.
 */
function bare(draft: EventDraft): boolean {
  return (
    Boolean(draft.repeat.rule) ||
    draft.repeat.frequency !== 'never' ||
    floats(draft)
  )
}

/**
 * `draft` as one occurrence alone, with no repeat: what "This event" writes,
 * at the instants the draft shows.
 */
export function lone(draft: EventDraft): EventDraft {
  return { ...draft, repeat: emptyRepeat() }
}

/**
 * `draft` made all day, or timed again, as the editor's switch makes it. An
 * all-day draft's days are the user's, `timezone`'s, as componentDraft reads
 * them and the listing places them, so both its zones become the user's and
 * its midnights (draftInstants, savedStart) are where the listing has its
 * days; made timed again, it takes back the zones it had, `aside`, with the
 * times it kept beneath.
 */
export function alldayDraft(
  draft: EventDraft,
  allday: boolean,
  timezone: string,
  aside?: { start: string; finish: string }
): EventDraft {
  if (allday === draft.allday) return draft
  if (allday) {
    return { ...draft, allday, zone: { start: timezone, finish: timezone } }
  }
  return { ...draft, allday, zone: aside ?? draft.zone }
}

/**
 * The instant `draft` shows an end at where that is not the one its reading
 * names (EventDraft.instants): the end is timed, and still at the reading it
 * was read at in its zone. Undefined otherwise, for an end its reading
 * names.
 */
function noted(draft: EventDraft, end: 'start' | 'finish'): number | undefined {
  const instant = draft.instants?.[end]
  if (instant === undefined || draft.allday) return undefined
  const read = standing(instant, draft.zone[end])
  const [day, minutes] =
    end === 'start'
      ? [draft.start, draft.startTime]
      : [draft.finish, draft.finishTime]
  return read.instant !== undefined &&
    read.day === day &&
    read.minutes === minutes
    ? instant
    : undefined
}

/**
 * The instant an end of `draft` is held at, written there rather than at
 * the one its reading names (noted); none for a start written at its reading
 * (bare).
 */
function held(draft: EventDraft, end: 'start' | 'finish'): number | undefined {
  return end === 'start' && bare(draft) ? undefined : noted(draft, end)
}

/** The instants a timed draft's two ends are shown at (noted). */
function shown(draft: EventDraft): { start: number; finish: number } {
  return {
    start:
      noted(draft, 'start') ??
      timestampAt(draft.start, draft.startTime, draft.zone.start) +
        (draft.seconds?.start ?? 0),
    finish:
      noted(draft, 'finish') ??
      timestampAt(draft.finish, draft.finishTime, draft.zone.finish) +
        (draft.seconds?.finish ?? 0),
  }
}

/**
 * `draft` with its ends where it writes them: a start shown at the second
 * time its reading comes round, but written at that reading (bare), is at
 * the first, and its end as long after that as the draft shows it to last.
 * Any other draft is as it is.
 */
function settled(draft: EventDraft): EventDraft {
  if (!bare(draft) || noted(draft, 'start') === undefined) return draft
  const { start, finish } = shown(draft)
  const begins =
    timestampAt(draft.start, draft.startTime, draft.zone.start) +
    (draft.seconds?.start ?? 0)
  const closes = standing(begins + finish - start, draft.zone.finish)
  return holding(
    { ...draft, finish: closes.day, finishTime: closes.minutes },
    undefined,
    closes.instant
  )
}

/**
 * `draft` holding `start` and `finish` as the instants its ends were read
 * at (standing), and no others.
 */
function holding(
  draft: EventDraft,
  start?: number,
  finish?: number
): EventDraft {
  const out = { ...draft }
  delete out.instants
  if (start === undefined && finish === undefined) return out
  return {
    ...out,
    instants: {
      ...(start === undefined ? {} : { start }),
      ...(finish === undefined ? {} : { finish }),
    },
  }
}

/**
 * `draft` with the seconds past the minute of the instants `start` and
 * `finish` its ends are at: none where both are on the minute.
 */
function seconded(
  draft: EventDraft,
  start: number,
  finish: number
): EventDraft {
  const past = (seconds: number) => ((seconds % 60) + 60) % 60
  const out = { ...draft }
  delete out.seconds
  return past(start) || past(finish)
    ? { ...out, seconds: { start: past(start), finish: past(finish) } }
    : out
}

/**
 * `draft` with its ends at the instants `start` and `finish`, each read in
 * its own zone, seconds and all, and held where its reading places
 * elsewhere (standing), so an end at the second time a reading comes round
 * stays there.
 */
export function spannedDraft(
  draft: EventDraft,
  start: number,
  finish: number
): EventDraft {
  const opens = standing(start, draft.zone.start)
  const closes = standing(finish, draft.zone.finish)
  return holding(
    seconded(
      {
        ...draft,
        start: opens.day,
        startTime: opens.minutes,
        finish: closes.day,
        finishTime: closes.minutes,
      },
      start,
      finish
    ),
    opens.instant,
    closes.instant
  )
}

/**
 * The instants a timed draft's two ends are written at (settled), each read
 * in its own zone, or held where it is still at the reading it was read at
 * (noted).
 */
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
  return shown(settled(draft))
}

// --- Draft to components ---

/**
 * Whether the draft is written floating: its times were read floating, and
 * both its ends are still in the zone they were read in. Floating is the
 * event's, not an end's (RFC 5545 3.8.2.2: DTEND floats if and only if
 * DTSTART does), so one end moved to another zone pins both.
 */
function floats(draft: EventDraft): boolean {
  return (
    Boolean(draft.floating) &&
    draft.zone.start === draft.floating &&
    draft.zone.finish === draft.floating
  )
}

/**
 * A timed end of the draft, `name`, at `minutes` on `day` in `zone`: floating
 * while the draft floats (floats); in UTC form, which needs no zone of
 * its own, in UTC; at `instant`, in UTC form, for an end at the second time
 * its reading comes round (held), which its TZID and reading would name the
 * first of, though the zone it is shown in is lost, as UTC form does not say
 * it; and otherwise under the zone's TZID.
 */
function stamped(
  name: string,
  draft: EventDraft,
  day: string,
  minutes: number,
  zone: string,
  instant?: number,
  seconds = 0
): Property {
  const value = `${dateTimeValue(day, minutes).slice(0, -2)}${pad(seconds)}`
  if (floats(draft)) return { name, params: {}, value }
  if (instant !== undefined) {
    return { name, params: {}, value: utcValue(instant) }
  }
  if (zone === 'UTC') return { name, params: {}, value: `${value}Z` }
  return { name, params: { TZID: [zone] }, value }
}

function startProperty(draft: EventDraft): Property {
  if (draft.allday) {
    return {
      name: 'DTSTART',
      params: { VALUE: ['DATE'] },
      value: dateValue(draft.start),
    }
  }
  // A series' start keeps the zone the series repeats in (bare): in UTC form
  // it would repeat in UTC.
  return stamped(
    'DTSTART',
    draft,
    draft.start,
    draft.startTime,
    draft.zone.start,
    held(draft, 'start'),
    draft.seconds?.start
  )
}

function finishProperty(draft: EventDraft): Property {
  if (draft.allday) {
    // DTEND is exclusive, so a one-day event ends on the following day.
    return {
      name: 'DTEND',
      params: { VALUE: ['DATE'] },
      value: dateValue(addDays(draft.finish, 1)),
    }
  }
  // An end at the second time its reading comes round, which its reading
  // would name the first of, such as the end of an hour from London's first
  // 01:30 on 27 October 2024, is written as the time the event lasts where
  // it ends in the zone it starts in, which the event is then opened in
  // again. A floating end has no other form, as a floating event cannot end
  // in UTC. One in another zone is written in UTC (stamped).
  const own = settled(draft)
  const instant = held(own, 'finish')
  if (
    instant !== undefined &&
    (floats(own) ||
      currentZone(own.zone.finish) === currentZone(own.zone.start))
  ) {
    return {
      name: 'DURATION',
      params: {},
      value: durationValue(instant - draftInstants(own).start),
    }
  }
  return stamped(
    'DTEND',
    own,
    own.finish,
    own.finishTime,
    own.zone.finish,
    instant,
    own.seconds?.finish
  )
}

/** An exact DURATION value of `seconds`, in hours, minutes and seconds. */
function durationValue(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = total % 60
  const parts = [
    hours ? `${hours}H` : '',
    minutes ? `${minutes}M` : '',
    rest || (!hours && !minutes) ? `${rest}S` : '',
  ]
  return `PT${parts.join('')}`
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
  const rule = repeatRule(
    draft.repeat,
    draft.zone.start,
    draft.allday,
    floats(draft)
  )
  // A series made not to repeat leaves its rule's exclusions and listed
  // dates behind, which would otherwise go on making it one. A series of
  // listed dates alone, with no rule, keeps them, as the repeat setting
  // cannot say them. The Android client drops them the same way.
  const unrepeated = !rule && Boolean(previous && property(previous, 'RRULE'))
  const kept = (previous?.properties ?? []).filter(
    (item) =>
      !MANAGED.has(item.name) &&
      !(edited && item.name.toUpperCase() === ALTERNATIVE) &&
      !(
        item.name === 'STATUS' &&
        (tentative || item.value.toUpperCase() === 'TENTATIVE')
      ) &&
      !(unrepeated && (item.name === 'RDATE' || item.name === 'EXDATE'))
  )
  const properties: Property[] = [
    { name: 'SUMMARY', params: {}, value: draft.title },
    startProperty(draft),
    finishProperty(draft),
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
  // as its instant does, held where that is the second time its reading
  // comes round (standing), as a DURATION's or a DTEND in UTC can be.
  const opens = allday ? null : stored(dtstart, zone, timezone)
  const closes =
    allday || !finish
      ? null
      : stored(property(component, 'DTEND'), finishZone, timezone)
  // A floating start is read as it is written; a floating end written as a
  // DURATION can end at the second time its reading comes round.
  const loose = allday || isFloating(dtstart)
  const begins = loose || opens ? undefined : standing(startSeconds, zone)
  const ends =
    allday || closes ? undefined : standing(finishSeconds, finishZone)
  const instants =
    begins?.instant === undefined && ends?.instant === undefined
      ? {}
      : {
          instants: {
            ...(begins?.instant === undefined ? {} : { start: begins.instant }),
            ...(ends?.instant === undefined ? {} : { finish: ends.instant }),
          },
        }
  // The seconds past its minute each timed end is written at.
  const past = (seconds: number) =>
    allday || !start ? 0 : ((seconds % 60) + 60) % 60
  const seconds =
    past(startSeconds) || past(finishSeconds)
      ? {
          seconds: {
            ...(past(startSeconds) ? { start: past(startSeconds) } : {}),
            ...(past(finishSeconds) ? { finish: past(finishSeconds) } : {}),
          },
        }
      : {}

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
    ...instants,
    ...seconds,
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

/** Whether a master repeats, by a rule or on dates it lists. */
function recurs(master: Component): boolean {
  return Boolean(property(master, 'RRULE') ?? property(master, 'RDATE'))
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
 * A RECURRENCE-ID naming the occurrence that starts at `start`, in the form
 * the master's own DTSTART uses so the two describe the same instant: a
 * floating series' as the clock reads in `timezone`, which it is read in. It
 * is the reading on the series' clock the occurrence is written at: `named`
 * where given, else the series' own (occurred), which may be one the clocks
 * skip, else the one its instant reads. Where that reading names another
 * instant, as for a date listed at the second 01:30 on London's 27 October
 * 2024, whose reading is the first's, it is the instant itself, in UTC. A
 * series of whole days names the occurrence by its date (dated). `given` is
 * the reading or the date the listing gives it.
 */
function recurrenceIdentifier(
  master: Component,
  start: number,
  timezone: string,
  named: { day: string; minutes: number } | null = null,
  given?: string
): Property {
  const dtstart = property(master, 'DTSTART')
  const zone = dtstart?.params?.TZID?.[0] ?? ''
  if (dtstart && /^\d{8}$/.test(dtstart.value)) {
    return {
      name: 'RECURRENCE-ID',
      params: { VALUE: ['DATE'] },
      value: dateValue(dated(start, zone || timezone, given)),
    }
  }
  const floating = isFloating(dtstart)
  const own = floating ? timezone : zone
  const seconds = ((start % 60) + 60) % 60
  const clock = !own
    ? undefined
    : named
      ? clocked(named.day, named.minutes) + seconds
      : (occurred(master, start, own, timezone, given) ?? reading(start, own))
  if (clock === undefined || placing(clock, own) !== start) {
    return { name: 'RECURRENCE-ID', params: {}, value: utcValue(start) }
  }
  return {
    name: 'RECURRENCE-ID',
    params: floating ? {} : { TZID: [zone] },
    value: readingValue({ ...parted(clock), seconds }),
  }
}

/**
 * The master with an EXDATE of its own for `start`, which removes that one
 * occurrence from the series. An EXDATE already there is left as it is: it
 * may hold its dates under other parameters, a UTC instant or another zone,
 * under which this date would be read wrong. `given` is what the listing
 * gives the occurrence (recurrenceIdentifier).
 */
function withException(
  master: Component,
  start: number,
  timezone: string,
  given?: string
): Component {
  const identifier = recurrenceIdentifier(master, start, timezone, null, given)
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
 * A move of a series to another day or time its rule cannot carry (motion):
 * "All events" and "This and following" refuse it, and write nothing.
 */
export class Unmovable extends Error {}

/**
 * The component list to send for an edit. "All events" rewrites the master and
 * keeps any overrides while it repeats; "This event" leaves the master alone
 * and writes an override for the one occurrence, replacing an earlier override
 * of it. `given` is what the listing gives the occurrence
 * (recurrenceIdentifier). An occurrence an override for this and future
 * occurrences governs, `governing`, keeps what the draft does not hold from
 * that override (governedDraft).
 */
export function editedComponents(
  components: Component[],
  draft: EventDraft,
  scope: Scope,
  start: number,
  timezone: string,
  given?: string,
  governing?: { override: number }
): Component[] {
  const master = masterComponent(components)
  if (!master) return [draftComponent(draft)]
  if (scope === 'all') {
    // A series that moved, or now repeats in another zone, takes its rule's
    // weekdays, overrides and listed dates along, by as far as the clock
    // moved its start, from the clock where it repeated to the one where it
    // repeats, measured between the starts as they are written, so a start
    // written at a time the clocks skip moves from its reading (motion).
    const move = motion(master, draft, timezone)
    const rewritten = draftComponent(move?.draft ?? draft, master)
    // A series made not to repeat has no occurrences left for its overrides
    // to replace, which would otherwise go on showing at their own times.
    if (recurs(master) && !recurs(rewritten)) {
      return [rewritten, ...components.filter((item) => item.name !== 'VEVENT')]
    }
    if (!move) {
      return [rewritten, ...components.filter((item) => item !== master)]
    }
    const shift = move.shift
    // Nothing moves where the start keeps its reading, but for a series made
    // all day, or timed, whose dates and overrides take its new form.
    const whole = (component: Component) =>
      /^\d{8}$/.test(propertyValue(component, 'DTSTART').trim())
    if (shift.still && whole(master) === whole(rewritten)) {
      return [rewritten, ...components.filter((item) => item !== master)]
    }
    // An exclusion or an override that named an occurrence and lands where
    // the series has none, as on a fifth Wednesday a month does not have,
    // goes: it would exclude nothing, or show the occurrence it changed
    // where the series has none. One that named none, as another client may
    // write, stays.
    const occurs = (component: Component, seconds: number, zone: string) =>
      names(component, seconds, zone, timezone) !== false
    const stripped: Component = {
      ...rewritten,
      properties: rewritten.properties.filter(
        (item) => item.name !== 'RDATE' && item.name !== 'EXDATE'
      ),
    }
    const kept = (from: number, to: number) =>
      !occurs(master, from, move.zone.source) ||
      occurs(stripped, to, move.zone.target)
    const { after: dates } = cutDates(
      master.properties,
      -Infinity,
      shift,
      timezone,
      kept,
      stripped
    )
    const head: Component = {
      ...stripped,
      properties: [
        ...stripped.properties,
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
        timezone,
        (from, to) =>
          !occurs(master, from, move.zone.source) ||
          occurs(head, to, move.zone.target)
      ),
    ]
  }
  const existing = overrideComponent(components, start, timezone)
  const ruling =
    governing && overrideComponent(components, governing.override, timezone)
  // An override carries no rule of its own: it describes one occurrence.
  const single = draftComponent(lone(draft), existing ?? ruling ?? master)
  const identifier = recurrenceIdentifier(master, start, timezone, null, given)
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
  // An override for this and future occurrences found here goes on
  // governing the later ones from the next (reanchored).
  const rest = components.filter((item) => item !== existing)
  const onward = existing
    ? reanchored(components, master, existing, start, timezone)
    : null
  return [...rest, override, ...(onward ? [onward] : [])]
}

/**
 * The component list to send when one occurrence of a series is deleted: the
 * master gains an exception for it and any override of it is dropped, but
 * an override for this and future occurrences, which goes on governing the
 * later ones from the next (reanchored). `given` is what the listing gives
 * the occurrence (recurrenceIdentifier).
 */
export function deletedOccurrence(
  components: Component[],
  start: number,
  timezone: string,
  given?: string
): Component[] | null {
  const master = masterComponent(components)
  if (!master) return null
  const existing = overrideComponent(components, start, timezone)
  const onward = existing
    ? reanchored(components, master, existing, start, timezone)
    : null
  return [
    ...components
      .filter((item) => item !== existing)
      .map((item) =>
        item === master ? withException(item, start, timezone, given) : item
      ),
    ...(onward ? [onward] : []),
  ]
}

/** Whether an override's RECURRENCE-ID carries RANGE=THISANDFUTURE. */
function ranged(component: Component): boolean {
  const range = property(component, 'RECURRENCE-ID')?.params?.RANGE?.[0]
  return range?.toUpperCase() === 'THISANDFUTURE'
}

/**
 * `found`, the override of the occurrence at `start`, where it is one for
 * this and future occurrences, moved on to the next occurrence it governs:
 * the series' next after `start` that no override names, its RECURRENCE-ID
 * and its own start and end moved on the series' clock as far as that
 * occurrence is from this one, its RANGE kept (carriedOverrides), so every
 * later occurrence is listed as before while this one is written alone.
 * Null for an override of this occurrence alone, and where the override
 * governs none after it: the series ends first, or another override for
 * this and future occurrences takes over first. A series whose rule this
 * client does not read finds no next occurrence, so the override goes with
 * this one, as it did before. The Android client does the same.
 */
function reanchored(
  components: Component[],
  master: Component,
  found: Component,
  start: number,
  timezone: string
): Component | null {
  if (!ranged(found)) return null
  const dtstart = property(master, 'DTSTART')
  const zone = repeats(dtstart, timezone)
  const named = (item: Component) => {
    const id = property(item, 'RECURRENCE-ID')
    return id ? (propertyInstant(id, timezone)?.seconds ?? null) : null
  }
  let next = start
  for (let tries = 0; tries <= components.length; tries++) {
    const after = following(master, next, zone, timezone)
    if (after <= next) return null
    next = after
    if (!overrideComponent(components, next, timezone)) break
  }
  if (next === start || overrideComponent(components, next, timezone))
    return null
  const taken = components.some((item) => {
    if (item === found || item.name !== 'VEVENT' || !ranged(item)) return false
    const at = named(item)
    return at !== null && at > start && at <= next
  })
  if (taken) return null
  const step = shifting(
    start,
    next,
    { source: zone, target: zone },
    timezone,
    { whole: /^\d{8}$/.test(dtstart?.value.trim() ?? '') }
  )
  const [moved] = carriedOverrides(
    [found],
    master,
    master,
    -Infinity,
    step,
    '',
    timezone
  )
  return moved ?? null
}

// --- Splitting a series ---

/** The draft with both ends moved by `seconds`, its length and zones kept. */
export function movedDraft(draft: EventDraft, seconds: number): EventDraft {
  if (seconds === 0) return draft
  return shiftedDraft(draft, (instant) => instant + seconds)
}

/**
 * The draft with each end moved as `shift` moves its instant, its end as
 * `ending` does where given, then read in its own zone (spannedDraft). An
 * all-day draft moves by whole days, as many as its first day moved, so a
 * change of clocks between its first day and its last cannot move the last
 * a day further than the first.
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
  return spannedDraft(draft, shift(start), ending(finish))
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
 * The date an all-day occurrence listed at `start` falls on: `given`, the
 * date the listing gives it (Instance.date), where it is one; else the day
 * of `start` in `zone`, where its midnight is placed. Havana's clocks skip
 * midnight on 9 March 2025: that day's occurrence starts at 01:00, after the
 * gap, and is the 9th's.
 */
function dated(start: number, zone: string, given?: string): string {
  const date = given?.trim()
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) return date
  return zonedDay(new Date(start * 1000), zone)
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

/** A reading as the listing gives one (readingOf), "YYYYMMDDTHHMMSS". */
export function readingValue(at: {
  day: string
  minutes: number
  seconds: number
}): string {
  return dateTimeValue(at.day, at.minutes).slice(0, -2) + pad(at.seconds)
}

/**
 * The reading the occurrence of `master`'s series at `start` is written at
 * on `zone`'s clock: the series' start's time of day on the occurrence's
 * day, where the start is written on that clock and the reading names
 * `start`. An occurrence the clocks skip, such as 02:30 on New York's 10
 * March 2024 for a series at 02:30, which is placed at 03:30, can be written
 * on the day before the one its instant reads, as one at 23:30 is where the
 * clocks go from 23:00 to midnight, so each is tried. Where the clocks skip
 * a whole day, as Kiritimati's did on 31 December 1994, that day's reading
 * and the next day's name the same instant, and the occurrence is on the
 * day the series' rule or listed dates give (generates); on the instant's
 * own day where both or neither are. Undefined otherwise, as for a date the
 * series lists at another time of day, or at the second time the clocks
 * read its own. The listing gives the reading itself where the zone
 * skips it (Instance.reading), `given`, which is taken first: it holds where
 * the series cannot, as for a listed date at another time of day or an
 * occurrence a later override moved.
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
  const found = [day, day - 1]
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
  ) => { day: string; minutes: number; seconds: number } | null
  still: boolean
  /** How far on the clock a date at `seconds`, written as `item`, moves. */
  by: (seconds: number, item?: Property) => number
  /** How many days on the clock the day of a date at `seconds` moves. */
  days: (seconds: number, item?: Property) => number
  /** The shift moving every date `distance` on the clock, as this one's zones do. */
  along: (distance: number) => Shift
  /** Where a date at `seconds` lands, or null where its rule leaves it none. */
  lands: (seconds: number, item?: Property) => number | null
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
 * March 2024, moves from 02:30 rather than the 03:30 its instant reads, and
 * goes on naming the occurrence it names; one written on the target clock is
 * written at its moved reading. A reading the clocks skip or read twice
 * falls where timestampAt puts it, which is where the server places the
 * series' own occurrence then. A whole day, which is the user's, as its
 * instant is, moves as its day at the start's time of day does on the
 * source zone's clock, an occurrence there, and is the day that lands on, so
 * a timed series in another zone takes it to the day its occurrence lands
 * on, and one whose turned rule lands it on no day leaves it none. A whole
 * day of a series of whole days, `clocks.whole`, is the series' own: it
 * moves from its midnight as far as the start, onto the clock the series
 * now repeats on, at the time of day the start lands at where it is made
 * timed. A timed series made all day, `clocks.allday`, takes each date to
 * the start of its day on its clock, as many days on as its start's day
 * moves (motion). The Android client moves them the same way.
 * `map` gives the reading a date lands at where that is not as far on as
 * the start's, or null where it lands nowhere, which `lands` answers and the
 * shift itself takes as far on as the start (motion).
 */
function shifting(
  from: number,
  to: number,
  zone: { source: string; target: string },
  timezone: string,
  clocks: {
    from?: number
    to?: number
    whole?: boolean
    allday?: boolean
  } = {},
  map?: (clock: number) => number | null | undefined
): Shift {
  const opens = clocks.from ?? reading(from, zone.source)
  const closes = clocks.to ?? reading(to, zone.target)
  const distance = closes - opens
  const midnight = (clock: number) => clocked(parted(clock).day, 0)
  // A timed series made all day, `clocks.allday`, takes each date to the
  // start of its day as many days on as the start's day moves.
  const days = midnight(closes) - midnight(opens)
  const still =
    distance === 0 &&
    !map &&
    currentZone(zone.source) === currentZone(zone.target)
  // A whole day is the user's, as its instant is, read at its midnight,
  // though the clocks skip it, and moves as its day at the start's time of
  // day does; one of a timed series, `day`, is the day that lands on.
  const whole = (item?: Property) =>
    item !== undefined && /^\d{8}$/.test(item.value.trim())
  const day = (item?: Property) => whole(item) && !clocks.whole
  const base = (seconds: number, item?: Property) =>
    whole(item)
      ? clocked(dated(seconds, timezone), 0) + opens - midnight(opens)
      : (live(item, seconds, zone.source, timezone) ??
        reading(seconds, zone.source))
  const goes = (clock: number) =>
    map?.(clock) ?? (clocks.allday ? midnight(clock) + days : clock + distance)
  const land = (clock: number, item?: Property) =>
    day(item) ? midnight(goes(clock)) : goes(clock)
  const shift = ((seconds: number, item?: Property) =>
    still
      ? seconds
      : placing(
          land(base(seconds, item), item),
          day(item) ? timezone : zone.target
        )) as Shift
  shift.clock = (seconds, item) => {
    const own = /^\d{8}T\d{6}$/.test(item.value.trim())
      ? (item.params?.TZID?.[0] ?? timezone)
      : null
    if (own === null || currentZone(own) !== currentZone(zone.target))
      return null
    const clock = land(base(seconds, item), item)
    return { ...parted(clock), seconds: ((clock % 60) + 60) % 60 }
  }
  shift.still = still
  shift.by = (seconds, item) =>
    still ? 0 : goes(base(seconds, item)) - base(seconds, item)
  shift.days = (seconds, item) =>
    still
      ? 0
      : daysBetween(
          parted(base(seconds, item)).day,
          parted(goes(base(seconds, item))).day
        )
  shift.along = (moved) =>
    shifting(from, to, zone, timezone, { from: 0, to: moved })
  shift.lands = (seconds, item) =>
    !still && map?.(base(seconds, item)) === null ? null : shift(seconds, item)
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
 * `draft` rewrites it, which writes its start as startProperty does, though
 * one held at an instant (held) still moves on its zone's clock: the editor
 * may set another zone in the same save as it moves the series.
 */
function zoning(
  master: Component,
  draft: EventDraft,
  timezone: string
): { source: string; target: string } {
  return {
    source: repeats(property(master, 'DTSTART'), timezone),
    target: repeats(startProperty(holding(draft)), timezone),
  }
}

/** The weekday of `day`, YYYY-MM-DD, 0 for Sunday. */
function weekdayOf(day: string): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay()
}

/**
 * Which such weekday `day` is of its month, or of its year with `yearly`,
 * counted from the first and from the last, as an ordinal BYDAY counts
 * (RFC 5545 3.3.10): 8 October 2024 is the second Tuesday, and the fourth
 * from the end, -4.
 */
function ordinalOf(
  day: string,
  yearly: boolean
): { forward: number; backward: number } {
  const [year, month, date] = day.split('-').map(Number)
  const at = yearly ? daysBetween(`${year}-01-01`, day) + 1 : date
  const count = yearly
    ? daysBetween(`${year}-01-01`, `${year + 1}-01-01`)
    : new Date(Date.UTC(year, month, 0)).getUTCDate()
  return {
    forward: Math.floor((at - 1) / 7) + 1,
    backward: -(Math.floor((count - at) / 7) + 1),
  }
}

/**
 * The day the `nth` `weekday` (0 for Sunday) is of `month` of `year`, or
 * of the year where `month` is undefined, counted from the last where `nth`
 * is negative. Undefined where there is none, as for a fifth Monday.
 */
function ordinalDay(
  year: number,
  month: number | undefined,
  nth: number,
  weekday: number
): string | undefined {
  const opens = `${year}-${pad(month ?? 1)}-01`
  const closes =
    month === undefined || month === 12
      ? `${year + 1}-01-01`
      : `${year}-${pad(month + 1)}-01`
  const count = daysBetween(opens, closes)
  const at =
    nth > 0
      ? ((weekday - weekdayOf(opens) + 7) % 7) + 7 * (nth - 1)
      : count -
        1 -
        ((weekdayOf(addDays(closes, -1)) - weekday + 7) % 7) +
        7 * (nth + 1)
  return at >= 0 && at < count ? addDays(opens, at) : undefined
}

/**
 * `rule` with the days it names moved for a series whose start moves from
 * the day `from` to the day `to`, YYYY-MM-DD on the clock it repeats on, so
 * it goes on giving its start. Each weekday it names moves as many days, of
 * its week, month or year. A weekly rule's week starts as it did, unless it
 * groups its weekdays, every other week or by their position within it, and
 * one would cross its start: then its start (WKST) moves with them, so each
 * week keeps its days. Each day of the month it names moves as far as the
 * day of the month does, one counted from the month's end as far as the day
 * counted from it where the day moved is one so counted, a daily or weekly
 * rule's as many days, while each that moves stays within the 28 every
 * month has, counted from its start or its end. One naming one weekday of
 * its month, or of its year, such as the second Tuesday or the last Friday,
 * which the day moved is, names the one it is moved to, counted the same
 * way; with `day`, the day an occurrence of it on a day lands on: the one
 * the rule now names in the month, or the year, as far on as the start's,
 * each counted within its own year, undefined where the month has none, as
 * for a fifth Wednesday. A monthly or yearly one picking its days by their
 * day of the month alone, named or its start's, lands each occurrence as
 * many months on, on its day of the month moved as far as the start's,
 * counted from the end for one it counts from there (`day`), none in a
 * month without it. One giving one day a month and naming `from`'s month
 * alone names the month `to` is in. `refused` where the rule names days the
 * move cannot carry: days of the year, weeks, positions but within a week,
 * several ordinal weekdays, one beside plain weekdays or days of the month,
 * one the day moved is not, a day of the month past the 28 or across its
 * start or end, weekdays beside days of the month, or a month other than
 * one alone that its one day a month follows, for a move into another
 * month, or weekdays of a rule repeating more often than daily (motion). A
 * rule naming no day, whose start gives them, is as it is. The day moved is
 * `from`, or where given the occurrence the start was moved by, `across`,
 * from its day to its new one (travelled): its days of the month, from the
 * start and from the end, its weekday of the month or year, and its months,
 * say how far the rule's days and its occurrences move, which the start's
 * own move, onto the day the rule gives, does not; one moved within its day
 * leaves the rule's days as written, each occurrence on its own day.
 */
function turned(
  rule: string,
  from: string,
  to: string,
  across?: { from: string; to: string }
): {
  rule: string
  day?: (day: string) => string | undefined
  refused?: boolean
} {
  const parts = rule.split(';')
  const named = (part: string) => part.split('=')[0].trim().toUpperCase()
  const get = (name: string) => {
    const found = parts.find((part) => named(part) === name)
    return found
      ?.slice(found.indexOf('=') + 1)
      .trim()
      .toUpperCase()
  }
  // Each part changed where the rule has it, after them those it has not.
  const write = (changes: Record<string, string>) =>
    [
      ...parts.map((part) =>
        named(part) in changes
          ? `${part.split('=')[0]}=${changes[named(part)]}`
          : part
      ),
      ...Object.keys(changes)
        .filter((name) => !parts.some((part) => named(part) === name))
        .map((name) => `${name}=${changes[name]}`),
    ].join(';')
  // An occurrence moved within its day leaves the rule's days as they are,
  // each occurrence on its own day, though the start moves to its first.
  if (across && across.from === across.to) {
    return {
      rule,
      day: (on: string) => {
        const [year, month, date] = on.split('-').map(Number)
        return `${year}-${pad(month)}-${pad(date)}`
      },
    }
  }
  const days = daysBetween(from, to)
  if (days === 0) return { rule }
  const refused = { rule, refused: true }
  const frequency = get('FREQ')
  const byday = get('BYDAY')
  const tokens = byday ? byday.split(',').map((token) => token.trim()) : []
  const plain = tokens.every((token) => WEEKDAYS.includes(token))
  const weekly = frequency === 'WEEKLY'
  // Days of the year or weeks of it cannot move, nor positions but in a
  // week whose start moves with its weekdays (below).
  if (get('BYYEARDAY') !== undefined || get('BYWEEKNO') !== undefined)
    return refused
  if (get('BYSETPOS') !== undefined && !(weekly && tokens.length && plain))
    return refused
  const changes: Record<string, string> = {}
  const first = Number(from.split('-')[0])
  const last = Number(to.split('-')[0])
  // The occurrence moved, from its day to its new one.
  const [older, newer] = [across?.from ?? from, across?.to ?? to].map((day) =>
    day.split('-').map(Number)
  )
  const monthly = frequency === 'MONTHLY' || frequency === 'YEARLY'
  // Days of the month move as far as the occurrence's day of the month does,
  // a monthly or yearly rule's, counted from its end for one counted from
  // it, a daily or weekly one's as many days, each that moves while it stays
  // within the 28 every month has, counted from its start or its end.
  const monthdays = get('BYMONTHDAY')?.split(',').map(Number)
  const end = (year: number, month: number, day: number) =>
    day - new Date(Date.UTC(year, month, 0)).getUTCDate() - 1
  // Whether a day is one the rule counts from its month's end alone.
  const counted = (year: number, month: number, day: number) =>
    monthdays !== undefined &&
    !monthdays.includes(day) &&
    monthdays.includes(end(year, month, day))
  const forward = monthly ? newer[2] - older[2] : days
  // Those counted from the end move as far as the occurrence's day counted
  // from its end, where the occurrence is one of them, else as far as its
  // day counted from the start.
  const backward =
    monthly && counted(older[0], older[1], older[2])
      ? end(newer[0], newer[1], newer[2]) - end(older[0], older[1], older[2])
      : forward
  const within = (value: number, sign: number) =>
    sign > 0 ? value >= 1 && value <= 28 : value >= -28 && value <= -1
  const shifted = monthdays?.map(
    (value) => value + (value > 0 ? forward : backward)
  )
  if (
    monthdays &&
    shifted &&
    shifted.some((value, index) => value !== monthdays[index])
  ) {
    if (
      monthdays.some(
        (value, index) =>
          shifted[index] !== value &&
          (!within(value, Math.sign(value)) ||
            !within(shifted[index], Math.sign(value)))
      )
    ) {
      return refused
    }
    changes.BYMONTHDAY = shifted.join(',')
  }
  // A monthly or yearly rule giving one day of its month: one ordinal
  // weekday, one day of the month, or its start's day.
  const ordinal = tokens.length === 1 && !plain
  const single =
    monthly &&
    (ordinal || (!tokens.length && (!monthdays || monthdays.length === 1)))
  // The months it moves its occurrences by.
  const moved = (newer[0] - older[0]) * 12 + newer[1] - older[1]
  // Its one month, the occurrence's, follows a move into another, where it
  // gives one day of it.
  const months = get('BYMONTH')?.split(',').map(Number)
  if (months && moved % 12 !== 0) {
    if (!single || months.length !== 1 || months[0] !== older[1]) return refused
    changes.BYMONTH = String(newer[1])
  }
  // Weekdays beside days of the month, such as Friday the 13th, give other
  // days in another month.
  if (monthdays && tokens.length && moved !== 0) return refused
  if (!tokens.length) {
    if (!monthly || get('BYSETPOS') !== undefined)
      return { rule: write(changes) }
    // Each occurrence of a monthly or yearly one, on a day of the month it
    // names or its start's, lands in its month as many months on, on that
    // day moved as far as the start's, counted from the end for one counted
    // from it: none where that month has no such day.
    // `on` may name a day a short month lacks, counted from its end, as the
    // 30th last of February, at or below its first (travelled).
    const day = (on: string) => {
      const match = /^(\d+)-(\d+)-(-?\d+)$/.exec(on)
      if (!match) return undefined
      const [year, month, date] = match.slice(1).map(Number)
      const index = year * 12 + month - 1 + moved
      const [y, m] = [Math.floor(index / 12), (index % 12) + 1]
      const length = new Date(Date.UTC(y, m, 0)).getUTCDate()
      const at = counted(year, month, date)
        ? length + 1 + end(year, month, date) + backward
        : date + forward
      return at >= 1 && at <= length ? `${y}-${pad(m)}-${pad(at)}` : undefined
    }
    return { rule: write(changes), day }
  }
  // Weekdays of a rule repeating more often than daily are not moved.
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(frequency ?? ''))
    return refused
  const by = ((days % 7) + 7) % 7
  const rotated = (token: string) =>
    WEEKDAYS[(WEEKDAYS.indexOf(token) + by) % 7]
  // Every such weekday moves as many days, of its week, month or year.
  if (plain) {
    changes.BYDAY = tokens.map(rotated).join(',')
    // Where its weeks group its weekdays, every other week or by their
    // position within the week, the week moves with them (WKST) once one
    // would cross its start, forward or back: each week keeps its days.
    const grouped =
      Number(get('INTERVAL') ?? 1) > 1 || get('BYSETPOS') !== undefined
    const week = WEEKDAYS.indexOf(get('WKST') ?? 'MO')
    const crosses = tokens.some((token) =>
      outside(((WEEKDAYS.indexOf(token) - week + 7) % 7) + (days % 7))
    )
    if (weekly && grouped && crosses)
      changes.WKST = rotated(get('WKST') ?? 'MO')
    return { rule: write(changes) }
  }
  const match = /^([+-]?\d{1,2})(SU|MO|TU|WE|TH|FR|SA)$/.exec(tokens[0])
  if (
    (frequency !== 'MONTHLY' && frequency !== 'YEARLY') ||
    tokens.length !== 1 ||
    !match ||
    !Number(match[1]) ||
    monthdays
  ) {
    return refused
  }
  const nth = Number(match[1])
  const yearly = frequency === 'YEARLY' && !months
  // Judged on the occurrence moved, which the rule gives, where it is known.
  const opened = across?.from ?? from
  const closed = across?.to ?? to
  const was = ordinalOf(opened, yearly)
  if (
    weekdayOf(opened) !== WEEKDAYS.indexOf(match[2]) ||
    (nth > 0 ? was.forward : was.backward) !== nth
  ) {
    return refused
  }
  const now = ordinalOf(closed, yearly)
  const position = nth > 0 ? now.forward : now.backward
  const weekday = weekdayOf(closed)
  changes.BYDAY = `${position}${WEEKDAYS[weekday]}`
  const day = (on: string) => {
    const [year, month] = on.split('-').map(Number)
    if (frequency === 'YEARLY') {
      // One counted within its year lands in the year as many on as the
      // occurrence's; one within a month, in the year its month lands in.
      const within = months ? (moved % 12 !== 0 ? newer[1] : month) : undefined
      const years = yearly
        ? newer[0] - older[0]
        : across === undefined
          ? last - first
          : Math.floor((month - 1 + moved) / 12)
      return ordinalDay(year + years, within, position, weekday)
    }
    const index = year * 12 + month - 1 + moved
    return ordinalDay(
      Math.floor(index / 12),
      (index % 12) + 1,
      position,
      weekday
    )
  }
  return { rule: write(changes), day }
}

/**
 * Where a monthly or yearly series by `rule` starting at the reading `clock`
 * starts once its occurrence at `from` is moved to `to`, readings on the
 * clock it repeats on, and that occurrence's days (`carried`): where the
 * rule, turned, carries its start (turned), or its first occurrence where it
 * does not give its start, as many months on, on its day of the month moved
 * as far or the ordinal weekday the rule then names, at its time of day
 * moved as far as `from`'s; where that month has no such day, as
 * 30 February, in the first month on that has it, by the rule's interval and
 * among the months it names, a day counted from the month's end counted so
 * in each. A daily or weekly series whose rule does not give its start,
 * its occurrence moved within its day, starts where its first occurrence
 * lands, moved as far. Undefined for any other rule or move, or where the
 * rule does not give `from`, at its time of day to the minute, as for a
 * date it lists, on a day the rule gives or not: the start then moves as
 * far as the occurrence did (seriesDraft). Unmovable where no month in 120
 * of its steps has the day.
 */
function travelled(
  rule: string,
  from: number,
  to: number,
  clock: number
): { clock: number; carried: { from: string; to: string } } | undefined {
  const frequency = frequencyOf(rule)
  const daily = /^(DAILY|WEEKLY)$/.test(frequency)
  if ((!daily && !/^(MONTHLY|YEARLY)$/.test(frequency)) || malformed(rule))
    return undefined
  const time = (value: number) => ((value % 86400) + 86400) % 86400
  const named = (part: string) => part.split('=')[0].trim().toUpperCase()
  const value = (name: string) =>
    rule
      .split(';')
      .find((part) => named(part) === name)
      ?.split('=')[1]
  // Its rule gives the occurrence, at its time to the minute: one listed at
  // another time on a day the rule gives moves it by as many days.
  if (minutely(rule, clock, from) !== true) return undefined
  // An occurrence that does not move leaves it as it is.
  if (from === to) return undefined
  const carried = { from: parted(from).day, to: parted(to).day }
  // A daily or weekly series moves by days, but one whose rule does not give
  // its start, moved within its day, moves it to where its first occurrence
  // lands, as a monthly or yearly one's does.
  if (
    daily &&
    (carried.from !== carried.to || gives(rule, clock, clock) === true)
  )
    return undefined
  // One moved within its day keeps the rule's days, a start it does not
  // give going to its first occurrence's day.
  const turn =
    carried.from === carried.to
      ? {
          refused: false,
          day: (on: string) => {
            const [y, m, d] = on.split('-').map(Number)
            return `${y}-${pad(m)}-${pad(d)}`
          },
        }
      : turned(rule, carried.from, carried.to)
  if (turn.refused || !turn.day) return undefined
  // A start its rule does not give goes where its first occurrence lands.
  const real =
    gives(rule, clock, clock) === true
      ? clock
      : upcoming(rule, clock, clock - 1, 'UTC', 'UTC', new Set())
  if (real === undefined) return undefined
  const interval = Number(value('INTERVAL') ?? 1)
  const period = (frequency === 'YEARLY' ? 12 : 1) * interval
  const months =
    frequency === 'MONTHLY'
      ? value('BYMONTH')?.split(',').map(Number)
      : undefined
  const monthdays = value('BYMONTHDAY')?.split(',').map(Number)
  const length = (year: number, month: number) =>
    new Date(Date.UTC(year, month, 0)).getUTCDate()
  const [year, month, date] = parted(real).day.split('-').map(Number)
  // A start counted from its month's end, which its rule names so.
  const counted =
    monthdays !== undefined &&
    !monthdays.includes(date) &&
    monthdays.includes(date - length(year, month) - 1)
  for (let step = 0; step < 120; step++) {
    const index = year * 12 + month - 1 + step * period
    const [y, m] = [Math.floor(index / 12), (index % 12) + 1]
    if (months && !months.includes(m)) continue
    const on = `${y}-${pad(m)}-${counted ? length(y, m) + date - length(year, month) : date}`
    const day = turn.day(on)
    if (day !== undefined) {
      return {
        clock: clocked(day, 0) + time(real) + time(to) - time(from),
        carried,
      }
    }
  }
  throw new Unmovable()
}

/**
 * `draft`, a series', with its start moved by the days its occurrence on
 * the day `from` is moved to the day `to`, YYYY-MM-DD, its end following:
 * where its rule carries it, as many months on for a monthly or yearly one
 * (travelled), else as many days on. `minutes` is the time of day the
 * occurrence is at on the series' clock, at which its rule must give it,
 * the start's where not given: one listed at another time moves it by days.
 */
export function carriedDraft(
  draft: EventDraft,
  from: string,
  to: string,
  minutes?: number
): EventDraft {
  // A series of whole days is read at its midnights.
  const own = draft.allday ? 0 : draft.startTime
  const at = draft.allday ? 0 : (minutes ?? own)
  const travel = travelled(
    draft.repeat.rule,
    clocked(from, at),
    clocked(to, at),
    clocked(draft.start, own)
  )
  if (travel === undefined) {
    return shiftedStart(
      draft,
      addDays(draft.start, daysBetween(from, to)),
      draft.startTime
    )
  }
  // A start its rule does not give takes its first occurrence's time too.
  const lands = parted(travel.clock)
  return {
    ...shiftedStart(
      draft,
      lands.day,
      draft.allday ? draft.startTime : lands.minutes
    ),
    carried: travel.carried,
  }
}

/** The frequency `rule` names, in capitals: '' for none. */
function frequencyOf(rule: string): string {
  const part = rule
    .split(';')
    .find((item) => item.split('=')[0].trim().toUpperCase() === 'FREQ')
  return (
    part
      ?.slice(part.indexOf('=') + 1)
      .trim()
      .toUpperCase() ?? ''
  )
}

/**
 * What `rule` gives, as text two rules giving the same share: its
 * frequency, its interval, one where it names none, and each part picking
 * days or times, its values in order. Its end and week start are left out
 * (motion).
 */
function meaning(rule: string): string {
  const fields = new Map<string, string>([['INTERVAL', '1']])
  for (const part of rule.split(';')) {
    const at = part.indexOf('=')
    if (at <= 0) continue
    const name = part.slice(0, at).trim().toUpperCase()
    if (name !== 'FREQ' && name !== 'INTERVAL' && !name.startsWith('BY'))
      continue
    const values = part
      .slice(at + 1)
      .split(',')
      .map((item) => item.trim().toUpperCase())
      .map((item) => (/^[+-]?\d+$/.test(item) ? String(Number(item)) : item))
      .sort()
    fields.set(name, values.join(','))
  }
  return [...fields.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, value]) => `${name}=${value}`)
    .join(';')
}

/**
 * Whether `rule` does not read as a rule: one with a space within it, naming
 * no frequency or one not of the seven, with an empty item in a list, a
 * number that is not a whole number, or that is out of its part's range, or
 * a weekday it does not know. An empty part names nothing. A move of its
 * series is refused (motion). The Android client reads one the same way.
 */
function malformed(rule: string): boolean {
  if (/\s/.test(rule.trim())) return true
  const fields = new Map<string, string>()
  for (const part of rule.trim().split(';')) {
    if (!part) continue
    const at = part.indexOf('=')
    if (at <= 0) return true
    fields.set(
      part.slice(0, at).toUpperCase(),
      part.slice(at + 1).toUpperCase()
    )
  }
  const frequencies = [
    'SECONDLY',
    'MINUTELY',
    'HOURLY',
    'DAILY',
    'WEEKLY',
    'MONTHLY',
    'YEARLY',
  ]
  if (!frequencies.includes(fields.get('FREQ') ?? '')) return true
  // Each numbered part's least and most, and whether it counts from the end.
  const ranges: [string, number, number, boolean][] = [
    ['BYHOUR', 0, 23, false],
    ['BYMINUTE', 0, 59, false],
    ['BYSECOND', 0, 59, false],
    ['BYMONTH', 1, 12, false],
    ['BYMONTHDAY', 1, 31, true],
    ['BYYEARDAY', 1, 366, true],
    ['BYWEEKNO', 1, 53, true],
    ['BYSETPOS', 1, 366, true],
  ]
  for (const [name, least, most, signed] of ranges) {
    const value = fields.get(name)
    if (value === undefined) continue
    for (const item of value.split(',')) {
      if (!(signed ? /^[+-]?\d+$/ : /^\d+$/).test(item)) return true
      const size = Math.abs(Number(item))
      if (size < least || size > most) return true
    }
  }
  const byday = fields.get('BYDAY')
  if (
    byday !== undefined &&
    byday.split(',').some((item) => {
      const match = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(item)
      const nth = match?.[1] === undefined ? 1 : Math.abs(Number(match[1]))
      return !match || nth < 1 || nth > 53
    })
  ) {
    return true
  }
  const week = fields.get('WKST')
  if (week !== undefined && !WEEKDAYS.includes(week)) return true
  for (const name of ['INTERVAL', 'COUNT']) {
    const value = fields.get(name)
    if (value !== undefined && (!/^\d+$/.test(value) || Number(value) < 1))
      return true
  }
  return false
}

/**
 * `rule` for a series made all day from one whose start reads `start`:
 * without the times of day it names where they name the start's own alone,
 * as a rule of whole days names none (RFC 5545 3.3.10); null where it names
 * other times, as several a day, or repeats more often than daily, which no
 * series of whole days can (motion). Without `start`, as for one begun at a
 * date listed at another time, its own time is the rule's, which each part
 * must then name alone.
 */
function daylong(rule: string, start?: number): string | null {
  if (/^(HOURLY|MINUTELY|SECONDLY)$/.test(frequencyOf(rule))) return null
  const parts = rule.split(';')
  const named = (part: string) => part.split('=')[0].trim().toUpperCase()
  for (const [name, size, most] of TIMES) {
    const part = parts.find((item) => named(item) === name)
    if (part === undefined) continue
    const values = part
      .slice(part.indexOf('=') + 1)
      .split(',')
      .map((value) => Number(value.trim()))
    const own =
      start === undefined
        ? values[0]
        : Math.floor((((start % 86400) + 86400) % 86400) / size) % most
    if (values.some((value) => value !== own)) return null
  }
  return parts
    .filter((part) => !TIMES.some(([name]) => named(part) === name))
    .join(';')
}

/**
 * `rule` with the times of day it names (BYHOUR, BYMINUTE, BYSECOND) moved
 * as far as its series' start moves, from the reading `from` to `to`, so
 * each occurrence moves with it. A part it does not name is that of `start`,
 * the reading its series' start is written at, and then of `to`, where the
 * start moves; it is named where `to` would not give it, as for a cut at a
 * date listed at another minute. Null where the times it would name cannot
 * say so: where one lands on another day than `from` does, the day the cut
 * or the start moves to, while the rule picks its days, by weekday, day of
 * the month or year, week, month, position, any other part, every so many
 * days, or a frequency longer than daily, as 23:00 on weekdays moved to
 * 01:00, or 09:00 on them moved from a date listed at 15:00 to 01:00 the
 * next day; or where the moved times are not each hour at each minute and
 * second it names: the move is then refused (motion). A daily rule picking
 * no days gives each time every day, so a time moved past midnight is its
 * next day's. A daily or longer rule naming no time is as it is. One
 * repeating more often than daily, hourly, every minute or every second,
 * gives every value of a part it does not name where it steps by that part
 * or a smaller one, and its start's of a finer one; it names none it did
 * not, refusing a move that would need one, keeps its times on the steps it
 * counts from its start, and is as it is moved whole days. Its times cross
 * midnight as a daily rule's do, where it names nothing but its frequency,
 * interval, end, week start and times. The Android client moves them the
 * same way.
 */
function clocking(
  rule: string,
  from: number,
  to: number,
  start = from
): string | null {
  const parts = rule.split(';')
  const named = (part: string) => part.split('=')[0].trim().toUpperCase()
  const get = (name: string) => {
    const found = parts.find((part) => named(part) === name)
    return found?.slice(found.indexOf('=') + 1).trim()
  }
  const distance = to - from
  const frequency = get('FREQ')?.toUpperCase() ?? ''
  // The seconds a rule repeating more often than daily steps by.
  const steps: Record<string, number | undefined> = {
    HOURLY: 3600,
    MINUTELY: 60,
    SECONDLY: 1,
  }
  const step = steps[frequency]
  const days = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']
  if (step === undefined) {
    if (
      !days.includes(frequency) ||
      TIMES.every(([name]) => get(name) === undefined)
    ) {
      return rule
    }
  } else if (distance % 86400 === 0) {
    return rule
  }
  const time = (clock: number) => ((clock % 86400) + 86400) % 86400
  const unit = (clock: number, size: number, most: number) =>
    Math.floor(time(clock) / size) % most
  // Each time of day it gives: every hour at every minute and second.
  const times = (lists: number[][]) =>
    lists[0].flatMap((hour) =>
      lists[1].flatMap((minute) =>
        lists[2].map((second) => hour * 3600 + minute * 60 + second)
      )
    )
  // A part it does not name is its start's, but where it steps by it or by
  // less, as hours do for an hourly rule: there it is every hour, minute or
  // second.
  const every = (size: number) => step !== undefined && size >= step
  const all = (most: number) => [...Array(most).keys()]
  const given = times(
    TIMES.map(
      ([name, size, most]) =>
        get(name)?.split(',').map(Number) ??
        (every(size) ? all(most) : [unit(start, size, most)])
    )
  )
  // A time landing on another day than `from` does lands on another day
  // than the rule's, unless the rule takes every day: a daily one naming no
  // more than its times and its end, or one more often than daily that
  // names nothing else either.
  const carry = (clock: number) => Math.floor((clock + distance) / 86400)
  const kept = ['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'WKST']
  const free =
    (step !== undefined ||
      (frequency === 'DAILY' && Number(get('INTERVAL') ?? 1) === 1)) &&
    // An empty part, as a trailing separator leaves, names nothing.
    parts.every(
      (part) =>
        !part.trim() ||
        [...kept, ...TIMES.map(([name]) => name)].includes(named(part))
    )
  if (!free && given.some((clock) => carry(clock) !== carry(time(from))))
    return null
  // One stepping every so many hours, minutes or seconds from its start
  // keeps each occurrence on its steps: one carried into the next step,
  // where others are not, falls off them.
  if (step !== undefined && Number(get('INTERVAL') ?? 1) > 1) {
    const rest = ((distance % step) + step) % step
    const across = new Set(
      given.map((clock) => Math.floor(((clock % step) + rest) / step))
    )
    if (across.size > 1) return null
  }
  const moved = new Set(given.map((clock) => time(clock + distance)))
  const lists = TIMES.map(([, size, most]) =>
    [...new Set([...moved].map((clock) => unit(clock, size, most)))].sort(
      (a, b) => a - b
    )
  )
  const product = times(lists)
  if (
    product.length !== moved.size ||
    product.some((clock) => !moved.has(clock))
  )
    return null
  // A part it does not name is named where its new start would not give
  // it, in a daily or longer rule; one more often than daily names none, so
  // it refuses a move that would need one.
  const own = (size: number, most: number, index: number) =>
    every(size)
      ? lists[index].length === most
      : lists[index].length === 1 && lists[index][0] === unit(to, size, most)
  const added = TIMES.flatMap(([name, size, most], index) =>
    get(name) === undefined && !own(size, most, index)
      ? [`${name}=${lists[index].join(',')}`]
      : []
  )
  if (step !== undefined && added.length) return null
  // Moved whole days, it is as written; a move of its time of day writes
  // its times sorted, as numbers, though they are the ones it had.
  if (added.length === 0 && distance % 86400 === 0) return rule
  const out = parts.map((part) => {
    const index = TIMES.findIndex(([name]) => name === named(part))
    return index < 0 ? part : `${part.split('=')[0]}=${lists[index].join(',')}`
  })
  return [...out, ...added].join(';')
}

/**
 * How saving `draft` over `master`'s series moves it: from `from`, the
 * reading on the clock it repeated on of its start, or with `at` of the
 * occurrence it is cut at, to `to`, the draft's start's on the clock it
 * repeats on. `draft` comes with the rule it then has: its rule as read,
 * the days it names moved by the days between (turned) and the times of day
 * by as far as the start (clocking), or while its repeat settings say the
 * rule, their weekdays moved where they are the master's. A rule as read
 * whose days or times cannot move so refuses the move: Unmovable is thrown,
 * and nothing is written. A whole day reads at its midnight, though the
 * clocks skip it.
 * `shift` moves what the series carries: each date by as far as the start,
 * but one the rule gives where an ordinal weekday moved onto the day the
 * rule then names in its month (turned), or nowhere where it names none
 * there (Shift.lands), and, cut at a date the series lists at another time
 * of day than its own, which its rule does not give and whose rule names no
 * time of day, from the rule's own reading on the day the date is written
 * on, which the listing may give,
 * the date itself, as its instant reads or as it is written, to `to`, as
 * the series goes on at the date's time. `mapped` says a date may not land
 * as far on as the start, which a preview cannot draw before the stored
 * event is read.
 */
function motion(
  master: Component,
  draft: EventDraft,
  timezone: string,
  at?: { start: number; given?: string }
):
  | {
      draft: EventDraft
      shift: Shift
      zone: { source: string; target: string }
      begins: number
      mapped: boolean
    }
  | undefined {
  const first = masterStart(master, timezone)
  if (first === null) return undefined
  const zone = zoning(master, draft, timezone)
  const begins = draftInstants(draft).start
  const opens = opening(master, zone.source, timezone)
  // A whole day reads at its midnight, though the clocks skip it.
  const to = draft.allday
    ? clocked(draft.start, 0)
    : (live(startProperty(draft), begins, zone.target, timezone) ??
      reading(begins, zone.target))
  const whole = /^\d{8}$/.test(propertyValue(master, 'DTSTART').trim())
  const rule = propertyValue(master, 'RRULE')
  let from = opens ?? reading(first, zone.source)
  // The occurrence cut at, as its instant reads and as it is written, which
  // the listing may give, as for 02:30 on a day the clocks skip; and whether
  // it is a date listed at another time than its rule's own that day, which
  // its rule does not give, and whose times the rule takes from its start,
  // naming none of its own: one that names them keeps them (clocking).
  const named = rule
    .split(';')
    .some((part) =>
      TIMES.some(([name]) => part.split('=')[0].trim().toUpperCase() === name)
    )
  let cut: number | undefined
  let written: number | undefined
  let listed = false
  if (at) {
    cut = whole
      ? clocked(dated(at.start, zone.source, at.given), 0)
      : reading(at.start, zone.source)
    written = whole
      ? cut
      : (occurred(master, at.start, zone.source, timezone, at.given) ?? cut)
    const own =
      whole || opens === undefined
        ? written
        : Math.floor(written / 86400) * 86400 +
          (((opens % 86400) + 86400) % 86400)
    // One more often than daily gives a date on its steps at its own time,
    // whatever day its parts give; one off its steps, cut at, would start a
    // series whose steps keep that date or its own, not both, where the rule
    // written is its own.
    const subdaily = /^(HOURLY|MINUTELY|SECONDLY)$/.test(frequencyOf(rule))
    const steps = rule
      .split(';')
      .filter((part) =>
        ['FREQ', 'INTERVAL', 'BYHOUR', 'BYMINUTE', 'BYSECOND'].includes(
          part.split('=')[0].trim().toUpperCase()
        )
      )
      .join(';')
    const stepped =
      subdaily && opens !== undefined && gives(steps, opens, written) !== false
    listed =
      written !== own &&
      !named &&
      !stepped &&
      (opens === undefined || gives(rule, opens, written) !== true)
    from = listed ? own : written
    const same = draft.repeat.rule
      ? true
      : meaning(repeatRule(draft.repeat, timezone)) === meaning(rule)
    if (same && subdaily && opens !== undefined && !stepped) {
      throw new Unmovable()
    }
  }
  let own = draft
  // Where the occurrences of its rule land, where they land elsewhere than
  // as far on as the start, as an ordinal weekday's do (turned): only where
  // the rule written means that turned rule.
  let lands: ((day: string) => string | undefined) | undefined
  // A timed series made all day: its dates move by their days, as many on as
  // its start's day, and its rule names no time of day (daylong).
  const made = draft.allday && !whole
  // The occurrence a move by months measures its time of day from: the
  // series' first, where its rule does not give its start, which the move
  // starts it on (travelled).
  const real =
    draft.carried &&
    !at &&
    rule &&
    opens !== undefined &&
    gives(rule, opens, opens) !== true
      ? (upcoming(rule, opens, opens - 1, 'UTC', 'UTC', new Set()) ?? from)
      : from
  // The start a series made all day is judged on (daylong): its own, or
  // that of the new series a cut begins, which a date listed at another
  // time than its rule's begins at the rule's own.
  const begun =
    !at || (opens !== undefined && minutely(rule, opens, from) === true)
      ? from
      : undefined
  // The master's rule moved, its times of day first, then its days; null
  // where it cannot be (Unmovable), as for one that does not read.
  const rewrite = (value: string) => {
    if (malformed(value)) return null
    const bare = made ? daylong(value, begun) : value
    const timed = bare === null ? null : clocking(bare, real, to, opens ?? from)
    const kept =
      timed === null
        ? null
        : turned(timed, parted(from).day, parted(to).day, draft.carried)
    return kept && !kept.refused ? kept : null
  }
  if (draft.repeat.rule) {
    // Saved where it was, it writes its rule as it reads, whatever is in it,
    // but that cut at a date listed at another minute it names the minute
    // it goes on at (clocking), and that made all day names no time.
    if (to !== from || made) {
      const kept = rewrite(draft.repeat.rule)
      if (!kept) throw new Unmovable()
      own = { ...draft, repeat: { ...draft.repeat, rule: kept.rule } }
      lands = kept.day
    } else if (at && !malformed(draft.repeat.rule)) {
      const timed = clocking(draft.repeat.rule, from, to, opens ?? from)
      if (timed !== null) {
        own = { ...draft, repeat: { ...draft.repeat, rule: timed } }
      }
    }
  } else if (draft.repeat.frequency === 'weekly' && rule) {
    const was = ruleRepeat(rule, timezone).weekdays
    const same =
      draft.repeat.weekdays.length === was.length &&
      draft.repeat.weekdays.every((day) => was.includes(day))
    const days = daysBetween(parted(from).day, parted(to).day)
    const by = ((days % 7) + 7) % 7
    if (same && by) {
      const weekdays = draft.repeat.weekdays
        .map((day) => (day + by) % 7)
        .sort((a, b) => a - b)
      // Its week moves with them where it groups them and one would cross
      // its start, forward or back, as a rule's does (turned).
      const week = WEEKDAYS.indexOf(draft.repeat.week ?? 'MO')
      const crosses = draft.repeat.weekdays.some((day) =>
        outside(((day - week + 7) % 7) + (days % 7))
      )
      const moved =
        draft.repeat.interval > 1 && crosses
          ? { week: WEEKDAYS[(week + by) % 7] }
          : {}
      own = { ...draft, repeat: { ...draft.repeat, weekdays, ...moved } }
    }
  }
  // Settings that write the master's rule moved, whatever its end, take
  // what it carries where that rule does.
  if (!draft.repeat.rule && rule && to !== from) {
    const kept = rewrite(rule)
    if (
      kept &&
      meaning(kept.rule) === meaning(repeatRule(own.repeat, timezone))
    )
      lands = kept.day
  }
  const time = (clock: number) => ((clock % 86400) + 86400) % 86400
  const midnight = (clock: number) => clocked(parted(clock).day, 0)
  // An occurrence of the rule's goes where the turned rule has it in its
  // month, nowhere where it has none there, at its own time of day moved as
  // far as the occurrence moved (clocking), or made all day at the day's
  // start.
  const turn = (clock: number) => {
    const day = lands?.(parted(clock).day)
    if (day === undefined) return null
    return made
      ? clocked(day, 0)
      : clocked(day, 0) + time(clock) + time(to) - time(real)
  }
  // Where the series' first occurrence lands, where its rule does not give
  // its start: a date the rule does not give moves as far (#398).
  const image = lands && real !== from ? turn(real) : null
  // An occurrence of the rule's, to the minute (minutely), goes where the
  // turned rule has it (turn); a date it lists that it does not give as
  // far as its first occurrence, else as far as the start (shifting).
  const ruled =
    lands && opens !== undefined
      ? (clock: number) => {
          if (minutely(rule, opens, clock) === true) return turn(clock)
          if (image === null) return undefined
          return made
            ? midnight(clock) + midnight(image) - midnight(real)
            : clock + image - real
        }
      : undefined
  const map =
    ruled || listed
      ? (clock: number) =>
          listed && (clock === cut || clock === written) ? to : ruled?.(clock)
      : undefined
  const shift = shifting(
    first,
    begins,
    zone,
    timezone,
    { from, to, whole, allday: made },
    map
  )
  // A rule kept as read moves its end with the series, so a moved series
  // keeps the occurrences it had, as one with a COUNT does: an UNTIL left
  // where it was would let in an occurrence the move brings before it, such
  // as the one a cut ended the series a second before (truncatedSeries), or
  // leave out the last. The form's last day is read again from it.
  if (own.repeat.rule && !shift.still) {
    const rule = untilMoved(own.repeat.rule, shift, timezone, zone.target)
    if (rule !== own.repeat.rule) {
      const until = ruleRepeat(
        rule,
        zone.target,
        own.allday ? undefined : begins
      ).until
      own = { ...own, repeat: { ...own.repeat, rule, until } }
    }
  }
  return { draft: own, shift, zone, begins, mapped: Boolean(map) }
}

/**
 * `rule` with its UNTIL moved as `shift` moves the series' dates (motion),
 * written back in the form it had: a date for a series of whole days, as
 * the clock reads on the zone the series now repeats in, `target`, for a
 * floating one, and in UTC otherwise. As it is where it names no UNTIL, or
 * one that does not read.
 */
function untilMoved(
  rule: string,
  shift: Shift,
  timezone: string,
  target: string
): string {
  const until = /(^|;)(\s*UNTIL\s*=)([^;]*)/i.exec(rule)
  if (!until) return rule
  const value = until[3].trim()
  const item: Property = { name: 'UNTIL', params: {}, value }
  const instant = propertyInstant(item, timezone)
  if (!instant) return rule
  const landed = shift(instant.seconds, item)
  let moved: string
  if (instant.allday) {
    moved = dateValue(dated(landed, timezone))
  } else if (/Z$/i.test(value)) {
    moved = utcValue(landed)
  } else {
    const clock = shift.clock(instant.seconds, item)
    moved = clock
      ? readingValue(clock)
      : readingValue({
          day: zonedDay(new Date(landed * 1000), target),
          minutes: zonedMinutes(new Date(landed * 1000), target),
          seconds: ((landed % 60) + 60) % 60,
        })
  }
  return rule.replace(until[0], `${until[1]}${until[2]}${moved}`)
}

/**
 * Where a move puts the occurrence of a series at `seconds` (landing), how
 * many days on the series' clock its day moves, which an override all day
 * moves by (Shift.days), and where an override of it starting at `start`
 * lands, as far on the clock as the occurrence, read as the series writes
 * it (along).
 */
export type Landing = ((seconds: number, written?: string) => number | null) & {
  days: (seconds: number, written?: string) => number
  along: (seconds: number, start: number) => number
}

/**
 * Where saving `draft` for `scope` puts the occurrence of `components`'
 * series at `seconds`, for a move that does not take each as far on as the
 * start (motion), null where the series then has none, as for a fourth
 * Thursday moved to a fifth Friday in a month with four, but for a date it
 * lists, which stays, as far on as the start (cutDates): null for a move
 * that does, which a preview draws itself. `given` is what the listing gives
 * the occurrence cut at (occurred), and the second argument what it gives
 * the occurrence at `seconds`, where its zone skips the reading it is
 * written at; one it gives none is read as the series writes it there.
 */
export function landing(
  components: Component[],
  draft: EventDraft,
  scope: 'all' | 'following',
  start: number,
  timezone: string,
  given?: string
): Landing | null {
  const master = masterComponent(components)
  const move =
    master &&
    motion(
      master,
      draft,
      timezone,
      scope === 'following' ? { start, given } : undefined
    )
  if (!master || !move?.mapped) return null
  const dtstart = property(master, 'DTSTART')
  const whole = /^\d{8}$/.test(dtstart?.value.trim() ?? '')
  // A date the series lists stays where its turned rule gives that day
  // none, moved as far on as the start (cutDates).
  const listed = (seconds: number) =>
    master.properties.some(
      (item) =>
        item.name === 'RDATE' &&
        dateList(item, timezone).some((entry) => entry.seconds === seconds)
    )
  // Each read as the series writes it: one the clocks skip at its reading,
  // which the listing may give, `written`, and a whole day at its midnight.
  const read = (seconds: number, written?: string) => {
    const clock = whole
      ? undefined
      : occurred(master, seconds, move.zone.source, timezone, written)
    return clock === undefined || !dtstart
      ? dtstart
      : {
          ...dtstart,
          value: readingValue({
            ...parted(clock),
            seconds: ((clock % 60) + 60) % 60,
          }),
        }
  }
  const lands = ((seconds: number, written?: string) => {
    const item = read(seconds, written)
    const placed = move.shift.lands(seconds, item)
    return placed === null && listed(seconds)
      ? move.shift(seconds, item)
      : placed
  }) as Landing
  lands.days = (seconds, written) =>
    move.shift.days(seconds, read(seconds, written))
  // An override moves as far on the clock as its occurrence, read as the
  // series writes it (carriedOverrides).
  lands.along = (seconds, start) =>
    move.shift.along(move.shift.by(seconds, read(seconds)))(start)
  return lands
}

/**
 * Whether `master`'s series has an occurrence at `seconds`: its rule gives
 * it at the reading the series writes it at on `zone`'s clock (gives), or
 * it lists it. Undefined where its rule is not read.
 */
function names(
  master: Component,
  seconds: number,
  zone: string,
  timezone: string
): boolean | undefined {
  const listed = master.properties.some(
    (item) =>
      item.name === 'RDATE' &&
      dateList(item, timezone).some((entry) => entry.seconds === seconds)
  )
  if (listed) return true
  const rule = propertyValue(master, 'RRULE')
  const first = opening(master, zone, timezone)
  if (!rule || first === undefined)
    return masterStart(master, timezone) === seconds
  const whole = /^\d{8}$/.test(propertyValue(master, 'DTSTART').trim())
  const clock = whole
    ? clocked(dated(seconds, zone), 0)
    : (occurred(master, seconds, zone, timezone) ?? reading(seconds, zone))
  if (placing(clock, zone) !== seconds) return false
  return gives(rule, first, clock)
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
 * an hour further. A monthly or yearly series' start goes where its rule
 * carries it (travelled): as many months on as the occurrence, on its day
 * of the month moved as far, not as many days on. A draft already on the
 * series' start is as it is. The Android client moves its form back the
 * same way (landing).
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
  const rule = propertyValue(master, 'RRULE')
  if (draft.allday || own.allday) {
    // A whole day reads at its midnight, though the clocks skip it; a timed
    // occurrence at its reading in the series, which the listing may give.
    const clocks = {
      from:
        (own.allday
          ? clocked(dated(start, zone.source, given), 0)
          : occurred(master, start, zone.source, timezone, given)) ??
        reading(start, zone.source),
      to: draft.allday ? clocked(draft.start, 0) : reading(begins, zone.target),
      whole: own.allday,
    }
    // The occurrence its rule carries its start by, where it does.
    const moving: { carried?: { from: string; to: string } } = {}
    const shift = shifting(start, begins, zone, timezone, clocks, (clock) => {
      const travel = travelled(rule, clocks.from, clocks.to, clock)
      if (travel) moving.carried = travel.carried
      return travel?.clock
    })
    const lands = shift(first, property(master, 'DTSTART'))
    // Made all day, it starts on the day its start lands on, where the shift
    // places it, and moves by whole days.
    const moved = draft.allday
      ? shiftedStart(draft, dated(lands, timezone), draft.startTime)
      : movedDraft(draft, lands - begins)
    return moving.carried === undefined
      ? moved
      : { ...moved, carried: moving.carried }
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
    live(startProperty(draft), begins, zone.target, timezone) ??
    reading(begins, zone.target)
  const travel = travelled(rule, from, to, base)
  const onto = travel?.clock ?? base + to - from
  const opens = parted(onto)
  const lands = placing(onto, zone.target)
  // The occurrence its rule carries it by, even where it lands on that
  // occurrence's own instant.
  const carried = travel ? { carried: travel.carried } : {}
  if (lands === begins) return { ...draft, ...carried }
  const moved = { ...movedDraft(draft, lands - begins), ...carried }
  const closes = parted(clocked(own.finish, own.finishTime) + onto - base)
  const kept =
    timestampAt(closes.day, closes.minutes, moved.zone.finish) ===
    draftInstants(moved).finish
  // The start is the series' reading, which names its own instant; an end
  // left at the moved instant holds it where that is the second time its
  // reading comes round (standing).
  return holding(
    {
      ...moved,
      start: opens.day,
      startTime: opens.minutes,
      ...(kept ? { finish: closes.day, finishTime: closes.minutes } : {}),
    },
    undefined,
    kept ? undefined : held(moved, 'finish')
  )
}

/**
 * A draft of the series as it stands at the occurrence starting at `start`:
 * the master's own draft with its dates moved onto that occurrence. This is
 * what a change to this occurrence and the ones after it starts from. Its
 * start reads as the series writes the occurrence (occurred), so one the
 * clocks skip, such as 02:30 on New York's 10 March 2024 for a series at
 * 02:30, opens at 02:30, as the series' first occurrence does, not at the
 * 03:30 its instant reads; its end reads likewise where that reading
 * places at the occurrence's end. `given` is the reading the listing gives
 * it where its zone skips it, taken first (occurred), or for a series of
 * whole days the date it gives it (drawnDraft). The Android client opens
 * an occurrence the same way (opening).
 */
export function occurrenceDraft(
  master: Component,
  start: number,
  calendar: string,
  timezone: string,
  given?: string
): EventDraft {
  const draft = componentDraft(master, calendar, timezone)
  if (draft.allday) return drawnDraft(master, start, calendar, timezone, given)
  const zone = repeats(property(master, 'DTSTART'), timezone)
  const clock = occurred(master, start, zone, timezone, given)
  const moved = drawnDraft(master, start, calendar, timezone)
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
  // The start is the series' reading, which names its own instant; an end
  // left at the moved instant holds it where that is the second time its
  // reading comes round, as an hour from London's first 01:30 on 27
  // October 2024 ends at the second (standing).
  return holding(
    {
      ...moved,
      start: opens.day,
      startTime: opens.minutes,
      ...(kept ? { finish: closes.day, finishTime: closes.minutes } : {}),
    },
    undefined,
    kept ? undefined : held(moved, 'finish')
  )
}

/**
 * `draft` moved by as far as the clock moved the occurrence dragged, as the
 * editor opens it (`opened`), to the reading the drop at `start` names on
 * the draft's clock: by the days and time of day between, so one written at
 * a time the clocks skip, such as 02:30 on New York's 10 March 2024, which
 * the server places at 03:30 in summer time, moves from 02:30. The drop's
 * reading is `dropped`, the row it was dropped on, where the grid's clock it
 * was read on, its `zone`, is the draft's: a drop on 02:30 that day names the
 * instant 03:30 does, and moves the draft to 02:30. A row of another clock is
 * no reading of the series', though it may name the same instant: Panama's
 * own 02:30 that day is New York's 03:30. Its end follows `length` seconds
 * after its start. A monthly or yearly series moves by months where its
 * rule gives the occurrence dragged (travelled): for an override, the one it
 * replaces, at the reading `slot` on the draft's clock, as its
 * RECURRENCE-ID names it (situated), moved as far as the override was. The
 * Android client moves a form the same way (dropped).
 */
export function droppedDraft(
  draft: EventDraft,
  opened: EventDraft,
  start: number,
  length: number,
  dropped?: { day: string; minutes: number; zone: string },
  slot?: { day: string; minutes: number }
): EventDraft {
  const zone = draft.zone.start
  // A reading to the minute, as a draft holds one.
  const minute = (seconds: number) =>
    Math.floor(reading(seconds, zone) / 60) * 60
  const from =
    currentZone(opened.zone.start) === currentZone(zone)
      ? clocked(opened.start, opened.startTime)
      : minute(draftInstants(opened).start)
  const row =
    dropped && currentZone(dropped.zone) === currentZone(zone)
      ? clocked(dropped.day, dropped.minutes)
      : undefined
  const to =
    row !== undefined && placing(row, zone) === start ? row : minute(start)
  // A monthly or yearly series' start goes where its rule carries it, as
  // many months on as the occurrence dragged (travelled), or that an
  // override dragged replaces.
  const own = clocked(draft.start, draft.startTime)
  const occurrence = slot === undefined ? from : clocked(slot.day, slot.minutes)
  const travel = travelled(
    draft.repeat.rule,
    occurrence,
    occurrence + to - from,
    own
  )
  const clock = travel?.clock ?? own + to - from
  const opens = parted(clock)
  // Its end follows its start, seconds and all, by `length`, held where it
  // is the second time its reading comes round (standing).
  const begins = placing(clock, zone) + (draft.seconds?.start ?? 0)
  const closes = standing(begins + length, draft.zone.finish)
  return holding(
    {
      ...draft,
      allday: false,
      start: opens.day,
      startTime: opens.minutes,
      finish: closes.day,
      finishTime: closes.minutes,
      ...(travel ? { carried: travel.carried } : {}),
    },
    undefined,
    closes.instant
  )
}

/**
 * `draft` with its start kept as it is written, which may be a reading the
 * clocks skip, and where it is shown (noted), and its end `length` seconds
 * after the instant it is shown at, as a resize of an occurrence leaves its
 * series.
 */
export function resizedDraft(draft: EventDraft, length: number): EventDraft {
  const closes = standing(shown(draft).start + length, draft.zone.finish)
  return holding(
    {
      ...draft,
      allday: false,
      finish: closes.day,
      finishTime: closes.minutes,
    },
    noted(draft, 'start'),
    closes.instant
  )
}

/**
 * The draft of the occurrence starting at `start` as its instants read: the
 * master's own draft moved onto it by the seconds between, or for a series
 * of whole days by the days to the occurrence's date (dated), the one the
 * listing gives it where `given`. A drag of one occurrence alone lands where
 * it is drawn, so it starts from this rather than from occurrenceDraft.
 */
export function drawnDraft(
  master: Component,
  start: number,
  calendar: string,
  timezone: string,
  given?: string
): EventDraft {
  const draft = componentDraft(master, calendar, timezone)
  const first = masterStart(master, timezone)
  if (first === null) return draft
  if (draft.allday) {
    const days = daysBetween(draft.start, dated(start, draft.zone.start, given))
    return {
      ...draft,
      start: addDays(draft.start, days),
      finish: addDays(draft.finish, days),
    }
  }
  return movedDraft(draft, start - first)
}

/**
 * The draft the editor opens an occurrence of a series on, as the Android
 * editor does: the occurrence's own override where it has one, else the
 * master moved onto the occurrence, so the form shows the day that was
 * opened. An override carries no rule, so its draft takes the series' own,
 * which "All events" and "This and following" keep and "This event" drops.
 * An event that does not repeat reads as it is. `given` is the reading the
 * listing gives the occurrence (occurrenceDraft). `governing` is, for an
 * occurrence an override for this and future occurrences governs, that
 * override's RECURRENCE-ID and where the listing places the occurrence
 * (Instance.override, Instance.start): with no override of its own, it opens
 * from that override moved there, not from the master, and "This event"
 * writes its own override from it.
 */
export function openedDraft(
  components: Component[],
  start: number,
  calendar: string,
  timezone: string,
  recurring: boolean,
  given?: string,
  governing?: { override: number; start: number }
): EventDraft | null {
  const master = masterComponent(components)
  if (!master) return null
  if (!recurring) return componentDraft(master, calendar, timezone)
  const repeat = componentDraft(master, calendar, timezone).repeat
  const own = overrideComponent(components, start, timezone)
  if (own) return { ...componentDraft(own, calendar, timezone), repeat }
  return (
    governedDraft(components, start, calendar, timezone, governing) ??
    occurrenceDraft(master, start, calendar, timezone, given)
  )
}

/**
 * The draft of the occurrence at `start` an override for this and future
 * occurrences governs, `governing` (openedDraft): that override moved onto
 * where the listing places the occurrence, with the series' repeat. The
 * editor opens it and a drag starts from it. Undefined where the occurrence
 * has an override of its own, or the override governing it is not found.
 */
export function governedDraft(
  components: Component[],
  start: number,
  calendar: string,
  timezone: string,
  governing?: { override: number; start: number }
): EventDraft | undefined {
  const master = masterComponent(components)
  if (!master || !governing) return undefined
  if (overrideComponent(components, start, timezone)) return undefined
  const ruling = overrideComponent(components, governing.override, timezone)
  if (!ruling) return undefined
  return {
    ...drawnDraft(ruling, governing.start, calendar, timezone),
    repeat: componentDraft(master, calendar, timezone).repeat,
  }
}

// The fields of a draft that place it in time, which move together.
const TIMING: (keyof EventDraft)[] = [
  'allday',
  'start',
  'startTime',
  'finish',
  'finishTime',
  'zone',
  'instants',
  'seconds',
  'floating',
  'carried',
]

/**
 * `draft`, the editor's draft of an occurrence an override for this and
 * future occurrences governs, opened from that override as `opened`
 * (governedDraft), as "All events" writes it onto the series: the master's
 * own draft of the occurrence, `placed` (occurrenceDraft), with each field
 * the form changed from `opened` taken from the form, and its ends moved as
 * far as the form moved them, so a save that changed nothing writes the
 * series as it was, and the override keeps its own title, details and
 * time. A form made all day or timed, or moved to another zone, keeps its
 * times as given, moved as far as the override placed the occurrence from
 * the series' own place.
 */
function rebased(
  draft: EventDraft,
  opened: EventDraft,
  placed: EventDraft
): EventDraft {
  const same = (key: keyof EventDraft) =>
    JSON.stringify(draft[key]) === JSON.stringify(opened[key])
  const fields = Object.fromEntries(
    (Object.keys(draft) as (keyof EventDraft)[])
      .filter((key) => !TIMING.includes(key) && !same(key))
      .map((key) => [key, draft[key]])
  ) as Partial<EventDraft>
  // The rich copy of the description goes with it.
  if (!same('description') || !same('original')) {
    fields.description = draft.description
    fields.original = draft.original
  }
  const own = { ...placed, ...fields }
  if (TIMING.every(same)) return own
  const from = draftInstants(opened)
  const to = draftInstants(draft)
  if (same('allday') && same('zone') && same('floating')) {
    return shiftedDraft(
      own,
      (seconds) => seconds + to.start - from.start,
      (seconds) => seconds + to.finish - from.finish
    )
  }
  const times = movedDraft(
    draft,
    draftInstants(placed).start - from.start
  )
  return {
    ...own,
    ...Object.fromEntries(TIMING.map((key) => [key, times[key]])),
  }
}

/**
 * The editor's draft of the occurrence at `start` as "All events" reads it:
 * as it is, but for one an override for this and future occurrences
 * governs, `governing`, which the form opened from that override
 * (governedDraft) and whose changes go onto the master's own draft of the
 * occurrence (rebased).
 */
function seriesForm(
  components: Component[],
  draft: EventDraft,
  start: number,
  timezone: string,
  given?: string,
  governing?: { override: number; start: number }
): EventDraft {
  const master = masterComponent(components)
  const opened = governedDraft(
    components,
    start,
    draft.calendar,
    timezone,
    governing
  )
  if (!master || !opened) return draft
  return rebased(
    draft,
    opened,
    occurrenceDraft(master, start, draft.calendar, timezone, given)
  )
}

/**
 * The day and time of day of the occurrence of `components`' series at
 * `start` on the clock the series repeats on: as an override of it names it
 * by its RECURRENCE-ID as written, though the clocks skip that reading, else
 * as the series writes it (occurred), which the listing may give, `given`;
 * a series of whole days' at its date's midnight (dated). Undefined without
 * a master.
 */
export function situated(
  components: Component[],
  start: number,
  timezone: string,
  given?: string
): { day: string; minutes: number } | undefined {
  const master = masterComponent(components)
  const dtstart = master && property(master, 'DTSTART')
  if (!master || !dtstart) return undefined
  const zone = repeats(dtstart, timezone)
  if (/^\d{8}$/.test(dtstart.value.trim())) {
    return { day: dated(start, zone, given), minutes: 0 }
  }
  const own = overrideComponent(components, start, timezone)
  const clock =
    live(own && property(own, 'RECURRENCE-ID'), start, zone, timezone) ??
    occurred(master, start, zone, timezone, given) ??
    reading(start, zone)
  return parted(clock)
}

/**
 * What saving the editor's draft for the occurrence at `start` writes. The
 * draft holds that occurrence's dates (openedDraft), so "All events" first
 * moves it back onto the series' start (seriesDraft): the series lands where
 * the form puts this occurrence, measured from its place in the series. The
 * draft also replaces the occurrence's own override, if it had one, rather
 * than leaving it over the series. `given` is the reading the listing gives
 * the occurrence (occurred), or an all-day one's date (dated). An
 * occurrence an override for this and future occurrences governs,
 * `governing`, opened from that override, writes onto the series what the
 * form changed (seriesForm).
 */
export function savedComponents(
  components: Component[],
  draft: EventDraft,
  scope: Scope,
  start: number,
  timezone: string,
  given?: string,
  governing?: { override: number; start: number }
): Component[] {
  const master = masterComponent(components)
  if (scope !== 'all' || !master) {
    return editedComponents(
      components,
      draft,
      scope,
      start,
      timezone,
      given,
      governing
    )
  }
  const written = seriesDraft(
    seriesForm(components, draft, start, timezone, given, governing),
    master,
    start,
    timezone,
    given
  )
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
 * the listing gives the occurrence (occurred), or an all-day one's date
 * (dated). `governing` is the override for this and future occurrences
 * the draft was opened from (splitSeries).
 */
export function savedSplit(
  components: Component[],
  draft: EventDraft,
  start: number,
  timezone: string,
  given?: string,
  governing?: { override: number; start: number }
): { before: Component[]; after: Component[] } | null {
  return splitSeries(
    replaced(components, start, timezone),
    draft,
    start,
    timezone,
    given,
    governing
  )
}

/**
 * The editor's draft of the occurrence at `start` as saving it for "All
 * events" leaves that occurrence (savedComponents): where the written series
 * has it, which may not be where the form put it, as for a second Tuesday
 * moved to a third Wednesday, which takes the series to the second (motion);
 * or the one event a series made not to repeat becomes, at its start. A
 * move its rule cannot carry throws Unmovable, as saving it does. The
 * form goes on from there, so the next save moves nothing it did not move.
 * `given` is the reading the listing gives the occurrence (occurred). One
 * an override for this and future occurrences governs, `governing`, goes
 * on as far from where the series has it as the override, which moves with
 * the series, places it.
 */
export function savedDraft(
  components: Component[],
  draft: EventDraft,
  start: number,
  timezone: string,
  given?: string,
  governing?: { override: number; start: number }
): EventDraft {
  const master = masterComponent(components)
  if (!master) return draft
  const form = seriesForm(components, draft, start, timezone, given, governing)
  const offset = draftInstants(draft).start - draftInstants(form).start
  const written = seriesDraft(form, master, start, timezone, given)
  if (!recurs(draftComponent(written, master))) return written
  const move = motion(master, written, timezone)
  // The occurrence read as the series writes it: at the reading the listing
  // gives one the clocks skip, a whole day at its midnight.
  const dtstart = property(master, 'DTSTART')
  const read =
    dtstart && readingOf(given) ? { ...dtstart, value: given! } : dtstart
  if (!move?.mapped) return draft
  // One its rule now gives no day goes on at the written series' next
  // occurrence after it, or at its start where none follows.
  const lands =
    (move.shift.lands(start, read) ??
      following(
        editedComponents(
          replaced(components, start, timezone),
          written,
          'all',
          start,
          timezone
        )[0],
        start,
        move.zone.target,
        timezone
      )) + offset
  if (lands === draftInstants(draft).start) return draft
  const minutes = draft.allday
    ? draft.startTime
    : zonedMinutes(new Date(lands * 1000), move.zone.target)
  return shiftedStart(draft, dated(lands, move.zone.target), minutes)
}

/**
 * Where an "All events" save leaves the occurrence at `start` an override
 * for this and future occurrences governs, `governing`, once the series is
 * written as `written`, as the listing then gives it: the occurrence of the
 * written series it is, short of `placed`, where the save drew it
 * (savedDraft), by as far as the override puts it from the series' place,
 * and the override governing it there, by its RECURRENCE-ID: the last one
 * for this and future occurrences written before it. The editor goes on
 * from them, so the next save is made from that override again
 * (governedDraft). Undefined where none governs it.
 */
export function savedGovernor(
  components: Component[],
  written: Component[],
  draft: EventDraft,
  start: number,
  placed: number,
  timezone: string,
  given?: string,
  governing?: { override: number; start: number }
): { occurrence: number; override: number } | undefined {
  if (!governing) return undefined
  const form = seriesForm(components, draft, start, timezone, given, governing)
  const occurrence =
    placed - (draftInstants(draft).start - draftInstants(form).start)
  const ruling = written
    .filter((item) => item.name === 'VEVENT' && ranged(item))
    .map(
      (item) =>
        propertyInstant(property(item, 'RECURRENCE-ID'), timezone)?.seconds
    )
    .filter(
      (seconds): seconds is number =>
        seconds !== undefined && seconds < occurrence
    )
  if (ruling.length === 0) return undefined
  return { occurrence, override: Math.max(...ruling) }
}

/**
 * The first occurrence `master`'s series has after the instant `after`: of
 * those its rule gives on `zone`'s clock (gives), at each time of day it
 * gives, the times it names or its start's, or its steps for one more often
 * than daily at each minute and second it names within them, none before
 * its start, within its end and its count, which counts every one its rule
 * gives from its start on, the start only where the rule gives it, as the
 * server counts them; and of the dates it lists; but for those it excludes,
 * which count. It looks ten years on, or two of its rule's periods where
 * those are longer. Its start where none follows, or its rule does not read.
 */
export function following(
  master: Component,
  after: number,
  zone: string,
  timezone: string
): number {
  const first = opening(master, zone, timezone)
  const begins = masterStart(master, timezone)
  if (begins === null) return after
  const rule = propertyValue(master, 'RRULE')
  const excluded = new Set(
    master.properties
      .filter((item) => item.name === 'EXDATE')
      .flatMap((item) => dateList(item, timezone))
      .map((entry) => entry.seconds)
  )
  const listed = master.properties
    .filter((item) => item.name === 'RDATE')
    .flatMap((item) => dateList(item, timezone))
    .map((entry) => entry.seconds)
    .filter(
      (seconds): seconds is number =>
        seconds !== null && seconds > after && !excluded.has(seconds)
    )
  const given =
    rule && first !== undefined
      ? upcoming(rule, first, after, zone, timezone, excluded)
      : undefined
  const found = given === undefined ? listed : [...listed, given]
  return found.length ? Math.min(...found) : begins
}

/**
 * The first occurrence `rule`, from the reading `first`, gives after the
 * instant `after` on `zone`'s clock, but for those `excluded`, within its
 * end and its count (following); undefined for none.
 */
function upcoming(
  rule: string,
  first: number,
  after: number,
  zone: string,
  timezone: string,
  excluded: Set<number | null>
): number | undefined {
  const parts = new Map(
    rule.split(';').map((part) => {
      const at = part.indexOf('=')
      return [
        part.slice(0, Math.max(at, 0)).trim().toUpperCase(),
        part.slice(at + 1).trim(),
      ] as const
    })
  )
  const until = parts.get('UNTIL')
  const ends = until
    ? propertyInstant({ name: 'UNTIL', params: {}, value: until }, timezone)
        ?.seconds
    : undefined
  const count = limit(rule)
  const frequency = (parts.get('FREQ') ?? '').toUpperCase()
  const interval = Math.max(1, Number(parts.get('INTERVAL') ?? 1) || 1)
  const steps: Record<string, number | undefined> = {
    HOURLY: 3600,
    MINUTELY: 60,
    SECONDLY: 1,
  }
  const step = steps[frequency]
  const lengths: Record<string, number | undefined> = {
    YEARLY: 366,
    MONTHLY: 31,
    WEEKLY: 7,
  }
  const span = Math.max(3660, 2 * interval * (lengths[frequency] ?? 1) + 1)
  const time = (clock: number) => ((clock % 86400) + 86400) % 86400
  // The times of day a daily or longer rule gives: each hour it names at
  // each minute and second, its start's where it names none.
  const values = (name: string, size: number, most: number) =>
    parts.get(name)?.split(',').map(Number) ?? [
      Math.floor(time(first) / size) % most,
    ]
  const times = values('BYHOUR', 3600, 24)
    .flatMap((hour) =>
      values('BYMINUTE', 60, 60).flatMap((minute) =>
        values('BYSECOND', 1, 60).map(
          (second) => hour * 3600 + minute * 60 + second
        )
      )
    )
    .sort((a, b) => a - b)
  // One more often than daily steps from its start, each step at every
  // minute and second within it the rule names, the start's where it names
  // none; a day its parts of the day leave out has none of its times.
  const offsets = TIMES.filter(([, size]) => step !== undefined && size < step)
    .reduce(
      (sums: number[], [name, size, most]) =>
        sums.flatMap((sum) =>
          values(name, size, most).map((value) => sum + value * size)
        ),
      [0]
    )
    .filter((offset) => step !== undefined && offset < step)
    .sort((a, b) => a - b)
  const days = [...parts.keys()].filter(
    (name) =>
      name.startsWith('BY') &&
      !['BYHOUR', 'BYMINUTE', 'BYSECOND', 'BYSETPOS'].includes(name)
  )
  const daily = [
    'FREQ=DAILY',
    ...days.map((name) => `${name}=${parts.get(name)}`),
  ].join(';')
  const today = Math.floor(reading(after, zone) / 86400)
  const opening = Math.floor(first / 86400)
  // A count counts from the start on, an excluded occurrence too.
  let found = 0
  const begins = count === undefined ? Math.max(today, opening) : opening
  for (let day = begins; day < today + span; day++) {
    let clocks: number[]
    if (step === undefined) {
      clocks = times.map((at) => day * 86400 + at)
    } else {
      if (gives(daily, first, day * 86400 + time(first)) === false) continue
      // The steps of the day, every `interval` from the start's.
      const each = 86400 / step
      const own = Math.floor(first / step)
      const opens = Math.max(
        own,
        own + Math.ceil((day * each - own) / interval) * interval
      )
      clocks = []
      for (let at = opens; at < (day + 1) * each; at += interval)
        for (const offset of offsets) clocks.push(at * step + offset)
    }
    for (const clock of clocks) {
      if (clock < first) continue
      const instant = placing(clock, zone)
      if (ends !== undefined && instant > ends) return undefined
      const given = gives(rule, first, clock)
      if (given === undefined) return undefined
      if (!given) continue
      found++
      if (count !== undefined && found > count) return undefined
      if (instant <= after || excluded.has(instant)) continue
      return instant
    }
  }
  return undefined
}

/**
 * Where saving the editor's draft for `scope` puts the occurrence open:
 * "This event" where it writes it alone (lone), "This and following" where
 * the form shows it, which begins the new series (splitSeries), and "All
 * events" where its series has it (draftInstants), once the form is moved
 * there (savedDraft).
 */
export function savedStart(draft: EventDraft, scope: Scope): number {
  if (scope === 'one') return draftInstants(lone(draft)).start
  if (scope === 'following' && !draft.allday) return shown(draft).start
  return draftInstants(draft).start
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

/**
 * Each value of a list-valued date property, with the instant it names and,
 * for a period (RDATE;VALUE=PERIOD), the end or duration after its "/". A
 * period is read by its start, as the server reads it.
 */
function dateList(
  item: Property,
  timezone: string
): { value: string; seconds: number | null; period?: string }[] {
  return item.value.split(',').map((value) => {
    const [start, period] = value.trim().split('/', 2)
    return {
      value: value.trim(),
      seconds:
        propertyInstant({ ...item, value: start }, timezone)?.seconds ?? null,
      ...(period === undefined ? {} : { period }),
    }
  })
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
 * instant reads. A period is cut by its start and moves whole: its start and
 * an end as `shift` moves them, a duration as written. Each date is written
 * as a property of its own under the parameters of the one it came from,
 * never as a list. An exclusion moved onto a date listed elsewhere goes, as
 * it would exclude it: one of the first time a reading comes round and a
 * date listed at the second (splitSeries) land together on a day whose
 * clocks read it once. One of a date listed stays with it. So does any
 * other `keep` takes, from the instant it named to the one it lands on. An
 * exclusion that named an occurrence, one written as a day the occurrence
 * at its midnight as the listing reads it (names), goes where the turned
 * rule gives it no day (Shift.lands), as does one written as a day, its
 * day's occurrence; one at a time that named none, and a date listed, never
 * does. One written as a day of a timed series that names an
 * occurrence moves as that occurrence, written as a day where it still
 * starts at the user's midnight, or the series is all day, else as the time
 * it lands at in the form the series' start takes. Dates the move takes
 * from other instants onto one value are written once; those that named one
 * instant before are left as they were. Where the save makes the series
 * written, `series`, all day, an exclusion that named no occurrence goes, a
 * date listed and an exclusion of its instant go together, but for an
 * exclusion that names one of the rule's own occurrences too, and a time is
 * written as the day it lands on; and where it makes a series of whole days
 * timed, a day as the time it lands at, in the form the series' start
 * takes.
 */
function cutDates(
  properties: Property[],
  start: number,
  shift: Shift,
  timezone: string,
  keep?: (from: number, to: number) => boolean,
  series?: Component
): { before: Property[]; after: Property[] } {
  const before: Property[] = []
  const after: Property[] = []
  // Where each date that moves was, and where it lands.
  const moves: { item: Property; from: number; to: number }[] = []
  // Whether the series repeated, and now repeats, in whole days.
  const whole = (value?: string) => /^\d{8}$/.test(value?.trim() ?? '')
  const dtstart = properties.find((item) => item.name === 'DTSTART')
  const was = whole(dtstart?.value)
  const now = series ? whole(propertyValue(series, 'DTSTART')) : was
  // The series as it was, whose occurrences an exclusion names (names).
  const own: Component = { name: 'VEVENT', properties, components: [] }
  // Instants a date listed and an exclusion name alike, which a series made
  // all day loses together: as days the exclusion would take the day's own
  // occurrence. An exclusion that names one of the rule's own stays.
  const instants = (name: string) =>
    properties
      .filter((item) => item.name === name)
      .flatMap((item) => dateList(item, timezone))
      .map((entry) => entry.seconds)
  const cancelled = new Set(
    series && now && !was
      ? instants('RDATE').filter(
          (seconds) =>
            seconds !== null &&
            seconds >= start &&
            instants('EXDATE').includes(seconds)
        )
      : []
  )
  const ruled: Component = {
    ...own,
    properties: properties.filter((item) => item.name !== 'RDATE'),
  }
  const source = repeats(dtstart, timezone)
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
      const head = entry.value.split('/')[0]
      const from = entry.seconds
      if (
        cancelled.has(from) &&
        (item.name === 'RDATE' || names(ruled, from, source, timezone) !== true)
      )
        continue
      // Whether an exclusion named an occurrence of the series, one written
      // as a day the occurrence at its midnight, as the listing reads it.
      const named =
        item.name === 'EXDATE'
          ? names(own, from, repeats(dtstart, timezone), timezone)
          : undefined
      // One written as a day of a timed series that names an occurrence is
      // that occurrence, and moves as it does.
      const occurrence = named === true && whole(head) && !was
      const read = occurrence ? undefined : { ...item, value: head }
      // An exclusion that named an occurrence its turned rule gives no day
      // goes, as the occurrence does (Shift.lands), as does one written as a
      // day, its day's occurrence; one at a time that named none, and a date
      // listed, stays, moved as far on.
      if (
        item.name === 'EXDATE' &&
        (named !== false || whole(head)) &&
        shift.lands(from, read) === null
      )
        continue
      const to = shift(from, read)
      // An exclusion that named no occurrence, of a series made all day,
      // goes: as a day it would exclude the day's.
      if (series && now && !was && named === false) continue
      // One that named an occurrence by its day is written as a day where
      // the occurrence still starts at the user's midnight, or the series is
      // all day, else as the time it lands at, in the form the series' start
      // takes.
      if (occurrence) {
        const form =
          now || placing(clocked(dated(to, timezone), 0), timezone) === to
            ? {
                name: item.name,
                params: { VALUE: ['DATE'] },
                value: dateValue(dated(to, timezone)),
              }
            : {
                ...recurrenceIdentifier(series ?? own, to, timezone),
                name: item.name,
              }
        after.push(form)
        moves.push({ item: form, from, to })
        continue
      }
      // Made all day, a time is the day it lands on; made timed, a day is
      // the time it lands at, in the form the series' start takes, as its
      // RECURRENCE-ID names it (recurrenceIdentifier).
      if (series && was !== now && whole(head) === was) {
        const form = now
          ? {
              name: item.name,
              params: { VALUE: ['DATE'] },
              value: dateValue(dated(to, timezone)),
            }
          : { ...recurrenceIdentifier(series, to, timezone), name: item.name }
        after.push(form)
        moves.push({ item: form, from, to })
        continue
      }
      const opens = moving(item, head, shift, timezone)
      let moved = opens
      if (entry.period !== undefined) {
        // A period keeps its duration, and an end follows its start by the
        // time the period lasts (lasting).
        const closes = /^[+-]?P/i.test(entry.period.trim())
          ? entry.period
          : lasting(item, opens, entry.period, from, to, timezone)
        moved = { ...opens, value: `${opens.value}/${closes}` }
      }
      after.push(moved)
      moves.push({ item: moved, from, to })
    }
  }
  const exclusions = moves.filter((move) => move.item.name === 'EXDATE')
  const excluded = new Set(exclusions.map((move) => move.from))
  const listed = new Set(
    moves
      .filter((move) => move.item.name === 'RDATE' && !excluded.has(move.from))
      .map((move) => move.to)
  )
  const landed = new Set(
    moves.filter((move) => move.item.name === 'RDATE').map((move) => move.to)
  )
  const lost = new Set(
    exclusions
      .filter(
        (move) =>
          listed.has(move.to) ||
          (keep && !landed.has(move.to) && !keep(move.from, move.to))
      )
      .map((move) => move.item)
  )
  // Dates the move takes from other instants onto one value, as a date of
  // the month and one counted from its end may, or two times of a day made
  // all day, are written once. Those that named one instant before, as in
  // two zones, are left as they were.
  const written = new Map<string, number>()
  for (const move of moves) {
    if (lost.has(move.item)) continue
    const { name, params, value } = move.item
    const key = `${name} ${JSON.stringify(params ?? {})} ${value}`
    const first = written.get(key)
    if (first === undefined) written.set(key, move.from)
    else if (first !== move.from) lost.add(move.item)
  }
  return { before, after: after.filter((item) => !lost.has(item)) }
}

/**
 * The end `value` of a period of the date property `item` that began at
 * `from` and begins at `to` once moved, written as `opens`: `to` on by the
 * time the period lasts, in the form the end had where that names the
 * instant, else as that duration, as for an end at the second time its
 * reading comes round, which its reading would name the first of, or one
 * whose start is now written in UTC.
 */
function lasting(
  item: Property,
  opens: Property,
  value: string,
  from: number,
  to: number,
  timezone: string
): string {
  const single = { ...item, value: value.trim() }
  const was = propertyInstant(single, timezone)?.seconds
  if (was === undefined) return value
  const target = to + was - from
  const written = valueLike(single, target, timezone)
  return opens.value.endsWith('Z') === written.endsWith('Z') &&
    propertyInstant({ ...item, value: written }, timezone)?.seconds === target
    ? written
    : durationValue(target - to)
}

/**
 * One date-time `value` of the date property `item` moved as `shift` moves
 * it (cutDates), in the form it had where that names the instant it lands
 * on, one under UTC's TZID of a series in UTC in the UTC form its start
 * takes, else at the instant itself, in UTC, as for a date in another zone
 * than its series' that lands at the second time that zone reads it. One
 * that will not read stays as it is.
 */
function moving(
  item: Property,
  value: string,
  shift: Shift,
  timezone: string
): Property {
  const single = { ...item, value: value.trim() }
  const seconds = propertyInstant(single, timezone)?.seconds
  if (seconds === undefined) return single
  const params = { ...item.params }
  delete params.TZID
  const clock = shift.clock(seconds, single)
  if (clock) {
    // One of a series written in UTC takes the UTC form, as its start does
    // (stamped).
    return item.params?.TZID?.[0] === 'UTC'
      ? { ...single, params, value: `${readingValue(clock)}Z` }
      : { ...single, value: readingValue(clock) }
  }
  const target = shift(seconds, single)
  const written = { ...single, value: valueLike(single, target, timezone) }
  if (
    /^\d{8}$/.test(written.value) ||
    propertyInstant(written, timezone)?.seconds === target
  ) {
    return written
  }
  return { ...single, params, value: utcValue(target) }
}

/**
 * The last floating reading that names an instant before `start` in
 * `timezone`, as a floating UNTIL that cuts a series there must: the second
 * before, or where the clocks read that a second time, as a reading names
 * the first (placing), the last they read twice. London's second 01:30 on
 * 27 October 2024 is cut at 01:59:59, the end of the first hour, after the
 * first 01:30 and before anything else.
 */
function floatingBefore(start: number, timezone: string): string {
  const named = (clock: number) => placing(clock, timezone) < start
  let last = reading(start - 1, timezone)
  // By as long as the clocks went back, every reading names `start` or later.
  let beyond = last + start - placing(last, timezone)
  while (beyond - last > 1) {
    const middle = Math.floor((last + beyond) / 2)
    if (named(middle)) last = middle
    else beyond = middle
  }
  return readingValue({ ...parted(last), seconds: ((last % 60) + 60) % 60 })
}

/**
 * The series cut to end just before the occurrence at `start`: the master's
 * rule gains an UNTIL there and loses any COUNT, and the overrides and listed
 * dates from that occurrence on are dropped. A series of listed dates alone,
 * with no rule, keeps those before the occurrence. Null when the occurrence
 * is the series' first, since nothing would be left, or when the event is no
 * series. A series of whole days ends the day before the occurrence's date
 * (dated), the one the listing gives it where `given`. The Android client
 * cuts a series the same way (truncated).
 */
export function truncatedSeries(
  components: Component[],
  start: number,
  timezone: string,
  given?: string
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
  // clock reads for a floating series, whose UNTIL must float too. The
  // server bounds a floating series by the readings it builds at, so its
  // UNTIL is the second before the reading the occurrence cut at is written
  // at, where that is known (occurred), as for 02:30 on a day the clocks
  // skip it, placed at 03:30, whose second before is 02:29:59, not 03:29:59;
  // else the last reading placed before it (floatingBefore).
  const written = isFloating(dtstart)
    ? occurred(master, start, timezone, timezone, given)
    : undefined
  const until = /^\d{8}$/.test(dtstart.value)
    ? dateValue(addDays(dated(start, zone || timezone, given), -1))
    : written !== undefined
      ? readingValue({
          ...parted(written - 1),
          seconds: (((written - 1) % 60) + 60) % 60,
        })
      : isFloating(dtstart)
        ? floatingBefore(start, timezone)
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

// The parts of a rule naming times of day, with the seconds each counts in
// and how many there are.
const TIMES: [string, number, number][] = [
  ['BYHOUR', 3600, 24],
  ['BYMINUTE', 60, 60],
  ['BYSECOND', 1, 60],
]

/**
 * Whether the series whose rule is `rule` and whose start reads `first` has
 * an occurrence at the reading `at`, both as reading counts them: on its day
 * (generates), at the time of day the rule names, or the start's where it
 * names none; for one more often than daily, on its steps from its start, at
 * every hour, minute or second it steps by where it names none. Undefined
 * for a rule it does not read, one whose days it does not, though one naming
 * positions has none on a day it would not have without them.
 */
function gives(rule: string, first: number, at: number): boolean | undefined {
  const parts = new Map(
    rule.split(';').map((part) => {
      const [name, value = ''] = part.split('=')
      return [name.trim().toUpperCase(), value.trim().toUpperCase()]
    })
  )
  const daily = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']
  const steps: Record<string, number | undefined> = {
    HOURLY: 3600,
    MINUTELY: 60,
    SECONDLY: 1,
  }
  const frequency = parts.get('FREQ') ?? ''
  const step = steps[frequency]
  if (!daily.includes(frequency) && step === undefined) return undefined
  for (const [name, size, most] of TIMES) {
    const unit = (clock: number) =>
      Math.floor((((clock % 86400) + 86400) % 86400) / size) % most
    // A part it does not name is its start's, but every value where it
    // steps by that part or a smaller one, as an hourly rule's hours.
    const named = parts.get(name)?.split(',').map(Number)
    if (
      named
        ? !named.includes(unit(at))
        : !(step !== undefined && size >= step) && unit(at) !== unit(first)
    )
      return false
    parts.delete(name)
  }
  // One more often than daily steps every so many hours, minutes or seconds
  // from its start, on any day the rest of it names.
  if (step !== undefined) {
    const interval = Math.max(1, Number(parts.get('INTERVAL') ?? 1) || 1)
    const taken = Math.floor(at / step) - Math.floor(first / step)
    if (taken < 0 || taken % interval !== 0) return false
    parts.delete('INTERVAL')
    parts.set('FREQ', 'DAILY')
  }
  const positions = parts.delete('BYSETPOS')
  const days = [...parts].map(([name, value]) => `${name}=${value}`).join(';')
  const found = generates(days, parted(first).day, parted(at).day)
  return found && positions ? undefined : found
}

/**
 * Whether the series whose rule is `rule` and whose start reads `first`
 * gives the date at the reading `at`, judged to the minute: at the start's
 * seconds (gives), so a date listed at seconds past a minute the rule gives
 * is the rule's own.
 */
function minutely(
  rule: string,
  first: number,
  at: number
): boolean | undefined {
  const second = (value: number) => ((value % 60) + 60) % 60
  return gives(rule, first, at - second(at) + second(first))
}

/**
 * The reading a series' start is written at, as reading counts it: a whole
 * day's at its midnight, though the clocks skip it, as Havana's do on 9 March
 * 2025, when its first hour reads 01:00.
 */
function opening(master: Component, zone: string, timezone: string) {
  const dtstart = property(master, 'DTSTART')
  const first = masterStart(master, timezone)
  if (!dtstart || first === null) return undefined
  if (/^\d{8}$/.test(dtstart.value.trim()))
    return clocked(dated(first, zone), 0)
  return live(dtstart, first, zone, timezone) ?? reading(first, zone)
}

/**
 * Whether the occurrence of `master`'s series at `start` is there by a date
 * it lists alone, which its rule does not give, as one at another time of
 * day, or at the second time its reading comes round. `given` is what the
 * listing gives it (occurred, dated).
 */
function added(
  master: Component,
  start: number,
  zone: string,
  timezone: string,
  given?: string
): boolean {
  const first = opening(master, zone, timezone)
  const listed = master.properties.some(
    (item) =>
      item.name === 'RDATE' &&
      dateList(item, timezone).some((entry) => entry.seconds === start)
  )
  if (first === undefined || !listed) return false
  const whole = /^\d{8}$/.test(propertyValue(master, 'DTSTART').trim())
  const clock = whole
    ? clocked(dated(start, zone, given), 0)
    : (occurred(master, start, zone, timezone, given) ?? reading(start, zone))
  if (!whole && placing(clock, zone) !== start) return true
  return gives(propertyValue(master, 'RRULE'), first, clock) !== true
}

/** The COUNT of a rule, or undefined for one without. */
function limit(rule: string): number | undefined {
  const count = /(?:^|;)\s*COUNT=(\d+)/i.exec(rule)
  return count ? Number(count[1]) : undefined
}

/**
 * Whether the rule of `master`'s series gives `count` occurrences before
 * `start`, so a COUNT of as many leaves none at or after it. Counted once a
 * day, at the start's time of day, which is never too many; false for a rule
 * whose days are not read (gives).
 */
function spent(
  master: Component,
  count: number,
  start: number,
  zone: string,
  timezone: string
): boolean {
  const rule = propertyValue(master, 'RRULE')
  const first = opening(master, zone, timezone)
  if (first === undefined || count > (limit(rule) ?? count)) return false
  let found = 0
  const last = reading(start, zone)
  for (let clock = first; clock <= last && found < count; clock += 86400) {
    const given = gives(rule, first, clock)
    if (given === undefined) return false
    if (given && placing(clock, zone) < start) found++
  }
  return found >= count
}

/** `rule` with its COUNT, where it has one, letting one more in. */
function raised(rule: string): string {
  return rule
    .split(';')
    .map((part) => {
      const count = /^COUNT=(\d+)$/i.exec(part.trim())
      return count ? `COUNT=${Number(count[1]) + 1}` : part
    })
    .join(';')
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
 * occurrences the old event keeps, so as many are left as there were. A
 * draft that does not repeat leaves the new event none of them. Null when
 * the occurrence is the series' first,
 * which makes the edit one of the whole series. `given` is the reading the
 * listing gives the occurrence (occurred), or an all-day one's date (dated).
 * A draft opened from the override for this and future occurrences that
 * governs the occurrence, `governing` (governedDraft), begins the new series
 * where that override placed it: the overrides carried name their
 * occurrences moved as far as the series' are, but their own times move by
 * as far as the draft was moved from there alone.
 */
export function splitSeries(
  components: Component[],
  draft: EventDraft,
  start: number,
  timezone: string,
  given?: string,
  governing?: { override: number; start: number }
): { before: Component[]; after: Component[] } | null {
  const before = truncatedSeries(components, start, timezone, given)
  const master = masterComponent(components)
  const move = master && motion(master, draft, timezone, { start, given })
  if (!before || !master || !move) return null
  // How far the governing override placed the occurrence from its place in
  // the series, on the series' clock, which the overrides carried do not
  // move by.
  const governed = governedDraft(
    components,
    start,
    draft.calendar,
    timezone,
    governing
  )
  const slot = governed && situated(components, start, timezone, given)
  const offset =
    governed && slot
      ? (() => {
          const placed = reading(
            draftInstants(governed).start,
            move.zone.source
          )
          const from = clocked(slot.day, slot.minutes)
          return {
            clock: placed - from,
            days: daysBetween(slot.day, parted(placed).day),
          }
        })()
      : undefined
  // Measured from the occurrence's reading in the series to the new
  // series' start as it is written, as editedComponents measures a move
  // (motion).
  const { zone, begins, shift } = move
  const head = draftComponent(move.draft, master)
  if (!recurs(head)) return { before, after: [head] }
  const { after: dates } = cutDates(
    master.properties,
    start,
    shift,
    timezone,
    undefined,
    head
  )
  const listed = dates.filter(
    (item) => item.name === 'RDATE' || item.name === 'EXDATE'
  )
  // An occurrence at the second time its reading comes round, such as a date
  // listed at London's second 01:30 on 27 October 2024, begins a series
  // written at that reading (bare), the first, so that it repeats on its
  // zone's clock. The first, which the old series keeps, is left out, and
  // the second listed beside it, as an occurrence of its own.
  const second = bare(draft) ? noted(draft, 'start') : undefined
  // The new series has as many occurrences as the old had at or after the
  // cut. The server takes from its COUNT those the old rule gave before it,
  // so one begun at a date the old rule did not give counts that start too
  // where its own rule gives it, as the server counts only those, and lets
  // one more in. A rule with none left, and not giving the start either,
  // goes: no COUNT is of none.
  const rule = propertyValue(head, 'RRULE')
  const opens = clocked(draft.start, draft.startTime)
  const extra = added(master, start, zone.source, timezone, given)
  const counted = extra && gives(rule, opens, opens) !== false
  const count = limit(rule)
  const none =
    extra &&
    !counted &&
    count !== undefined &&
    spent(master, count, start, zone.source, timezone)
  const named = recurrenceIdentifier(head, begins, timezone)
  const moved =
    second === undefined
      ? listed
      : [
          ...listed.filter(
            (item) =>
              item.name !== 'RDATE' ||
              dateList(item, timezone).every((day) => day.seconds !== second)
          ),
          { name: 'RDATE', params: {}, value: utcValue(second) },
          { name: 'EXDATE', params: named.params, value: named.value },
        ]
  const properties = [
    ...head.properties
      .filter(
        (item) =>
          item.name !== 'RDATE' &&
          item.name !== 'EXDATE' &&
          !(none && item.name === 'RRULE')
      )
      .map((item) =>
        counted && item.name === 'RRULE'
          ? { ...item, value: raised(item.value) }
          : item
      ),
    ...moved,
  ]
  const carried = carriedOverrides(
    components,
    master,
    head,
    start,
    shift,
    draft.calendar,
    timezone,
    undefined,
    offset
  )
  // An exclusion or an override that, moved, names no occurrence of the new
  // series, as one of a day a rule set to repeat less often leaves out, goes:
  // it would exclude nothing, or show the occurrence it changed where the
  // series has none.
  const series = { ...head, properties }
  const occurs = (item: Property | undefined) => {
    const at = item && propertyInstant(item, timezone)?.seconds
    return (
      at === undefined ||
      at === null ||
      names(series, at, zone.target, timezone) !== false
    )
  }
  return {
    before,
    after: [
      {
        ...series,
        properties: properties.filter(
          (item) => item.name !== 'EXDATE' || occurs(item)
        ),
      },
      ...carried.filter((item) => occurs(property(item, 'RECURRENCE-ID'))),
    ],
  }
}

/**
 * `written`, a RECURRENCE-ID naming a moved occurrence, with the parameters
 * of `named`, the one it replaces, other than its own form's (TZID, VALUE):
 * RANGE=THISANDFUTURE among them, without which an override governing every
 * later occurrence would govern its own alone.
 */
function kept(written: Property, named: Property): Property {
  const params = Object.fromEntries(
    Object.entries(named.params ?? {}).filter(
      ([key]) => key.toUpperCase() !== 'TZID' && key.toUpperCase() !== 'VALUE'
    )
  )
  if (Object.keys(params).length === 0) return written
  return { ...written, params: { ...written.params, ...params } }
}

/**
 * The overrides of occurrences at or after `from`, following a master that
 * moved as `shift` moves a date (shifting): each keeps its own title and
 * zones, moves by the same shift, its start and its end each, one all day
 * by the whole days its occurrence's day moves, and names its occurrence,
 * moved likewise, as the new master does. Each is moved from its
 * reading as written, so one written at a time the clocks skip goes on
 * naming the occurrence it replaces, and is written at its moved reading
 * where it is written in the zone the series now repeats in. A move taking
 * overrides of two occurrences onto one is refused (Unmovable): either
 * would lose the other's changes. Copies of one override move together.
 * `offset`, on the series' clock and in days, is how much of the shift the
 * overrides' own times do not move by, as for a new series begun where an
 * override for this and future occurrences placed its first (splitSeries).
 */
function carriedOverrides(
  components: Component[],
  master: Component,
  head: Component,
  from: number,
  shift: Shift,
  calendar: string,
  timezone: string,
  keep?: (from: number, to: number) => boolean,
  offset: { clock: number; days: number } = { clock: 0, days: 0 }
): Component[] {
  const series = new Set(['RECURRENCE-ID', 'RRULE', 'RDATE', 'EXDATE'])
  const out: Component[] = []
  // The occurrences the overrides kept replace: two on one would each lose
  // the other's changes, so the move is refused (Unmovable).
  // A copy of one override, as another client may store, is not another.
  const replaced = new Map<number, number>()
  const claim = (seconds: number, source: number) => {
    const first = replaced.get(seconds)
    if (first !== undefined && first !== source) throw new Unmovable()
    replaced.set(seconds, source)
  }
  for (const item of components) {
    if (item === master || item.name !== 'VEVENT') continue
    const id = property(item, 'RECURRENCE-ID')
    const instant = id ? propertyInstant(id, timezone) : null
    if (!id || instant === null || instant.seconds < from) continue
    const occurrence = shift(instant.seconds, id)
    const named = shift.clock(instant.seconds, id)
    // An override stays as it is while its occurrence does, by instant and
    // by reading: one moved from 01:45 to 02:45 on a day the clocks skip
    // from 02:00 to 03:00 names the same instant, at a new reading. One that
    // names it as a day where the series is now timed, or at a time where
    // it is now all day, names it in the series' form.
    const whole = (value: string) => /^\d{8}$/.test(value.trim())
    if (
      occurrence === instant.seconds &&
      (!named || readingValue(named) === id.value.trim()) &&
      whole(id.value) === whole(propertyValue(head, 'DTSTART'))
    ) {
      claim(instant.seconds, instant.seconds)
      out.push(item)
      continue
    }
    // One `keep` refuses, from its occurrence to where it lands, goes.
    if (keep && !keep(instant.seconds, occurrence)) continue
    claim(occurrence, instant.seconds)
    const read = componentDraft(item, calendar, timezone)
    const opens = property(item, 'DTSTART')
    const closes = property(item, 'DTEND')
    // Its ends move as far on the clock as the occurrence it replaces, so
    // one moved off it stays as far from it: a rule's day can move further,
    // or less far, than the series' start (motion). One all day moves by
    // the whole days its occurrence's day moves, so it stays as many days
    // from it.
    const along = shift.along(shift.by(instant.seconds, id) - offset.clock)
    const moved = read.allday
      ? shiftedStart(
          read,
          addDays(read.start, shift.days(instant.seconds, id) - offset.days),
          read.startTime
        )
      : shiftedDraft(
          read,
          (seconds) => along(seconds, opens),
          (seconds) => along(seconds, closes)
        )
    // Each end written on the series' clock keeps its moved reading, which
    // may be one the clocks skip; where it reads its own instant, as
    // shiftedDraft reads it, the two agree.
    const { start, finish } = draftInstants(read)
    const first = read.allday || !opens ? null : along.clock(start, opens)
    const last = read.allday || !closes ? null : along.clock(finish, closes)
    const placed = {
      ...moved,
      ...(first ? { start: first.day, startTime: first.minutes } : {}),
      ...(last ? { finish: last.day, finishTime: last.minutes } : {}),
    }
    // The end follows the moved start by the time the override lasted: at
    // its moved reading where that names the instant, else at the instant,
    // held where it is the second time its reading comes round. One at the
    // second, which its reading would move as the first, so keeps its length.
    const target = draftInstants(placed).start + finish - start
    const ends =
      read.allday || draftInstants(placed).finish === target
        ? null
        : standing(target, placed.zone.finish)
    const own = ends
      ? holding(
          { ...placed, finish: ends.day, finishTime: ends.minutes },
          held(placed, 'start'),
          ends.instant
        )
      : placed
    const rewritten = draftComponent(lone(own), item)
    out.push({
      ...rewritten,
      properties: [
        ...rewritten.properties.filter((entry) => !series.has(entry.name)),
        kept(recurrenceIdentifier(head, occurrence, timezone, named), id),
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
  return lone(own)
}

/**
 * The draft a copy opens on when the editor holds changes not yet saved: the
 * form as it stands, so nothing typed is lost, while the stored event is left
 * as it is. A one-off event copies as the form reads. The form of a series
 * holds the opened occurrence's dates (openedDraft), so "This event" copies it
 * where it is, with no repeat, and "All events" moves it back to the series'
 * start as saving does (seriesDraft), override or not, its rule's weekdays
 * moving with that start as saving moves them (motion). `given` is the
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
  if (scope === 'one') return lone(draft)
  // Its rule's weekdays move with its start, as saving moves them (motion),
  // and the repeat settings name those its rule then does.
  const written = seriesDraft(draft, master, start, timezone, given)
  const moved = motion(master, written, timezone)?.draft ?? written
  if (!moved.repeat.rule || moved.repeat.rule === written.repeat.rule)
    return moved
  const { weekdays } = ruleRepeat(moved.repeat.rule, timezone)
  return { ...moved, repeat: { ...moved.repeat, weekdays } }
}

// regional's answer for each zone name it has been asked about.
const regionalAnswers = new Map<string, string | undefined>()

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
  // The answer for a name never changes within a page, and building a
  // formatter costs far more than looking it up: the listing asks for both
  // ends of every occurrence on each render.
  if (regionalAnswers.has(zone)) return regionalAnswers.get(zone)
  let answer: string | undefined
  try {
    const named = new Intl.DateTimeFormat('en-US', { timeZone: zone }) // i18n-format-ok: resolves the zone's name, formats nothing
    answer = named.resolvedOptions().timeZone === 'UTC' ? undefined : zone
  } catch {
    answer = zone
  }
  regionalAnswers.set(zone, answer)
  return answer
}

/**
 * `draft` moved `days` days as one occurrence alone moves: a start written
 * in UTC by `timezone`'s clock, the user's, so it keeps the time of day it
 * is drawn at there across a change of clocks (regional), and any other by
 * its own; the end follows by the time the event lasts. The ends stay
 * written in the zones they were.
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
  // The end follows by the time the event lasts (shiftedStart), so one at
  // the second time its reading comes round does not land on the first.
  return shiftedStart(draft, opens.day, opens.minutes)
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
  const draft: EventDraft = {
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
  // An end at the second time its reading comes round is held there.
  return instance.allday
    ? draft
    : spannedDraft(draft, instance.start, instance.finish)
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
  const draft: EventDraft = {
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
  // An end at the second time its reading comes round is held there.
  return options.allday ? draft : spannedDraft(draft, from, to)
}

/**
 * The draft with its start moved to `day` at `minutes`, and its end moved by
 * as much, so the event keeps its length: an end pushed past midnight lands
 * on the next day rather than stopping at the end of this one. A timed
 * event keeps the time it lasts; an all-day one its days. A start set to the
 * day and time it reads stays as it is, held where it is held (standing).
 */
export function shiftedStart(
  draft: EventDraft,
  day: string,
  minutes: number
): EventDraft {
  if (day === draft.start && minutes === draft.startTime) return draft
  if (!draft.allday) {
    // The end at the time the event lasted after the new start, so a
    // change of clocks between them cannot shorten it: on London's 27
    // October 2024 an hour from the first 01:30 ends at the second
    // (standing), and moved to start at 00:30 ends at the first. The start
    // keeps its seconds, and the end follows it by as many.
    const { start, finish } = draftInstants(draft)
    const begins =
      timestampAt(day, minutes, draft.zone.start) + (draft.seconds?.start ?? 0)
    const ends = standing(begins + finish - start, draft.zone.finish)
    return holding(
      {
        ...draft,
        start: day,
        startTime: minutes,
        finish: ends.day,
        finishTime: ends.minutes,
      },
      undefined,
      ends.instant
    )
  }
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
 * `draft` with its ends in the zones `zone`, each keeping its clock
 * reading, as a zone change in the editor does, and one whose zone stays the
 * instant it is shown at. An end shown at the second time its reading comes
 * round (noted), which the reading in another zone cannot say, instead has
 * the end follow the start by the time the event lasts (shiftedStart), so it
 * keeps its length.
 */
export function zonedDraft(
  draft: EventDraft,
  zone: { start: string; finish: string }
): EventDraft {
  const next = { ...draft, zone }
  const stays = (end: 'start' | 'finish') =>
    currentZone(zone[end]) === currentZone(draft.zone[end])
  const lost = (end: 'start' | 'finish') =>
    !stays(end) && noted(draft, end) !== undefined
  if (draft.allday || (!lost('start') && !lost('finish'))) return next
  const { start, finish } = shown(draft)
  const begins = stays('start')
    ? start
    : timestampAt(draft.start, draft.startTime, zone.start)
  const ends = standing(begins + finish - start, zone.finish)
  return holding(
    { ...next, finish: ends.day, finishTime: ends.minutes },
    stays('start') ? noted(draft, 'start') : undefined,
    ends.instant
  )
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
