// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { useRef } from 'react'
import { useQueryClient, type QueryKey } from '@tanstack/react-query'
import { useLingui } from '@lingui/react/macro'
import {
  addDays,
  coveredDays,
  currentZone,
  daysBetween,
  getErrorMessage,
  toast,
  useFormat,
  zonedDay,
  zonedMinutes,
  type EventMove,
} from '@mochi/web'
import { eventsApi } from '@/api/events'
import type {
  Component,
  Event,
  Instance,
  InstancesResponse,
} from '@/api/types/events'
import {
  carriedDraft,
  clockedDraft,
  componentDraft,
  deletedOccurrence,
  draftComponent,
  draftInstants,
  drawnDraft,
  droppedDraft,
  editedComponents,
  governedDraft,
  landing,
  lone,
  masterComponent,
  occurrenceDraft,
  openedDraft,
  overrideComponent,
  readingOf,
  readingValue,
  regional,
  resizedDraft,
  shiftedStart,
  situated,
  spannedDraft,
  splitSeries,
  Unmovable,
  type EventDraft,
  type Landing,
  type Scope,
} from '@/lib/ical'
import {
  useCreateEventMutation,
  useDeleteEventMutation,
  useSplitEventMutation,
  useUpdateEventMutation,
} from '@/hooks/use-events'
import {
  governor,
  hold,
  identity,
  overlay,
  previews,
  stamped,
  type Held,
  type Listing,
} from '@/hooks/use-previews'

/** What a drag asks for beyond a new time: a copy, or another calendar. */
interface MoveOptions {
  copy?: boolean
  calendar?: string
}

/**
 * The clock reading a block was dropped at (EventMove.reading), with the
 * zone it was read in, the user's where the grid placed the block on the
 * user's clock.
 */
type Dropped = NonNullable<EventMove['reading']> & { zone: string }

/**
 * What a move makes of the draft it starts from, given the occurrence
 * dragged as the editor opens it, and its day and time of day on the clock
 * its series repeats on, as its series names it: an override's as its
 * RECURRENCE-ID is written (situated).
 */
type Change = (
  draft: EventDraft,
  opened: EventDraft,
  slot: { day: string; minutes: number }
) => EventDraft

/**
 * A move's preview held, which can be given where the write puts the
 * occurrences of its series once the stored event is read (landing), for a
 * move that does not take each as far as the one dragged, or leaves some
 * with none, and is drawn again then, on the clock the stored series
 * repeats on.
 */
type Moving = Held & {
  land: (landing: Landing | null) => void
}

/** What an instances listing was fetched for, as its query key says. */
function listed(key: QueryKey): Listing {
  const [, start, finish, hidden] = key as [string, number, number, unknown]
  return {
    start,
    finish,
    hidden: Array.isArray(hidden) ? (hidden as string[]) : [],
  }
}

// Each copy previewed is drawn under a key of its own.
let copies = 0

/** A component describing one occurrence alone, with nothing of a series on it. */
function single(draft: EventDraft, previous?: Component): Component {
  const series = new Set(['RECURRENCE-ID', 'RRULE', 'RDATE', 'EXDATE'])
  const component = draftComponent(lone(draft), previous)
  return {
    ...component,
    properties: component.properties.filter((item) => !series.has(item.name)),
  }
}

/** Whether a write takes one occurrence of a series into another calendar. */
export function leavesSeries(
  recurring: boolean,
  scope: Scope,
  from: string,
  to?: string
): boolean {
  return scope === 'one' && recurring && Boolean(to) && to !== from
}

/**
 * One occurrence of a series moved to another calendar: it becomes an event
 * of its own there, and the series keeps an exception for it. The exception
 * is built before anything is written, and the copy is taken back if the
 * series then fails to save, so the occurrence is never left in both
 * calendars. Answers the copy and the series as written, and when the
 * series' write was answered (see stamp). `given` is what the listing gives
 * the occurrence (deletedOccurrence). The copy keeps what the form does not
 * hold from the occurrence's own override, else from the override for this
 * and future occurrences governing it, `governing` (governedDraft), else
 * from the master.
 */
export function useOccurrenceMove() {
  const createMutation = useCreateEventMutation()
  const updateMutation = useUpdateEventMutation()
  const deleteMutation = useDeleteEventMutation()
  return async (
    event: Pick<Event, 'id' | 'etag' | 'components'>,
    start: number,
    draft: EventDraft,
    target: string,
    zone: string,
    given?: string,
    governing?: { override: number }
  ) => {
    const master = masterComponent(event.components)
    const components = deletedOccurrence(event.components, start, zone, given)
    if (!master || !components) throw new Error()
    const own =
      overrideComponent(event.components, start, zone) ??
      (governing &&
        overrideComponent(event.components, governing.override, zone)) ??
      master
    const { event: created } = await createMutation.mutateAsync({
      calendar: target,
      components: [single(draft, own)],
    })
    try {
      const result = await updateMutation.mutateAsync({
        event: event.id,
        etag: event.etag,
        components,
      })
      return { created, written: result.event, answered: stamped(result) }
    } catch (error) {
      await deleteMutation
        .mutateAsync({ event: created.id, etag: created.etag })
        .catch(() => undefined)
      throw error
    }
  }
}

/**
 * Dragging an occurrence to a new time, day or calendar, or copying it
 * there. The stored event is read first: a move rewrites the same component
 * the editor would, so a series keeps its rule and an override keeps being
 * an override. Every write says what it did, with a way back.
 */
