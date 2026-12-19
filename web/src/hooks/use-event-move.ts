// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useLingui } from '@lingui/react/macro'
import {
  coveredDays,
  daysBetween,
  getErrorMessage,
  toast,
  useFormat,
  zonedDay,
  zonedMinutes,
  type EventMove,
} from '@mochi/web'
import { eventsApi, type Drop } from '@/api/events'
import { unmovable } from '@/api/request'
import type { Event, Instance } from '@/api/types/events'
import { regional, type Scope } from '@/lib/ical'
import {
  useDeleteEventMutation,
  useMoveEventMutation,
  useUpdateEventMutation,
} from '@/hooks/use-events'
import {
  hold,
  identity,
  previews,
  stamped,
  type Held,
} from '@/hooks/use-previews'

/** What a drag asks for beyond a new time: a copy, or another calendar. */
interface MoveOptions {
  copy?: boolean
  calendar?: string
}

// Each copy, and each occurrence dragged of a series moved whole or from one
// on, previewed is drawn under a key of its own.
let marks = 0

/**
 * Dragging an occurrence to a new time, day or calendar, or copying it
 * there. The server writes the drag (-/events/move), from the stored event
 * as it reads it, so a series keeps its rule and an override keeps being an
 * override. Every write says what it did, with a way back.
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
  const moveMutation = useMoveEventMutation()
  const updateMutation = useUpdateEventMutation()
  const deleteMutation = useDeleteEventMutation()
  const queryClient = useQueryClient()

  // The zone an occurrence is drawn in: its own when events show in their
  // own zones, else the user's, as the grids place it. One written in UTC is
  // drawn in the user's (regional).
  const zoneOf = (own?: string) => (zones && regional(own)) || format.timezone

  // The day an occurrence is drawn on.
  const drawn = (date: Date, own?: string) => zonedDay(date, zoneOf(own))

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
   * The occurrence dragged drawn where it was dropped, `place`, over every
   * listing, from the moment it is dropped until its write settles: the grid
   * lets go of the dragged block at the drop, so until the listings are
   * fetched again its old place would show. The rest of a series the drag
   * moves is drawn where it is until then. The occurrence carries what the
   * server will make of it, so a second drag made before then moves what the
   * first one wrote: one occurrence of a series becomes the override of its
   * place in the series. One of a series moved whole or from one on, which
   * the server may give a new event, and a copy, which has no event yet,
   * cannot be dragged until the write settles: they are drawn under keys of
   * their own, a copy beside the original.
   */
  const preview = (
    instance: Instance,
    scope: Scope,
    place: Instance,
    copy?: boolean
  ): Held => {
    const mark = ++marks
    const placed: Instance = copy
      ? { ...place, readonly: true, key: `${identity(place)}:copy${mark}` }
      : instance.recurring && scope !== 'one'
        ? { ...place, readonly: true, key: `${identity(place)}:moved${mark}` }
        : instance.recurring
          ? {
              ...place,
              exception: true,
              occurrence: instance.occurrence ?? instance.start,
            }
          : place
    // A drag made from where an earlier one still being written drew the
    // occurrence also takes what that one took.
    const earlier = previews(queryClient)
      .filter(
        (item) => !item.copy && identity(item.placed) === identity(instance)
      )
      .flatMap((item) => item.sources)
    return hold(queryClient, {
      sources: [instance, ...earlier],
      placed,
      copy,
    })
  }

  // One drag at a time: a drag made while another is saving waits for it, so
  // it reads the event as that one left it rather than a copy gone stale.
  // The drag's preview is let go when its write settles: at once when
  // nothing was written, so the listings show what the server holds even if
  // fetching them again fails too, and the listings are fetched again in
  // case the event changed; after a write, once the listings shown have been
  // fetched again, so the occurrence does not snap back while they load. From
  // the answer on, a listing fetched after it is drawn without the preview,
  // since it holds the drop already.
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const apply = (
    instance: Instance,
    scope: Scope,
    drop: Drop,
    options: MoveOptions = {},
    held?: Held
  ) => {
    const written = queue.current.then(() =>
      perform(instance, scope, drop, options)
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

  // Writes the drag, answering null when nothing was written and otherwise
  // when the write was answered (see stamp). The stored event is read first,
  // for the version the write is made against and the components Undo writes
  // back.
  const perform = async (
    instance: Instance,
    scope: Scope,
    drop: Drop,
    options: MoveOptions
  ): Promise<{ answered?: number } | null> => {
    try {
      const { event } = await eventsApi.get(instance.event)
      const result = await moveMutation.mutateAsync({
        event: event.id,
        etag: event.etag,
        scope,
        drop,
        instance,
        ...(options.calendar ? { calendar: options.calendar } : {}),
        ...(options.copy ? { copy: true } : {}),
        zones,
        timezone: format.timezone,
      })
      // The calendar written to shows again, so the event does not vanish
      // from view as if it had not moved.
      reveal?.(options.calendar ?? event.calendar)
      const restore = (etag: string) =>
        updateMutation.mutateAsync({
          event: event.id,
          etag,
          calendar: event.calendar,
          components: event.components,
        })
      const remove = (made: Pick<Event, 'id' | 'etag'>) =>
        deleteMutation.mutateAsync({ event: made.id, etag: made.etag })
      // The series from the occurrence on, or the occurrence alone in
      // another calendar, or a copy: an event of its own the drag made.
      const made = result.following ?? result.created
      if (options.copy) {
        done(t`Event copied`, () => (made ? remove(made) : Promise.resolve()))
      } else if (made) {
        done(t`Event moved`, async () => {
          await remove(made)
          await restore(result.event.etag)
        })
      } else {
        done(t`Event moved`, () => restore(result.event.etag))
      }
      return { answered: stamped(result) }
    } catch (error) {
      // A move the series' rule cannot carry writes nothing, and snaps back.
      if (unmovable(error)) {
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
   * none.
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
      // The occurrence dragged keeps its seconds, as the write keeps them; a
      // resize hands over its own start.
      const resize = reading === undefined && start === instance.start
      const second = resize ? 0 : ((instance.start % 60) + 60) % 60
      const held = preview(
        instance,
        scope,
        {
          ...instance,
          start: start + second,
          finish: finish + second,
          allday: false,
          date: undefined,
          reading: undefined,
        },
        options?.copy
      )
      return apply(
        instance,
        scope,
        { kind: 'time', start, finish, ...(reading ? { reading } : {}) },
        options,
        held
      )
    }

  /** A chip dragged onto another day in the month and multiweek views. */
  const toDay =
    (instance: Instance, day: string, options?: MoveOptions) =>
    (scope: Scope) => {
      const days = daysBetween(coveredDays(instance, drawn).start, day)
      // Drawn on the day dropped on at the time of day it is drawn at, or
      // all day as many days on.
      const zone = zoneOf(instance.zone?.start)
      const begins = instance.allday
        ? format.timestampAt(day, 0)
        : format.timestampAt(
            day,
            zonedMinutes(new Date(instance.start * 1000), zone),
            zone
          ) +
          (((instance.start % 60) + 60) % 60)
      const held =
        days !== 0
          ? preview(
              instance,
              scope,
              {
                ...instance,
                start: begins,
                finish: begins + instance.finish - instance.start,
                ...(instance.allday ? { date: day } : {}),
                reading: undefined,
              },
              options?.copy
            )
          : undefined
      return apply(instance, scope, { kind: 'day', day }, options, held)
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
      const begins = format.timestampAt(day, 0)
      const held = preview(
        instance,
        scope,
        {
          ...instance,
          allday: true,
          date: day,
          start: begins,
          finish: begins + span * 86400,
          zone: undefined,
          reading: undefined,
        },
        options?.copy
      )
      return apply(instance, scope, { kind: 'allday', day }, options, held)
    }

  /** A block dropped on a calendar's row: it moves there as it is. */
  const toCalendar =
    (instance: Instance, calendar: string, options?: MoveOptions) =>
    (scope: Scope) =>
      apply(instance, scope, { kind: 'calendar' }, { ...options, calendar })

  return { toTime, toDay, toAllday, toCalendar }
}
