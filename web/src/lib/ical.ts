// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
/* eslint-disable lingui/no-unlocalized-strings -- every literal here is an
   iCalendar protocol token, never shown to anyone. */
// The editor's own model of an event, the form, and the helpers that change
// the form alone. The server reads a stored event into the form and writes
// it back (-/events/open, -/events/save), and makes what a drag or a delete
// writes; nothing here reads or builds an iCalendar component. Everything
// here is pure: a day is YYYY-MM-DD as it reads in the named zone, a time is
// minutes since midnight, and instants are unix seconds.
import {
  addDays,
  currentZone,
  daysBetween,
  descriptionText,
  timestampAt,
  zonedDay,
  zonedMinutes,
} from '@mochi/web'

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
   * that reading in that zone is that instant, and is written at it. One
   * moved to another reading or zone is its reading, as a series' start is
   * whatever it is shown at (bare). Left out for an end with no such
   * instant.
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
   * by was moved from and to, which its rule follows: its start, moved by
   * months to a day the rule gives, does not say how far each day of the
   * month moves, or, moved on to the first month that has its day, how many
   * months.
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

/**
 * Which occurrences an edit lands on: this one, the whole series, or this
 * one and every one after it.
 */
export type Scope = 'one' | 'all' | 'following'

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

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value)
}

/** A DATE value: 20260916. */
function dateValue(day: string): string {
  return day.replace(/-/g, '')
}

/** A UTC DATE-TIME value: 20260916T080000Z. */
function utcValue(seconds: number): string {
  const date = new Date(seconds * 1000)
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  )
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

// --- The form's times ---

/**
 * The reading `seconds` gives on `zone`'s clock, and the instant itself
 * where that reading names another (EventDraft.instants): the second time a
 * reading comes round on the day the clocks go back, which the reading
 * alone names the first of. London's 01:30Z on 27 October 2024 reads 01:30,
 * which is 00:30Z.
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
 * `draft` made all day, or timed again, as the editor's switch makes it. An
 * all-day draft's days are the user's, `timezone`'s, as the server reads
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

/**
 * Where saving the editor's draft for `scope` puts the occurrence open:
 * "This event" where it writes it alone, with no repeat, "This and
 * following" where the form shows it, which begins the new series, and "All
 * events" where its series has it (draftInstants), once the form is moved
 * there.
 */
export function savedStart(draft: EventDraft, scope: Scope): number {
  if (scope === 'one')
    return draftInstants({ ...draft, repeat: emptyRepeat() }).start
  if (scope === 'following' && !draft.allday) return shown(draft).start
  return draftInstants(draft).start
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