export function useEventMove({
  reveal,
  zones = false,
}: {
  reveal?: (calendar: string) => void
  // Whether the grids draw each event in its own zone, as the preference says.
  zones?: boolean
} = {}) {
  const { t } = useLingui()
  const format = useFormat()
  const createMutation = useCreateEventMutation()
  const updateMutation = useUpdateEventMutation()
  const deleteMutation = useDeleteEventMutation()
  const splitMutation = useSplitEventMutation()
  const moveOccurrence = useOccurrenceMove()
  const queryClient = useQueryClient()

  // The day an occurrence is drawn on: in its own zone when events show in
  // their own zones, else in the user's, as the grids place it. One written
  // in UTC is drawn in the user's (regional).
  const drawn = (date: Date, own?: string) =>
    zonedDay(date, zones && regional(own) ? own : format.timezone)

  const done = (message: string, undo: () => Promise<unknown>) => {
    toast.success(message, {
      action: {
        label: t`Undo`,
        onClick: () => {
          undo().catch((error: unknown) => {
            toast.error(getErrorMessage(error, t`Failed to undo`))
          })
        },
      },
    })
  }

  /**
   * The occurrences a move covers drawn where it puts them, over every
   * listing, from the moment it is dropped until its write settles (see
   * Preview): the grid lets go of the dragged block at the drop, and the
   * write reads the stored event before it saves, so until the listings are
   * fetched again the old place would show. `place` gives an occurrence as
   * the move leaves it, for any listing, one fetched after the drop as well.
   * Each carries what the server will make of it, so a second drag made
   * before then moves what the first one wrote: one occurrence of a series
   * becomes the override of its place in the series. The occurrences of a
   * series moved from one on, or whole, which the server may give a new
   * event, and a copy, which has no event yet, cannot be dragged until the
   * write settles; they and a copy are drawn under keys of their own, apart
   * from the occurrences the move leaves, a copy beside the original. Answers
   * the preview held (see Held).
   */
  const preview = (
    instance: Instance,
    scope: Scope,
    place: (occurrence: Instance) => Instance,
    copy?: boolean
  ): Moving => {
    // Where in its series an occurrence falls, as the series is cut there:
    // an override's is the occurrence it replaces, wherever it was moved.
    const position = (occurrence: Instance) =>
      occurrence.occurrence ?? occurrence.start
    // The occurrence dragged is known by its identity, not its start: "This
    // event" may have moved an override onto another occurrence's start.
    const own = (occurrence: Instance) =>
      occurrence.event === instance.event &&
      (identity(occurrence) === identity(instance) ||
        (instance.recurring &&
          (scope === 'all' ||
            (scope === 'following' &&
              position(occurrence) >= position(instance)))))
    const held = previews(queryClient)
    // A drag made from where an earlier move still being written drew the
    // occurrence also takes what that move took: should its write fail and
    // its preview go, the occurrence would show both where the server holds
    // it and where this move puts it.
    const earlier = held.filter(
      (item) =>
        !item.copy &&
        item.sources.some((source) => {
          const placed = item.place(source)
          return placed !== null && identity(placed) === identity(instance)
        })
    )
    const covers = (occurrence: Instance) =>
      own(occurrence) || earlier.some((item) => item.covers(occurrence))
    // Every covered occurrence shown, the dragged one among them though the
    // drag turned the page away from the listing that held it. A listing is
    // drawn with the earlier previews only when there are any, and then only
    // what is this event's: nothing else can be covered.
    const covered = new Map<string, Instance>([[identity(instance), instance]])
    for (const [key, data] of queryClient.getQueriesData<InstancesResponse>({
      queryKey: ['instances'],
    })) {
      if (!data) continue
      const instances = held.length
        ? overlay(
            {
              ...data,
              instances: data.instances.filter(
                (occurrence) => occurrence.event === instance.event
              ),
            },
            listed(key),
            held
          ).instances
        : data.instances
      for (const occurrence of instances) {
        if (own(occurrence) && !covered.has(identity(occurrence)))
          covered.set(identity(occurrence), occurrence)
      }
    }
    const mark = ++copies
    // Where the write puts the occurrences of its series, once the stored
    // event is read, for a move that does not take each as far as the one
    // dragged (see land).
    let landing: Landing | null = null
    const moved = (occurrence: Instance): Instance | null => {
      const placed = place(occurrence)
      // An override moves as far as the occurrence it replaces, so one moved
      // off it stays as far from it. One whose occurrence the written series
      // has none of, nor any override of it, is not drawn.
      const named = occurrence.exception
        ? occurrence.occurrence
        : occurrence.start
      // An occurrence the listing gives at a reading its zone skips is read
      // there; an override's is read as the series writes it.
      const target =
        landing && occurrence.event === instance.event && named !== undefined
          ? landing(
              named,
              occurrence.exception ? undefined : occurrence.reading
            )
          : undefined
      if (target === null) return null
      // One all day by the whole days its occurrence's day moves on the
      // series' clock, as the write moves it (carriedOverrides).
      const whole =
        landing &&
        target !== undefined &&
        named !== undefined &&
        occurrence.exception &&
        occurrence.allday &&
        placed.allday
          ? addDays(
              occurrence.date ??
                zonedDay(new Date(occurrence.start * 1000), format.timezone),
              landing.days(named)
            )
          : undefined
      // A timed one as far on the clock as its occurrence, read as the
      // series writes it, though the clocks skip that reading.
      const lands =
        !landing || target === undefined || named === undefined
          ? undefined
          : whole !== undefined
            ? format.timestampAt(whole, 0)
            : occurrence.exception
              ? landing.along(named, occurrence.start)
              : target
      const shifted =
        lands === undefined
          ? placed
          : {
              ...placed,
              start: lands,
              finish: lands + placed.finish - placed.start,
              date: placed.allday
                ? (whole ?? zonedDay(new Date(lands * 1000), format.timezone))
                : undefined,
              reading: undefined,
            }
      if (copy)
        return {
          ...shifted,
          readonly: true,
          key: `${identity(shifted)}:copy${mark}`,
        }
      if (!instance.recurring) return shifted
      if (scope !== 'one') {
        // An override's place in the series moves with the series, as the
        // save moves its RECURRENCE-ID: by as far as its start moves. Left
        // where it was, it would be known by the place another occurrence
        // moves onto. Each is drawn under a key of its own besides, apart
        // from the occurrences the move leaves, such as those before a cut,
        // which may hold the place it moves onto and can still be dragged.
        const carried =
          occurrence.exception && occurrence.occurrence !== undefined
            ? {
                ...shifted,
                occurrence:
                  occurrence.occurrence + shifted.start - occurrence.start,
              }
            : shifted
        return {
          ...carried,
          readonly: true,
          key: `${identity(carried)}:moved${mark}`,
        }
      }
      return {
        ...shifted,
        exception: true,
        occurrence: occurrence.exception
          ? occurrence.occurrence
          : occurrence.start,
      }
    }
    // An occurrence moved alone lands where it was dropped, whichever
    // occurrence a listing draws it from: the one the server holds, or one
    // an earlier move still being written drew.
    const dropped = alone(instance, scope) ? moved(instance) : undefined
    const holding = hold(queryClient, {
      covers,
      place: dropped ? () => dropped : moved,
      sources: [...covered.values()],
      copy,
    })
    return {
      ...holding,
      land: (next) => {
        landing = next
        holding.redraw()
      },
    }
  }

  // One move at a time: a drag made while another is saving waits for it, so
  // it reads the event as that one left it rather than a copy gone stale.
  // The move's preview is let go when its write settles: at once when
  // nothing was written, so the listings show what the server holds even if
  // fetching them again fails too, and the listings are fetched again in
  // case the event changed; after a write, once the listings shown have been
  // fetched again, so the move does not snap back while they load. From the
  // answer on, a listing fetched after it is drawn without the preview,
  // since it holds the move already.
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const apply = (
    instance: Instance,
    scope: Scope,
    change: Change,
    options: MoveOptions = {},
    held?: Moving
  ) => {
    const written = queue.current.then(() =>
      perform(instance, scope, change, options, held)
    )
    queue.current = written
    return written.then(async (saved) => {
      if (!saved) {
        held?.release()
        void queryClient.invalidateQueries({ queryKey: ['instances'] })
        return
      }
      if (saved.answered !== undefined) held?.answer(saved.answered)
      try {
        // The write's own refresh, joined rather than asked for again.
        await queryClient.refetchQueries(
          { queryKey: ['instances'], type: 'active' },
          { cancelRefetch: false }
        )
      } finally {
        held?.release()
      }
    })
  }

  // `seconds` moved by the wall-clock change from `from` to `to`, read in
  // `zone`: by whole days, then by the change in the time of day, so a move
  // across a change of clocks keeps the time it was dropped at, and its own
  // seconds. Each of `seconds` and `from` is read as the reading the listing
  // gives it, `own` and `opened`, where its zone skips the one its instant
  // reads (Instance.reading), so a series written at 02:30 on a day the
  // clocks skip, drawn at 03:30, moves from 02:30; and `to` as the reading
  // it was dropped at, `row`, on a grid of `zone`'s clock, where that
  // reading names it, so one dropped on the 02:30 row that day moves to
  // 02:30.
  const clock = (
    seconds: number,
    from: number,
    to: number,
    zone: string,
    own?: string,
    opened?: string,
    row?: Dropped
  ) => {
    const read = (value: number, given?: string) => {
      const stated = readingOf(given)
      if (stated) return stated
      const at = new Date(value * 1000)
      return { day: zonedDay(at, zone), minutes: zonedMinutes(at, zone) }
    }
    const moving = read(seconds, own)
    const dragged = read(from, opened)
    const dropped =
      row &&
      currentZone(row.zone) === currentZone(zone) &&
      format.timestampAt(row.day, row.minutes, zone) === to
        ? row
        : read(to)
    const days = daysBetween(dragged.day, dropped.day)
    const minutes = moving.minutes + dropped.minutes - dragged.minutes
    // Whole days carried out of the minutes, which are then within the day.
    const carry = Math.floor(minutes / 1440)
    // The seconds it starts at it keeps, as the write does.
    const second = readingOf(own)?.seconds ?? ((seconds % 60) + 60) % 60
    return (
      format.timestampAt(
        addDays(moving.day, days + carry),
        minutes - carry * 1440,
        zone
      ) + second
    )
  }

  // Whether a move takes one occurrence alone: an event that does not
  // repeat, or "This event". That one lands where it was dropped, wherever
  // the stored event now has it, rather than moving by as far as the drag
  // did: a drag queued behind a move whose write then failed was made from
  // where that move drew it, not from where the server holds it.
  const alone = (instance: Instance, scope: Scope) =>
    !instance.recurring || scope === 'one'

  // The day `draft` begins on as the grid draws it: its own date when it is
  // all-day, else its start read as the occurrences are.
  const opening = (draft: EventDraft) =>
    draft.allday
      ? draft.start
      : drawn(new Date(draftInstants(draft).start * 1000), draft.zone.start)

  // The zone the series of the occurrence dragged repeats on, as a preview
  // reads its days until the stored event is read (repeats): an occurrence
  // of its series' own, the one dragged or one the listings hold, never an
  // override, which may be written in another zone or none; else, as for a
  // series all day or floating, the user's.
  const repeating = (instance: Instance) => {
    const plain = (occurrence: Instance) =>
      occurrence.event === instance.event && !occurrence.exception
    const own = plain(instance)
      ? instance
      : queryClient
          .getQueriesData<InstancesResponse>({ queryKey: ['instances'] })
          .flatMap(([, data]) => data?.instances ?? [])
          .find(plain)
    return (own && !own.allday && own.zone?.start) || format.timezone
  }

  // The zone the series `draft` repeats on, as the stored event says it.
  const repeats = (draft: EventDraft) =>
    draft.allday ? format.timezone : draft.zone.start

  // An occurrence moved by the wall-clock change from `from` to `to`, read in
  // `zone`, with the length it then has, but for an override, which keeps
  // its own, as the write leaves it; `row` is the reading `to` was dropped
  // at (clock).
  const shifted = (
    occurrence: Instance,
    from: number,
    to: number,
    length: number,
    zone: string,
    opened?: string,
    row?: Dropped
  ): Instance => {
    const start = clock(
      occurrence.start,
      from,
      to,
      zone,
      occurrence.reading,
      opened,
      row
    )
    const lasts = occurrence.exception
      ? occurrence.finish - occurrence.start
      : length
    return {
      ...occurrence,
      start,
      finish: start + lasts,
      allday: false,
      date: undefined,
    }
  }

  // An all-day occurrence `days` days on, on the user's midnights.
  const advanced = (occurrence: Instance, days: number): Instance => {
    const date = addDays(
      occurrence.date ??
        zonedDay(new Date(occurrence.start * 1000), format.timezone),
      days
    )
    const start = format.timestampAt(date, 0)
    return {
      ...occurrence,
      date,
      start,
      finish: start + occurrence.finish - occurrence.start,
    }
  }

  // An override moved `delta` seconds, as far as its occurrence, in its own
  // form: one all day by the whole days its occurrence's day moves on the
  // clock its series repeats on, `zone`, so it stays as many days from it,
  // as the write moves it (carriedOverrides).
  const beside = (
    occurrence: Instance,
    delta: number,
    zone: string
  ): Instance => {
    if (!occurrence.allday) {
      return {
        ...occurrence,
        start: occurrence.start + delta,
        finish: occurrence.finish + delta,
        reading: undefined,
      }
    }
    const slot = occurrence.occurrence ?? occurrence.start
    const day = (seconds: number) => zonedDay(new Date(seconds * 1000), zone)
    return advanced(occurrence, daysBetween(day(slot), day(slot + delta)))
  }

  // Whether `start` reads as `at` on `zone`'s clock, which skips `at` where
  // it does not.
  const reads = (
    start: number,
    at: { day: string; minutes: number },
    zone: string
  ) => {
    const date = new Date(start * 1000)
    return (
      zonedDay(date, zone) === at.day && zonedMinutes(date, zone) === at.minutes
    )
  }

  // The reading the listing gives an occurrence (Instance.reading) where a
  // move of it goes from that reading, where it is written: as its series
  // writes it, with `series`, or alone, as a component of its own does, a
  // one-off's or an override's. An occurrence its series writes, moved
  // alone, goes from where it is drawn (drawnDraft).
  const stated = (occurrence: Instance, series: boolean) =>
    occurrence.allday ||
    !(series || occurrence.exception || !occurrence.recurring)
      ? undefined
      : readingOf(occurrence.reading)

  // An occurrence moved `days` days: an all-day one by whole days, a timed one
  // by its wall-clock days in the zone its start was written in, but for one
  // written in UTC, which moves by the user's clock (regional) and keeps the
  // time of day it is drawn at, seconds and all; its end follows by the time
  // it lasts, as the write moves it (shiftedStart). With `series`, as a
  // series moved whole or from one occurrence on moves it: by the clock it
  // repeats on, `clock`, UTC too, an override written in another zone as
  // well. One the listing gives the reading its zone skips
  // (Instance.reading) moves from that reading where it is written there
  // (stated), and one that lands on such a reading carries it, as it will be
  // listed.
  const moved = (
    occurrence: Instance,
    days: number,
    series = false,
    clock?: string
  ): Instance => {
    if (occurrence.allday) {
      return {
        ...occurrence,
        start: occurrence.start + days * 86400,
        finish: occurrence.finish + days * 86400,
        date: occurrence.date ? addDays(occurrence.date, days) : undefined,
      }
    }
    const written = occurrence.zone?.start
    const own =
      (series ? (clock ?? written) : regional(written)) || format.timezone
    const at = new Date(occurrence.start * 1000)
    // The reading the listing gives it where its own zone skips one, where
    // that is the clock it moves on.
    const given =
      !written || currentZone(written) === currentZone(own)
        ? stated(occurrence, series)
        : undefined
    const from = given ?? {
      day: zonedDay(at, own),
      minutes: zonedMinutes(at, own),
      seconds: ((occurrence.start % 60) + 60) % 60,
    }
    const to = { ...from, day: addDays(from.day, days) }
    const start = format.timestampAt(to.day, to.minutes, own) + to.seconds
    const skips = !reads(start, to, own) && (!written || own === written)
    return {
      ...occurrence,
      start,
      finish: start + occurrence.finish - occurrence.start,
      reading: skips ? readingValue(to) : undefined,
    }
  }

  // Writes the move, answering null when nothing was written and otherwise
  // when the write that ends it was answered (see stamp).
  const perform = async (
    instance: Instance,
    scope: Scope,
    change: Change,
    options: MoveOptions,
    held?: Moving
  ): Promise<{ answered?: number } | null> => {
    try {
      const { event } = await eventsApi.get(instance.event)
      const master = masterComponent(event.components)
      if (!master) return null
      const zone = format.timezone
      // The occurrence dragged, as its series names it: an override's is the
      // one it replaces, wherever it was moved to.
      const start = instance.occurrence ?? instance.start
      const override = overrideComponent(event.components, start, zone)
      const target = options.calendar ?? event.calendar
      // The occurrence dragged as the editor opens it, at its reading in the
      // series, which a move of the series is measured from.
      // The reading the listing gives the occurrence dragged where its zone
      // skips the one its start reads, or an all-day one's date; an
      // override's are its own start's.
      const given = instance.exception
        ? undefined
        : (instance.reading ?? instance.date)
      // An occurrence an override for this and future occurrences governs
      // is dragged as that override places it, and "This event" and "This
      // and following" start from it there (governedDraft), as the editor
      // opens it.
      const ruling = governor(instance)
      const governing =
        ruling === undefined
          ? undefined
          : { override: ruling, start: instance.start }
      const governed = event.recurring
        ? governedDraft(event.components, start, target, zone, governing)
        : undefined
      // The component a write of this occurrence alone keeps what the draft
      // does not hold from.
      const own =
        override ??
        (governed && governing
          ? overrideComponent(event.components, governing.override, zone)
          : undefined) ??
        master
      const opened =
        openedDraft(
          event.components,
          start,
          target,
          zone,
          event.recurring,
          given,
          governing
        ) ?? componentDraft(master, target, zone)
      // The occurrence dragged on its series' clock, as the series names it.
      const slot = situated(event.components, start, zone, given) ?? {
        day: opened.start,
        minutes: opened.startTime,
      }
      // The calendar written to shows again, so the event does not vanish
      // from view as if it had not moved.
      const saved = (message: string, undo: () => Promise<unknown>) => {
        reveal?.(target)
        done(message, undo)
      }
      const restore = (etag: string) =>
        updateMutation.mutateAsync({
          event: event.id,
          etag,
          calendar: event.calendar,
          components: event.components,
        })
      const remove = (created: { id: string; etag: string }) =>
        deleteMutation.mutateAsync({ event: created.id, etag: created.etag })

      // This occurrence and the ones after it: the series is cut there. The
      // first occurrence has nothing before it, so that is the whole series.
      // It moves from the series' reading of it, as the editor opens it, so
      // a day-drag of one the clocks skip keeps the series' time of day.
      if (scope === 'following' && event.recurring) {
        const draft = change(
          governed ?? occurrenceDraft(master, start, target, zone, given),
          opened,
          slot
        )
        const split = splitSeries(
          event.components,
          draft,
          start,
          zone,
          given,
          governed && governing
        )
        if (split) {
          // The series drawn where the write puts it, which may not be as
          // far as the occurrence dragged (landing).
          held?.land(
            landing(event.components, draft, 'following', start, zone, given)
          )
          const result = await splitMutation.mutateAsync({
            event: event.id,
            etag: event.etag,
            start,
            components: split.before,
            following: split.after,
            calendar: target,
            copy: options.copy,
          })
          const { event: kept, following } = result
          if (options.copy) {
            saved(t`Event copied`, () => remove(following))
          } else {
            saved(t`Event moved`, async () => {
              await remove(following)
              await restore(kept.etag)
            })
          }
          return { answered: stamped(result) }
        }
        scope = 'all'
      }

      // The draft a change starts from: the whole series reads from its
      // master, one occurrence from its own override or, failing one, from
      // the master moved onto it as it is drawn (drawnDraft), so a change by
      // a day or an hour lands where the occurrence is drawn rather than
      // where the series began: alone, so one drawn at the second time its
      // reading comes round is there, where its series would be at the first.
      // One an override for this and future occurrences governs starts from
      // that override where it is drawn, and is written as its own.
      const base =
        scope === 'all' || !event.recurring
          ? componentDraft(master, target, zone)
          : override
            ? componentDraft(override, target, zone)
            : governed
              ? lone(governed)
              : lone(drawnDraft(master, start, target, zone, given))
      const draft = change(base, opened, slot)
      if (scope === 'all' && event.recurring) {
        held?.land(landing(event.components, draft, 'all', start, zone))
      }

      if (options.copy) {
        // A copy of this occurrence alone, or of the whole series.
        const components =
          scope === 'all' && event.recurring
            ? editedComponents(event.components, draft, 'all', start, zone)
            : [single(draft, own)]
        const result = await createMutation.mutateAsync({
          calendar: target,
          components,
        })
        saved(t`Event copied`, () => remove(result.event))
        return { answered: stamped(result) }
      }

      // One occurrence of a series moved to another calendar leaves the
      // series behind as an exception and becomes an event of its own there.
      if (leavesSeries(event.recurring, scope, event.calendar, options.calendar)) {
        const { created, written, answered } = await moveOccurrence(
          event,
          start,
          draft,
          target,
          zone,
          given,
          governed && governing
        )
        saved(t`Event moved`, async () => {
          await remove(created)
          await restore(written.etag)
        })
        return { answered }
      }

      const components = event.recurring
        ? editedComponents(
            event.components,
            draft,
            scope,
            start,
            zone,
            given,
            governed && governing
          )
        : [draftComponent(draft, own)]
      const result = await updateMutation.mutateAsync({
        event: event.id,
        etag: event.etag,
        calendar: target,
        components,
      })
      saved(t`Event moved`, () => restore(result.event.etag))
      return { answered: stamped(result) }
    } catch (error) {
      // A move the series' rule cannot carry writes nothing, and snaps back.
      if (error instanceof Unmovable) {
        toast.error(
          t`This series can't be moved that way. Change its repeat in the editor.`
        )
        return null
      }
      if ((error as { status?: number })?.status === 412) {
        toast.error(t`This event changed somewhere else.`)
        return null
      }
      toast.error(
        getErrorMessage(
          error,
          options.copy
            ? t`Failed to copy the event`
            : t`Failed to move the event`
        )
      )
      return null
    }
  }

  /**
   * A block dragged or resized in the day and week views, in unix seconds,
   * with `reading`, the clock reading a block moved within the grid was
   * dropped at (EventMove.reading); a resize, which keeps the start, has
   * none. The draft moves by as much as the occurrence did, so a whole
   * series shifts rather than jumping onto the occurrence, and takes the new
   * length.
   */
  const toTime =
    (
      instance: Instance,
      start: number,
      finish: number,
      options?: MoveOptions,
      reading?: EventMove['reading']
    ) =>
    (scope: Scope) => {
      const row: Dropped | undefined = reading && {
        ...reading,
        zone: reading.zone || format.timezone,
      }
      // A resize hands over the occurrence's own start, and keeps each
      // occurrence's start as it is, the series' as it is written: one at
      // a time the clocks skip, such as 02:30 on New York's 10 March 2024,
      // is placed at 03:30, which a move would read as an hour on. An
      // override keeps its own length, as the write leaves it.
      const resize = reading === undefined && start === instance.start
      // An override dragged or resized for its series leaves the series as
      // long as it is, or makes it as much longer or shorter as the resize
      // makes the override; the overrides keep their own lengths, as the
      // write leaves them.
      const aside = instance.exception && !alone(instance, scope)
      const change = finish - start - (instance.finish - instance.start)
      // Where the occurrence dragged moves from: an all-day override of its
      // series from its occurrence's time of day on its own day, read on the
      // clock of the grid it was dropped on, so the series goes to the time
      // it was dropped at, as many days on as the override's day, in the
      // preview as in the write.
      const grid = row?.zone ?? format.timezone
      const dragged =
        aside &&
        instance.allday &&
        instance.date &&
        instance.occurrence !== undefined
          ? format.timestampAt(
              instance.date,
              zonedMinutes(new Date(instance.occurrence * 1000), grid),
              grid
            )
          : instance.start
      // The occurrence dragged keeps its seconds, as the write keeps them.
      const second = resize ? 0 : ((instance.start % 60) + 60) % 60
      // A series moves its occurrences on the clock it repeats on, from the
      // readings the listing gives them where their zone skips the one their
      // instants read, as the write does, from the first frame, to the
      // reading it was dropped at. An override of the series keeps its own
      // form: one all day stays so, by the days its occurrence moves on the
      // series' clock, as the write moves it.
      let clocks = repeating(instance)
      const own = (occurrence: Instance, moved: Instance, from: number) =>
        !alone(instance, scope) && occurrence.exception && occurrence.allday
          ? beside(occurrence, moved.start - from, clocks)
          : moved
      const held = preview(
        instance,
        scope,
        (occurrence) =>
          occurrence.start === instance.start && !(aside && resize)
            ? own(
                occurrence,
                {
                  ...occurrence,
                  start: start + second,
                  finish: finish + second,
                  allday: false,
                  date: undefined,
                  reading: undefined,
                },
                dragged + second
              )
            : own(
                occurrence,
                resize
                  ? {
                      ...occurrence,
                      finish: occurrence.exception
                        ? occurrence.finish
                        : occurrence.finish + change,
                      allday: false,
                      date: undefined,
                    }
                  : shifted(
                      occurrence,
                      dragged,
                      start,
                      aside
                        ? occurrence.finish - occurrence.start
                        : finish - start,
                      clocks,
                      instance.reading,
                      row
                    ),
                occurrence.start
              ),
        options?.copy
      )
      return apply(
        instance,
        scope,
        (draft, opened, slot) => {
          // The preview from here on reads the clock the stored series says
          // it repeats on.
          if (!alone(instance, scope)) clocks = repeats(draft)
          // A series moves by the days and time of day the clock moved the
          // occurrence dragged, from its reading in the series, as the
          // editor opens it, to the one it was dropped at, in the zone the
          // series is written in: one written at a time the clocks skip,
          // such as 02:30 on New York's 10 March 2024, which is drawn at
          // 03:30 in summer time, moves from 02:30. A resize keeps the
          // series' start as it is written.
          if (!alone(instance, scope) && !draft.allday && !opened.allday) {
            const { start: opens, finish: closes } = draftInstants(draft)
            return resize
              ? resizedDraft(
                  draft,
                  aside ? closes - opens + change : finish - start
                )
              : droppedDraft(
                  draft,
                  opened,
                  start,
                  aside ? closes - opens : finish - start,
                  row,
                  instance.exception ? slot : undefined
                )
          }
          // The draft starts at the occurrence dragged, which lands where it
          // was dropped, or at the first of a series moved whole, which
          // moves by the same days and time of day in the zone it is
          // written in, as the preview drew it: a drag across a change of
          // clocks then keeps the series at the time it was dropped at,
          // where the seconds between the two would put it an hour off.
          const { start: opens, finish: closes } = draftInstants(draft)
          const written = draft.zone.start
          let begins =
            alone(instance, scope) || opens === instance.start
              ? start + second
              : clock(opens, dragged, start, written, undefined, undefined, row)
          let moving = draft
          if (!alone(instance, scope)) {
            // A monthly or yearly series moves by the months and day of the
            // month its rule carries the occurrence dragged, or that an
            // override dragged replaces (carriedDraft), at the time of day
            // it was dropped at.
            const at = new Date(begins * 1000)
            const lands = zonedDay(at, written)
            const days = daysBetween(draft.start, lands)
            const carried = carriedDraft(
              draft,
              slot.day,
              addDays(slot.day, days),
              slot.minutes
            )
            if (carried.carried) {
              // The days its rule carries the start further than the drag.
              const further = daysBetween(
                addDays(draft.start, days),
                carried.start
              )
              begins =
                format.timestampAt(
                  addDays(lands, further),
                  zonedMinutes(at, written),
                  written
                ) +
                (((begins % 60) + 60) % 60)
              moving = { ...draft, carried: carried.carried }
            }
          }
          // Each end held at its instant where that is the second time its
          // reading comes round (spannedDraft). An override all day where
          // its series is not, or timed where it is all day, leaves the
          // series as long as it is, as any override does.
          return spannedDraft(
            { ...moving, allday: false },
            begins,
            begins +
              (aside ? closes - opens + (resize ? change : 0) : finish - start)
          )
        },
        options,
        held
      )
    }

  // The days an occurrence drawn on `first` moves when it is dropped on
  // `day`: from the day it is drawn on, or for one written at `from` on
  // `zone`'s clock, as a reading its zone skips or a series' occurrence on
  // the clock it repeats on, from the day it is written on, which is moved
  // (moved), so it lands on the day dropped on. That reading can be placed
  // on another day, as 23:30 is on the day after where the clocks go from
  // 23:00 to midnight, and the occurrence lands on the day dropped on only
  // when moved from its reading's own day; measured from the day it is drawn
  // on where only that lands it there, as for one drawn in a zone whose day
  // differs from its own, or a day either side where the offset between its
  // zone and the view's changes on the way.
  const travel = (
    first: string,
    day: string,
    from: { day: string; minutes: number } | undefined,
    zone: string | undefined
  ) => {
    const drawing = daysBetween(first, day)
    if (!from) return drawing
    const writing = daysBetween(from.day, day)
    const lands = (days: number) =>
      drawn(
        new Date(
          format.timestampAt(
            addDays(from.day, days),
            from.minutes,
            zone || format.timezone
          ) * 1000
        ),
        zone
      ) === day
    // Counted in the zone the view draws in, either side where the offset
    // between the two zones changes on the way, and as the view counts
    // where none lands it on the day dropped on.
    return [writing, drawing, writing - 1, writing + 1].find(lands) ?? drawing
  }

  // The reading `draft`'s start is written at, where its zone skips it.
  const skipped = (draft: EventDraft) => {
    const from = { day: draft.start, minutes: draft.startTime }
    return draft.allday ||
      reads(draftInstants(draft).start, from, draft.zone.start)
      ? undefined
      : from
  }

  /** A chip dragged onto another day in the month and multiweek views. */
  const toDay =
    (instance: Instance, day: string, options?: MoveOptions) =>
    (scope: Scope) => {
      // An occurrence moves from the reading the listing gives it where its
      // zone skips the one its instant reads, as the write does, from the
      // first frame: a series' by the clock it repeats on, and one alone
      // where it is written by itself, else as it is drawn (moved).
      const single = alone(instance, scope)
      // A series' occurrences move on the clock it repeats on, the one
      // dragged from its reading there to the day it was dropped on as the
      // view draws it.
      let clocks = repeating(instance)
      const at = new Date(instance.start * 1000)
      const days = single
        ? travel(
            coveredDays(instance, drawn).start,
            day,
            stated(instance, false),
            instance.zone?.start
          )
        : travel(
            coveredDays(instance, drawn).start,
            day,
            instance.allday
              ? undefined
              : (stated(instance, true) ?? {
                  day: zonedDay(at, clocks),
                  minutes: zonedMinutes(at, clocks),
                }),
            clocks
          )
      const held =
        days !== 0
          ? preview(
              instance,
              scope,
              (occurrence) => moved(occurrence, days, !single, clocks),
              options?.copy
            )
          : undefined
      return apply(
        instance,
        scope,
        (draft, _, slot) => {
          if (!single) clocks = repeats(draft)
          const shift = single
            ? travel(opening(draft), day, skipped(draft), draft.zone.start)
            : days
          if (shift === 0) return draft
          // One occurrence alone written in UTC moves by the user's clock,
          // keeping the time of day it is drawn at across a change of
          // clocks, and stays written in UTC; a series keeps to UTC's.
          if (single && !draft.allday) {
            return clockedDraft(draft, shift, format.timezone)
          }
          // A series moves its start by days, a monthly or yearly one's by
          // the months and day of the month its rule carries it
          // (carriedDraft), from the occurrence dragged, or that an override
          // dragged replaces, its end following by the time it lasts, or for
          // one of whole days by as many days.
          if (single) {
            return shiftedStart(
              draft,
              addDays(draft.start, shift),
              draft.startTime
            )
          }
          return carriedDraft(
            draft,
            slot.day,
            addDays(slot.day, shift),
            slot.minutes
          )
        },
        options,
        held
      )
    }

  /**
   * A block dragged into the all-day band: it becomes all-day on that day,
   * covering as many days as it did.
   */
  const toAllday =
    (instance: Instance, day: string, options?: MoveOptions) =>
    (scope: Scope) => {
      const covered = coveredDays(instance, drawn)
      const span = Math.max(0, daysBetween(covered.start, covered.finish)) + 1
      const days = daysBetween(covered.start, day)
      // An override dragged for its series leaves the series as many days
      // long as it is, and each occurrence as many as it covers.
      const aside = instance.exception && !alone(instance, scope)
      // A series' occurrences land all day as many days on from their days
      // on the clock it repeats on as the one dragged does, which lands on
      // the day dropped on, or for an override as many days on as it is
      // drawn, as the write moves them.
      let clocks = repeating(instance)
      const origin = (occurrence: Instance) =>
        (occurrence.allday ? occurrence.date : undefined) ??
        readingOf(occurrence.reading)?.day ??
        zonedDay(new Date(occurrence.start * 1000), clocks)
      const shift = aside ? days : daysBetween(origin(instance), day)
      const held = preview(
        instance,
        scope,
        (occurrence) => {
          // An override of the series keeps its own form: one all day as
          // many days on as its occurrence, a timed one as far from its
          // occurrence as it was, which goes to the start of the day it
          // lands on, as the write moves it.
          if (
            !alone(instance, scope) &&
            occurrence.exception &&
            occurrence.occurrence !== undefined
          ) {
            if (occurrence.allday) return advanced(occurrence, shift)
            const opens = zonedDay(
              new Date(occurrence.occurrence * 1000),
              clocks
            )
            const slot = format.timestampAt(addDays(opens, shift), 0)
            return beside(occurrence, slot - occurrence.occurrence, clocks)
          }
          const own = coveredDays(occurrence, drawn)
          const first = alone(instance, scope)
            ? addDays(own.start, days)
            : addDays(origin(occurrence), shift)
          const start = format.timestampAt(first, 0)
          const length = aside
            ? Math.max(0, daysBetween(own.start, own.finish)) + 1
            : span
          return {
            ...occurrence,
            allday: true,
            date: first,
            start,
            finish: start + length * 86400,
            zone: undefined,
          }
        },
        options?.copy
      )
      return apply(
        instance,
        scope,
        (draft, _, slot) => {
          if (!alone(instance, scope)) clocks = repeats(draft)
          const covered = coveredDays(instance, drawn)
          // The days the draft covers, all day or timed, as the grid draws
          // them, where an override is dragged for its series; else those
          // the occurrence dragged covers.
          const { start: opening, finish: closing } = draftInstants(draft)
          const spans = aside
            ? coveredDays(
                {
                  allday: draft.allday,
                  date: draft.allday ? draft.start : undefined,
                  start: opening,
                  finish: closing,
                  zone: draft.zone,
                },
                drawn
              )
            : covered
          const length = Math.max(0, daysBetween(spans.start, spans.finish))
          if (alone(instance, scope)) {
            return {
              ...draft,
              allday: true,
              start: day,
              finish: addDays(day, length),
            }
          }
          // The occurrence dragged, or that an override dragged replaces,
          // moves from its day on the clock its series repeats on to the
          // day it lands on all day: the day dropped on, or for an override
          // as many days on as it is drawn. The series' start goes where
          // that one move carries it, a monthly or yearly series' by the
          // months and day of the month its rule carries it (carriedDraft).
          const lands = aside
            ? addDays(slot.day, daysBetween(covered.start, day))
            : day
          const carried = carriedDraft(draft, slot.day, lands, slot.minutes)
          return {
            ...draft,
            ...(carried.carried ? { carried: carried.carried } : {}),
            allday: true,
            start: carried.start,
            finish: addDays(carried.start, length),
          }
        },
        options,
        held
      )
    }

  /** A block dropped on a calendar's row: it moves there as it is. */
  const toCalendar =
    (instance: Instance, calendar: string, options?: MoveOptions) =>
    (scope: Scope) =>
      apply(instance, scope, (draft) => draft, { ...options, calendar })

  return { toTime, toDay, toAllday, toCalendar }
}
