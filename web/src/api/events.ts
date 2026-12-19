// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { requestHelpers, type EventMove } from '@mochi/web'
import endpoints from '@/api/endpoints'
import { body, form, quiet } from '@/api/request'
import type {
  BoundsResponse,
  Component,
  Event,
  EventResponse,
  Instance,
  InstancesResponse,
} from '@/api/types/events'
import type { EventDraft, Scope } from '@/lib/ical'

export interface CreateEvent {
  calendar?: string
  components: Component[]
}

export interface UpdateEvent {
  event: string
  etag?: string
  calendar?: string
  components?: Component[]
}

/**
 * The override for this and future occurrences that governs an occurrence:
 * its RECURRENCE-ID as the listing gives it (Instance.override), and where
 * the occurrence is listed.
 */
interface Governing {
  override: number
  start: number
}

/**
 * The editor's form for an event, or for one occurrence of it, which the
 * server reads from the stored event.
 */
export interface OpenEvent {
  event: string
  /**
   * The occurrence of its series, as the listing gives a start: an
   * override's is the one it replaces (Instance.occurrence).
   */
  occurrence?: number
  /**
   * What the listing gives the occurrence: the reading its zone skips, or an
   * all-day one's date (Instance.reading, Instance.date).
   */
  given?: string
  governing?: Governing
  /** The form a copy of the occurrence, or of the whole series, opens on. */
  copy?: 'one' | 'all'
  /**
   * With `copy`, the editor's form holding changes not yet saved: the
   * answer is what that form copies as.
   */
  form?: EventDraft
  /** The zone the form shows times in. */
  timezone: string
}

export interface OpenResponse {
  event: Event
  draft: EventDraft
}

/**
 * The editor's form saved over an event, or over the occurrence it was
 * opened on, for "This event" or "This and following"; with no event, a new
 * event made from it.
 */
export interface SaveEvent {
  event?: string
  etag?: string
  calendar?: string
  draft: EventDraft
  scope?: Scope
  occurrence?: number
  given?: string
  governing?: Governing
  timezone: string
}

interface SaveResponse {
  /**
   * The event the form goes on as: the one saved, or the event of its own
   * one occurrence taken to another calendar became; for "This and
   * following", the series cut before the occurrence.
   */
  event: Event
  /** For "This and following", the new series, which the form goes on as. */
  following?: Event
  /** Where the occurrence saved now starts, in unix seconds. */
  start?: number
  /** The occurrence of its series it now is, as the listing gives a start. */
  occurrence?: number
  /** The override for this and future occurrences governing it there. */
  override?: number
  /**
   * The form as it goes on, as reading the event again would give it: for a
   * new event the form goes on as, that event read at the occurrence.
   */
  draft?: EventDraft
}

/**
 * Where a drag left an occurrence: a block moved or resized in the day and
 * week grids, its new span, with the clock reading a block moved within the
 * grid was dropped at (EventMove.reading); a chip dropped on another day in
 * the month and multiweek views; a block dropped in the all-day band, which
 * makes it all day on that day; or a block dropped on another calendar.
 */
export type Drop =
  | {
      kind: 'time'
      start: number
      finish: number
      reading?: EventMove['reading']
    }
  | { kind: 'day'; day: string }
  | { kind: 'allday'; day: string }
  | { kind: 'calendar' }

export interface MoveEvent {
  event: string
  etag: string
  scope: Scope
  drop: Drop
  /** The occurrence dragged, as the listing gave it. */
  instance: Instance
  /** The calendar it was dropped on, for a drop on another calendar. */
  calendar?: string
  /** Copies rather than moves. */
  copy?: boolean
  /** The preference to draw each event in its own zone. */
  zones?: boolean
  timezone: string
}

interface MoveResponse {
  /** The event as written; as it was, for a copy. */
  event: Event
  /** For "This and following", the new series from the occurrence on. */
  following?: Event
  /**
   * The event a copy, or one occurrence taken alone to another calendar,
   * made.
   */
  created?: Event
}

/**
 * Which of a series a delete takes: one occurrence, it and every one after
 * it, or the whole event.
 */
export interface DeleteScope {
  scope: Scope
  occurrence: number
  given?: string
  timezone: string
}

/** A delete's answer: the series as written where it was not deleted whole. */
interface DeleteResponse {
  event?: Event
}

export const eventsApi = {
  /**
   * Every occurrence in [start, finish), in unix seconds, of every calendar
   * but the hidden ones: the hidden set is kept in this browser, so the page
   * can ask before the calendar list has answered.
   */
  list: (
    start: number,
    finish: number,
    hidden: string[] = [],
    timezone?: string
  ): Promise<InstancesResponse> =>
    requestHelpers.get<InstancesResponse>(endpoints.events.list, {
      ...quiet,
      params: {
        start: String(start),
        finish: String(finish),
        ...(hidden.length ? { hidden: hidden.join(',') } : {}),
        // The zone "auto" resolved to here, so the server expands floating
        // times and day boundaries in the zone the views draw in.
        ...(timezone ? { timezone } : {}),
      },
    }),

  /** The first and last moments the calendars not hidden have anything on. */
  bounds: (hidden: string[] = []): Promise<BoundsResponse> =>
    requestHelpers.get<BoundsResponse>(endpoints.events.bounds, {
      ...quiet,
      params: hidden.length ? { hidden: hidden.join(',') } : {},
    }),

  get: (event: string): Promise<EventResponse> =>
    requestHelpers.post<EventResponse>(endpoints.events.get, body({ event }), {
      ...form,
      ...quiet,
    }),

  /**
   * The form the editor opens on. A copy carrying an unsaved form is posted,
   * the form being too long for an address.
   */
  open: (request: OpenEvent): Promise<OpenResponse> => {
    const fields: Record<string, string> = {
      event: request.event,
      timezone: request.timezone,
      ...(request.occurrence === undefined
        ? {}
        : { occurrence: String(request.occurrence) }),
      ...(request.given ? { given: request.given } : {}),
      ...(request.governing
        ? { governing: JSON.stringify(request.governing) }
        : {}),
      ...(request.copy ? { copy: request.copy } : {}),
    }
    if (request.form) {
      return requestHelpers.post<OpenResponse>(
        endpoints.events.open,
        body({ ...fields, form: JSON.stringify(request.form) }),
        { ...form, ...quiet }
      )
    }
    return requestHelpers.get<OpenResponse>(endpoints.events.open, {
      ...quiet,
      params: fields,
    })
  },

  save: (event: SaveEvent): Promise<SaveResponse> =>
    requestHelpers.post<SaveResponse>(endpoints.events.save, event, quiet),

  move: (event: MoveEvent): Promise<MoveResponse> =>
    requestHelpers.post<MoveResponse>(endpoints.events.move, event, quiet),

  create: (event: CreateEvent): Promise<EventResponse> =>
    requestHelpers.post<EventResponse>(endpoints.events.create, event, quiet),

  update: (event: UpdateEvent): Promise<EventResponse> =>
    requestHelpers.post<EventResponse>(endpoints.events.update, event, quiet),

  delete: (
    event: string,
    etag?: string,
    scope?: DeleteScope
  ): Promise<DeleteResponse> =>
    requestHelpers.post<DeleteResponse>(
      endpoints.events.delete,
      body({
        event,
        ...(etag ? { etag } : {}),
        ...(scope
          ? {
              scope: scope.scope,
              occurrence: String(scope.occurrence),
              timezone: scope.timezone,
              ...(scope.given ? { given: scope.given } : {}),
            }
          : {}),
      }),
      { ...form, ...quiet }
    ),
}
