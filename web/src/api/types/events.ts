// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.

/** One iCalendar property of a component: its name, parameters and value. */
export interface Property {
  name: string
  params: Record<string, string[]>
  value: string
}

/** A VEVENT (or a VALARM beneath one) as the server reads and writes it. */
export interface Component {
  name: string
  properties: Property[]
  components: Component[]
}

/** A stored event: its columns, its text and its parsed component tree. */
export interface Event {
  id: string
  calendar: string
  slug: string
  uid: string
  etag: string
  component: string
  summary: string
  start: number
  finish: number
  allday: boolean
  recurring: boolean
  created: number
  updated: number
  ics: string
  components: Component[]
}

/** One occurrence in a listed range, recurrences already expanded. */
export interface Instance {
  /** The stored event, or `birthday-<contact>` for a derived birthday. */
  event: string
  calendar: string
  colour: string
  readonly: boolean
  uid: string
  component: string
  summary: string
  location: string
  description: string
  status: string
  start: number
  finish: number
  allday: boolean
  /** Present on all-day occurrences only, as YYYY-MM-DD. */
  date?: string
  recurring: boolean
  /** True when this occurrence is a RECURRENCE-ID override of its series. */
  exception?: boolean
  /**
   * On an override, the start of the occurrence it replaces, given as `start`
   * is.
   */
  occurrence?: number
  /**
   * The override that governs the occurrence, by its RECURRENCE-ID given as
   * `start` is: an override's own, and on each later occurrence an override
   * for this and future occurrences takes, that override's, where
   * `occurrence` is the series occurrence it stands for. Absent on the
   * series' own occurrences, and from a core that predates it.
   */
  override?: number
  /** The occurrence carries a reminder of its own. */
  alarm?: boolean
  /**
   * On a timed occurrence written at a clock reading its zone skips, the
   * reading it is written at, "YYYYMMDDTHHMMSS", where `start` is where the
   * server places it, after the gap (RFC 5545 3.3.5): the 10 March 2024
   * occurrence of a New York series at 02:30 has its start at 03:30 in
   * summer time and its reading at 02:30. Absent on every other occurrence.
   */
  reading?: string
  /**
   * The zone each end was written in: "UTC" for a UTC value, "" for a
   * floating one; absent on all-day occurrences.
   */
  zone?: { start: string; finish: string }
  /**
   * Never sent by the server: the key a copy, or the occurrence dragged of
   * a series moved whole or from one on, is drawn with while it is written,
   * apart from the occurrence it copies and those the move leaves (see
   * identity).
   */
  key?: string
}

export interface InstancesResponse {
  instances: Instance[]
  /** Some occurrences were left out: an event's share, or the listing's limit. */
  truncated: boolean
  /**
   * The listing stopped at the most one answer holds, so a shorter range can
   * answer whole; where only an event's share cut it, a shorter one is cut
   * the same.
   */
  full?: boolean
  /**
   * Never sent by the server: the number of the fetch that brought this
   * listing, in the order fetches began (see begin in use-previews).
   */
  fetch?: number
}

/** Where the shown calendars' events begin and end, in unix seconds. */
export interface BoundsResponse {
  /** The earliest start, 0 when there is nothing. */
  first: number
  /** The last finish of anything that ends, 0 when nothing does. */
  last: number
  /** True when something repeats without end, so there is no last. */
  endless: boolean
}

export interface EventResponse {
  event: Event
}
