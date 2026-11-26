// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { t } from '@lingui/core/macro'
import { zoneCity, type useFormat } from '@mochi/web'
import { ruleWords, type RuleFormat } from '@/hooks/use-rule-summary'
import type { EventDraft, Repeat } from '@/lib/ical'

type Format = Pick<
  ReturnType<typeof useFormat>,
  'formatLongDate' | 'formatClock' | 'formatDayRange' | 'timestampAt'
> &
  RuleFormat

/**
 * When an event is, as a person reads it: its day, and for an event at a
 * time the clock at each end and the zone they were written in, named once
 * where both ends share it and at each end where they do not.
 */
function eventWhen(draft: EventDraft, format: Format): string {
  if (draft.allday) {
    // Midday of each day, so the dates read the same in every zone.
    const first = new Date(format.timestampAt(draft.start, 720) * 1000)
    if (draft.finish <= draft.start) return format.formatLongDate(first)
    const last = new Date(format.timestampAt(draft.finish, 720) * 1000)
    return format.formatDayRange(first, last)
  }
  const zones = draft.zone
  const start = new Date(
    format.timestampAt(draft.start, draft.startTime, zones.start) * 1000
  )
  const finish = new Date(
    format.timestampAt(draft.finish, draft.finishTime, zones.finish) * 1000
  )
  const shared = zones.start === zones.finish
  const city = (zone: string) => (shared ? '' : ` ${zoneCity(zone)}`)
  const day = format.formatLongDate(start, zones.start)
  const clock = `${format.formatClock(start, zones.start)}${city(zones.start)}`
  const ending = `${format.formatClock(finish, zones.finish)}${city(zones.finish)}`
  let span: string
  if (finish <= start) {
    span = `${day} ${clock}`
  } else if (draft.finish === draft.start) {
    const from = clock
    const to = ending
    span = t`${day}, ${from} to ${to}`
  } else {
    const from = `${day} ${clock}`
    const to = `${format.formatLongDate(finish, zones.finish)} ${ending}`
    span = t`${from} to ${to}`
  }
  return shared ? `${span} (${zoneCity(zones.start)})` : span
}

/**
 * How a series repeats, in words: "Every week, on Monday", or "Repeats" for
 * a rule with parts the summary cannot say. Empty for an event that does not.
 */
function eventRepeat(repeat: Repeat, format: Format): string {
  if (!repeat.rule && repeat.frequency === 'never') return ''
  return ruleWords(repeat, format) ?? t`Repeats`
}

/**
 * An event in words, as a post or message of it starts: its name, when it
 * is, how it repeats, where it is, and what it is about, each a paragraph of
 * its own, since a feed's post joins lines a single newline parts.
 */
export function eventWords(draft: EventDraft, format: Format): string {
  return [
    draft.title.trim() || t`(No title)`,
    eventWhen(draft, format),
    eventRepeat(draft.repeat, format),
    draft.location.trim(),
    draft.description.trim(),
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** The event's own web address, when it has one a link may open. */
export function eventAddress(draft: EventDraft): string | undefined {
  const url = draft.url?.trim() ?? ''
  return /^https?:\/\/\S+$/i.test(url) ? url : undefined
}
