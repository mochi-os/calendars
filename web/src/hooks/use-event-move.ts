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
  daysBetween,
  getErrorMessage,
  toast,
  useFormat,
  zonedDay,
  zonedMinutes,
} from '@mochi/web'
import { eventsApi } from '@/api/events'
import type {
  Component,
  Event,
  Instance,
  InstancesResponse,
} from '@/api/types/events'
import {
  clockedDraft,
  componentDraft,
  deletedOccurrence,
  draftComponent,
  draftInstants,
  drawnDraft,
  droppedDraft,
  editedComponents,
  emptyRepeat,
  landed,
  masterComponent,
  occurrenceDraft,
  occurrenceStart,
  openedDraft,
  overrideComponent,
  readingOf,
  regional,
  skewed,
  splitSeries,
  type EventDraft,
  type Scope,
} from '@/lib/ical'
import {
  useCreateEventMutation,
  useDeleteEventMutation,
  useSplitEventMutation,
  useUpdateEventMutation,
} from '@/hooks/use-events'
import {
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

/** Where a move puts an occurrence it covers, or null to leave it drawn so. */
type Landing = (
  occurrence: Instance
) => { start: number; finish: number } | null

/**
 * What a move makes of the draft it starts from, given the occurrence
 * dragged as the editor opens it.
 */
type Change = (draft: EventDraft, opened: EventDraft) => EventDraft

/**
 * A move's preview held, which can be given where the move puts the
 * occurrences it covers once the stored event is read (land).
 */
type Moving = Held & { land: (landing: Landing) => void }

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
  const component = draftComponent(
    { ...draft, repeat: emptyRepeat() },
    previous
  )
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
 * series' write was answered (see stamp).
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
    zone: string
  ) => {
    const master = masterComponent(event.components)
    const components = deletedOccurrence(event.components, start, zone)
    if (!master || !components) throw new Error()
    const own = overrideComponent(event.components, start, zone) ?? master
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
    // Where the move puts the occurrences the series writes at readings
    // their instants do not read, once the stored event is read (see land).
    let landing: Landing | null = null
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
        item.sources.some(
          (source) => identity(item.place(source)) === identity(instance)
        )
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
    const moved = (occurrence: Instance): Instance => {
      const placed = place(occurrence)
      const exact = landing?.(occurrence)
      const shifted = exact ? { ...placed, ...exact } : placed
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
  // across a change of clocks keeps the time it was dropped at.
  // Each of `seconds` and `from` is read as the reading the listing gives it,
  // `own` and `opened`, where its zone skips the one its instant reads
  // (Instance.reading), so a series written at 02:30 on a day the clocks
  // skip, drawn at 01:30, moves from 02:30.
  const clock = (
    seconds: number,
    from: number,
    to: number,
    zone: string,
    own?: string,
    opened?: string
  ) => {
    const read = (value: number, given?: string) => {
      const stated = readingOf(given)
      if (stated) return stated
      const at = new Date(value * 1000)
      return { day: zonedDay(at, zone), minutes: zonedMinutes(at, zone) }
    }
    const moving = read(seconds, own)
    const dragged = read(from, opened)
    const dropped = read(to)
    const days = daysBetween(dragged.day, dropped.day)
    const minutes = moving.minutes + dropped.minutes - dragged.minutes
    // Whole days carried out of the minutes, which are then within the day.
    const carry = Math.floor(minutes / 1440)
    return format.timestampAt(
      addDays(moving.day, days + carry),
      minutes - carry * 1440,
      zone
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

  // An occurrence moved by the wall-clock change from `from` to `to`, read in
  // `zone`, with the length it then has.
  const shifted = (
    occurrence: Instance,
    from: number,
    to: number,
    length: number,
    zone: string,
    opened?: string
  ): Instance => {
    const start = clock(
      occurrence.start,
      from,
      to,
      zone,
      occurrence.reading,
      opened
    )
    return {
      ...occurrence,
      start,
      finish: start + length,
      allday: false,
      date: undefined,
    }
  }

  // An occurrence moved `days` days: an all-day one by whole days, a timed one
  // by its wall-clock days in the zone each end was written in, but for one
  // written in UTC, which moves by the user's clock (regional) and keeps the
  // time of day it is drawn at. With `series`, as a series moved whole or
  // from one occurrence on moves it: by the clock it repeats on, UTC too,
  // and one the listing gives the reading its zone skips (Instance.reading)
  // from that reading, as the series writes it, its length kept.
  const moved = (
    occurrence: Instance,
    days: number,
    series = false
  ): Instance => {
    if (occurrence.allday) {
      return {
        ...occurrence,
        start: occurrence.start + days * 86400,
        finish: occurrence.finish + days * 86400,
        date: occurrence.date ? addDays(occurrence.date, days) : undefined,
      }
    }
    const stated = series ? readingOf(occurrence.reading) : undefined
    if (stated) {
      const start =
        format.timestampAt(
          addDays(stated.day, days),
          stated.minutes,
          occurrence.zone?.start || format.timezone
        ) + stated.seconds
      return {
        ...occurrence,
        start,
        finish: start + occurrence.finish - occurrence.start,
      }
    }
    const end = (seconds: number, zone?: string) => {
      const at = new Date(seconds * 1000)
      const own = (series ? zone : regional(zone)) || format.timezone
      return format.timestampAt(
        addDays(zonedDay(at, own), days),
        zonedMinutes(at, own),
        own
      )
    }
    return {
      ...occurrence,
      start: end(occurrence.start, occurrence.zone?.start),
      finish: end(occurrence.finish, occurrence.zone?.finish),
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
      const start = occurrenceStart(event.components, instance, zone)
      const override = overrideComponent(event.components, start, zone)
      const own = override ?? master
      const target = options.calendar ?? event.calendar
      // The occurrence dragged as the editor opens it, at its reading in the
      // series, which a move of the series is measured from.
      // The reading the listing gives the occurrence dragged where its zone
      // skips the one its start reads; an override's is its own start's.
      const given = instance.exception ? undefined : instance.reading
      const opened =
        openedDraft(
          event.components,
          start,
          target,
          zone,
          event.recurring,
          given
        ) ?? componentDraft(master, target, zone)
      // A series moved from one occurrence on, or whole, moves each
      // occurrence it writes at a reading its instant does not read, such
      // as 02:30 on a day the clocks skip from 02:00 to 03:00, from that
      // reading, as the editor opens it. The listing gives that reading
      // where it can, which the preview drew from the first frame; for one
      // a core gave without it, drawn from its instant until now, it is
      // drawn from the same reading the write uses. Dragged from such a
      // reading, the series moves every occurrence by as far as the clock
      // moved that one, each drawn so.
      if (event.recurring && !alone(instance, scope)) {
        const every = skewed(opened)
        held?.land((occurrence) =>
          occurrence.event === instance.event &&
          !occurrence.exception &&
          !occurrence.allday
            ? landed(
                master,
                occurrence.start,
                target,
                zone,
                change,
                opened,
                every,
                occurrence.reading
              )
            : null
        )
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
          occurrenceDraft(master, start, target, zone, given),
          opened
        )
        const split = splitSeries(event.components, draft, start, zone, given)
        if (split) {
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
      // where the series began.
      const base =
        scope === 'all' || !event.recurring
          ? componentDraft(master, target, zone)
          : override
            ? componentDraft(override, target, zone)
            : drawnDraft(master, start, target, zone)
      const draft = change(base, opened)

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
          zone
        )
        saved(t`Event moved`, async () => {
          await remove(created)
          await restore(written.etag)
        })
        return { answered }
      }

      const components = event.recurring
        ? editedComponents(event.components, draft, scope, start, zone)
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
   * A block dragged or resized in the day and week views, in unix seconds.
   * The draft moves by as much as the occurrence did, so a whole series
   * shifts rather than jumping onto the occurrence, and takes the new length.
   */
  const toTime =
    (
      instance: Instance,
      start: number,
      finish: number,
      options?: MoveOptions
    ) =>
    (scope: Scope) => {
      const zone = instance.zone?.start || format.timezone
      // A series moves its occurrences from the readings the listing gives
      // them where their zone skips the one their instants read, as the
      // write does, from the first frame.
      const held = preview(
        instance,
        scope,
        (occurrence) =>
          occurrence.start === instance.start
            ? { ...occurrence, start, finish, allday: false, date: undefined }
            : shifted(
                occurrence,
                instance.start,
                start,
                finish - start,
                zone,
                instance.reading
              ),
        options?.copy
      )
      return apply(
        instance,
        scope,
        (draft, opened) => {
          // A series moves by the days and time of day the clock moved the
          // occurrence dragged, from its reading in the series, as the
          // editor opens it, to the one it was dropped at, in the zone the
          // series is written in: one written at a time the clocks skip,
          // such as 02:30 on New York's 10 March 2024, which is drawn at
          // 01:30 in winter time, moves from 02:30.
          if (!alone(instance, scope) && !draft.allday && !opened.allday) {
            return droppedDraft(draft, opened, start, finish - start)
          }
          // The draft starts at the occurrence dragged, which lands where it
          // was dropped, or at the first of a series moved whole, which
          // moves by the same days and time of day in the zone it is
          // written in, as the preview drew it: a drag across a change of
          // clocks then keeps the series at the time it was dropped at,
          // where the seconds between the two would put it an hour off.
          const opens = draftInstants(draft).start
          const begins =
            alone(instance, scope) || opens === instance.start
              ? start
              : clock(opens, instance.start, start, draft.zone.start)
          const at = new Date(begins * 1000)
          const to = new Date((begins + (finish - start)) * 1000)
          return {
            ...draft,
            allday: false,
            start: zonedDay(at, draft.zone.start),
            startTime: zonedMinutes(at, draft.zone.start),
            finish: zonedDay(to, draft.zone.finish),
            finishTime: zonedMinutes(to, draft.zone.finish),
          }
        },
        options,
        held
      )
    }

  /** A chip dragged onto another day in the month and multiweek views. */
  const toDay =
    (instance: Instance, day: string, options?: MoveOptions) =>
    (scope: Scope) => {
      const days = daysBetween(coveredDays(instance, drawn).start, day)
      // A series moves its occurrences from the readings the listing gives
      // them where their zone skips the one their instants read, as the
      // write does, from the first frame, and by the clock it repeats on;
      // one occurrence alone moves as it is drawn (moved).
      const single = alone(instance, scope)
      const held =
        days !== 0
          ? preview(
              instance,
              scope,
              (occurrence) => moved(occurrence, days, !single),
              options?.copy
            )
          : undefined
      return apply(
        instance,
        scope,
        (draft) => {
          const from = single
            ? opening(draft)
            : coveredDays(instance, drawn).start
          const shift = daysBetween(from, day)
          if (shift === 0) return draft
          // One occurrence alone written in UTC moves by the user's clock,
          // keeping the time of day it is drawn at across a change of
          // clocks, and stays written in UTC; a series keeps to UTC's.
          if (single && !draft.allday) {
            return clockedDraft(draft, shift, format.timezone)
          }
          return {
            ...draft,
            start: addDays(draft.start, shift),
            finish: addDays(draft.finish, shift),
          }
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
      const held = preview(
        instance,
        scope,
        (occurrence) => {
          const first = addDays(coveredDays(occurrence, drawn).start, days)
          const start = format.timestampAt(first, 0)
          return {
            ...occurrence,
            allday: true,
            date: first,
            start,
            finish: start + span * 86400,
            zone: undefined,
          }
        },
        options?.copy
      )
      return apply(
        instance,
        scope,
        (draft) => {
          const covered = coveredDays(instance, drawn)
          const length = Math.max(0, daysBetween(covered.start, covered.finish))
          // The draft's first day as the grid draws it, which the shift is
          // measured against: its own date can be a day either side when it
          // was written in another zone, and an all-day day has no clock to
          // carry it back. For the whole series it is the series' first.
          const opens = drawn(
            new Date(draftInstants(draft).start * 1000),
            draft.zone.start
          )
          const first = alone(instance, scope)
            ? day
            : addDays(opens, daysBetween(covered.start, day))
          return {
            ...draft,
            allday: true,
            start: first,
            finish: addDays(first, length),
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
