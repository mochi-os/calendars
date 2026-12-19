// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { useCallback, useMemo } from 'react'
import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query'
import { calendarsApi } from '@/api/calendars'
import {
  eventsApi,
  type CreateEvent,
  type DeleteScope,
  type MoveEvent,
  type OpenEvent,
  type OpenResponse,
  type SaveEvent,
  type UpdateEvent,
} from '@/api/events'
import type {
  BoundsResponse,
  Event,
  EventResponse,
  Instance,
  InstancesResponse,
} from '@/api/types/events'
import { refresh } from '@/lib/queries'
import {
  begin,
  identity,
  overlay,
  stamp,
  usePreviews,
} from '@/hooks/use-previews'

const eventKeys = {
  instances: (start: number, finish: number, hidden: string[], timezone = '') =>
    ['instances', start, finish, hidden, timezone] as const,
  event: (event: string) => ['event', event] as const,
  bounds: (hidden: string[]) => ['bounds', hidden] as const,
}

/**
 * What a listing shows of what it was fetched with: the moves still being
 * written drawn over it (see usePreviews). A new function only when the
 * listing or the previews change, so the listing is drawn again only then.
 */
function useOverlay(start: number, finish: number, hidden: string[]) {
  const previews = usePreviews()
  const joined = hidden.join('\n')
  return useMemo(() => {
    const listing = { start, finish, hidden: joined ? joined.split('\n') : [] }
    return (data: InstancesResponse) => overlay(data, listing, previews)
  }, [start, finish, joined, previews])
}

/**
 * A listing as `list` answers it, carrying the number its fetch began at
 * (see begin), counted as the fetch begins.
 */
async function numbered(
  list: () => Promise<InstancesResponse>
): Promise<InstancesResponse> {
  const number = begin()
  return { ...(await list()), fetch: number }
}

/**
 * One query per visible range; every view renders from its answer. It names
 * the calendars hidden in this browser rather than the ones shown, so it need
 * not wait for the calendar list: the caller enables it once the hidden set
 * has been read, and not when every calendar is hidden.
 */
export const useInstancesQuery = (
  start: number,
  finish: number,
  hidden: string[],
  timezone?: string,
  enabled = true
) => {
  // Sorted, so the same set of calendars is always the same cache entry.
  const key = [...hidden].sort()
  const select = useOverlay(start, finish, key)
  return useQuery<InstancesResponse>({
    queryKey: eventKeys.instances(start, finish, key, timezone),
    queryFn: () => numbered(() => eventsApi.list(start, finish, key, timezone)),
    enabled: enabled && finish > start,
    placeholderData: (previous) => previous,
    select,
  })
}

/**
 * The shortest range a page cut at the listing's limit is asked for again in
 * halves.
 */
const DAY = 86400

/**
 * The shortest range a page cut by one event's share of it is asked for
 * again in halves.
 */
const WEEK = 7 * DAY

/** How many of a cut page's parts are asked for at once. */
const PARTS = 4

/**
 * A gate letting at most `most` tasks run at once, the rest waiting their
 * turn in the order they came. A task that ends hands its place to the next
 * waiting, so a task started meanwhile cannot take it as well.
 */
function limited(most: number) {
  let running = 0
  const waiting: (() => void)[] = []
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (running < most) {
      running++
    } else {
      await new Promise<void>((resolve) => waiting.push(resolve))
    }
    try {
      return await task()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else running--
    }
  }
}

/**
 * The occurrences from `start` to `finish`, asked for until none is left out.
 * The server says an answer was cut, and whether it stopped at the most one
 * listing holds (full), when the events it left out can fall anywhere in the
 * range; else it cut an event at its share of the range, the same number of
 * occurrences whatever the range, so a shorter range holds more of the
 * series. A cut range longer than a week is asked for again as two halves,
 * each in turn halved while it is cut, and their answers joined; an
 * occurrence crossing the middle comes back from both halves and is kept
 * once. Below a week a range is halved, down to a day, only while its answer
 * is full: a series dense enough to fill a week's share would otherwise be
 * asked for again day by day. The parts are asked for a few at a time. Cut
 * when any part's own answer is.
 */
async function wholeRange(
  start: number,
  finish: number,
  hidden: string[],
  timezone?: string,
  gate = limited(PARTS)
): Promise<InstancesResponse> {
  const data = await gate(() => eventsApi.list(start, finish, hidden, timezone))
  const span = finish - start
  if (!data.truncated || span <= DAY || (span <= WEEK && !data.full)) {
    return data
  }
  const middle = start + Math.floor((finish - start) / 2)
  const halves = await Promise.all([
    wholeRange(start, middle, hidden, timezone, gate),
    wholeRange(middle, finish, hidden, timezone, gate),
  ])
  const seen = new Set<string>()
  const instances = halves
    .flatMap((half) => half.instances)
    .filter((instance) => {
      const key = identity(instance)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  return {
    ...data,
    instances,
    truncated: halves.some((half) => half.truncated),
    full: halves.some((half) => half.full === true),
  }
}

/**
 * The list view's pages, one range each, combined into a single sorted list.
 * The same keys as the range query, so a change to an event refreshes them
 * both. The list has no shorter range for the reader to pick, so a page the
 * server cut is asked for again in parts (see wholeRange).
 */
export const useInstancePages = (
  pages: { start: number; finish: number }[],
  hidden: string[],
  timezone?: string,
  enabled = true
) => {
  const joined = [...hidden].sort().join('\n')
  const key = useMemo(() => (joined ? joined.split('\n') : []), [joined])
  const previews = usePreviews()
  // The same function while the pages, the calendars and the previews stay
  // as they are, so the pages are drawn again only when one changes, not on
  // every render of the list.
  const combine = useCallback(
    (results: UseQueryResult<InstancesResponse>[]) => {
      // Each page with the moves still being written drawn over it, as the
      // range query draws them. An occurrence that crosses from one page
      // into the next comes back with both, and is listed once.
      const seen = new Set<string>()
      const instances = results
        .flatMap((result, index) =>
          result.data
            ? overlay(
                result.data,
                {
                  start: pages[index].start,
                  finish: pages[index].finish,
                  hidden: key,
                },
                previews
              ).instances
            : []
        )
        .filter((instance) => {
          const key = identity(instance)
          if (seen.has(key)) return false
          seen.add(key)
          return true
        })
        .sort((a: Instance, b: Instance) => a.start - b.start)
      return {
        instances,
        // A day the server still cut at its limit, or an event's share.
        truncated: results.some((result) => result.data?.truncated === true),
        pending: results.some(
          (result) => result.isPending && result.fetchStatus !== 'idle'
        ),
        failed: results.some((result) => result.isError),
        retry: () => {
          for (const result of results) {
            if (result.isError) void result.refetch()
          }
        },
      }
    },
    [pages, key, previews]
  )
  return useQueries({
    queries: pages.map((page) => ({
      queryKey: eventKeys.instances(page.start, page.finish, key, timezone),
      queryFn: () =>
        numbered(() => wholeRange(page.start, page.finish, key, timezone)),
      enabled: enabled && page.finish > page.start,
    })),
    combine,
  })
}

/** Where the events of the calendars not hidden begin and end. */
export const useBoundsQuery = (hidden: string[], enabled = true) => {
  const key = [...hidden].sort()
  return useQuery<BoundsResponse>({
    queryKey: eventKeys.bounds(key),
    queryFn: () => eventsApi.bounds(key),
    enabled,
  })
}

/** The stored event behind an occurrence, with its component tree. */
export const useEventQuery = (event: string | null) =>
  useQuery<EventResponse>({
    queryKey: eventKeys.event(event ?? ''),
    queryFn: () => eventsApi.get(event as string),
    enabled: Boolean(event) && !(event ?? '').startsWith('birthday-'),
  })

/**
 * The editor's form for an event or one occurrence of it, read by the server
 * from the stored event, with the event. Kept under the event's key, so a
 * write refreshes it as it does the event. Another occurrence of the same
 * event, which a save goes on at, is read with the event already held
 * standing in for it meanwhile.
 */
export const useEventOpenQuery = (request: OpenEvent | null) =>
  useQuery<OpenResponse>({
    placeholderData: (previous) =>
      previous && previous.event.id === request?.event ? previous : undefined,
    queryKey: [...eventKeys.event(request?.event ?? ''), 'open', request],
    queryFn: () => eventsApi.open(request as OpenEvent),
    enabled:
      request !== null &&
      Boolean(request.event) &&
      !request.event.startsWith('birthday-'),
  })

/**
 * A mutation over events, refreshing the instances, the events and the bounds
 * when it lands. A deletion names the event it removed, which is left out of
 * the refresh: the dialog that deleted it still holds its query while it
 * closes, and refreshing that would fetch the event again and be answered 404.
 */
function useEventMutation<TVariables, TResult>(
  action: (variables: TVariables) => Promise<TResult>,
  deleted?: (variables: TVariables, result: TResult) => string | undefined
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: action,
    onSuccess: (result, variables) => {
      const removed = deleted?.(variables, result)
      refresh(queryClient)
      queryClient.invalidateQueries({
        queryKey: ['event'],
        predicate: (query) => query.queryKey[1] !== removed,
      })
      queryClient.invalidateQueries({ queryKey: ['bounds'] })
    },
  })
}

// The events a write answers with, put in their queries as they arrive, so an
// editor following one shows it at once rather than the copy from before.
function useWritten() {
  const queryClient = useQueryClient()
  return (...events: Event[]) => {
    for (const event of events) {
      queryClient.setQueryData<EventResponse>(eventKeys.event(event.id), {
        event,
      })
    }
  }
}

// Each write's answer is stamped as it arrives (see stamp), before the
// refresh its mutation then starts: a drag's preview is drawn only over the
// listings whose fetch began before the answer.
export const useCreateEventMutation = () => {
  const written = useWritten()
  return useEventMutation((event: CreateEvent) =>
    eventsApi.create(event).then((result) => {
      written(result.event)
      return stamp(result)
    })
  )
}

export const useUpdateEventMutation = () => {
  const written = useWritten()
  return useEventMutation((event: UpdateEvent) =>
    eventsApi.update(event).then((result) => {
      written(result.event)
      return stamp(result)
    })
  )
}

/** The editor's save: its form written by the server (see SaveEvent). */
export const useSaveEventMutation = () => {
  const written = useWritten()
  return useEventMutation((event: SaveEvent) =>
    eventsApi.save(event).then((result) => {
      written(
        ...[result.event, result.following].filter(
          (each): each is Event => each !== undefined
        )
      )
      return result
    })
  )
}

/** A drag written by the server (see MoveEvent). */
export const useMoveEventMutation = () => {
  const written = useWritten()
  return useEventMutation((event: MoveEvent) =>
    eventsApi.move(event).then((result) => {
      written(
        ...[result.event, result.following, result.created].filter(
          (each): each is Event => each !== undefined
        )
      )
      return stamp(result)
    })
  )
}

/**
 * Deletes an event, or with `scope` one occurrence of a series or it and
 * every one after it, which the server answers with the series as written.
 * Only an event deleted whole is left out of the refresh.
 */
export const useDeleteEventMutation = () => {
  const written = useWritten()
  return useEventMutation(
    ({
      event,
      etag,
      scope,
    }: {
      event: string
      etag?: string
      scope?: DeleteScope
    }) =>
      eventsApi.delete(event, etag, scope).then((result) => {
        if (result.event) written(result.event)
        return result
      }),
    ({ event }, result) => (result.event ? undefined : event)
  )
}

/** What a whole import wrote, summed over its rounds. */
export interface ImportTotals {
  imported: number
  skipped: number
  failed: number
}

/**
 * Imports an iCalendar file into a calendar. Each request writes only part of
 * a long file, so the rounds repeat with the staged file and the offset the
 * last one reached until the server says it is finished; `progress` hears how
 * far each round got. The events are refreshed however it ends, a failure
 * part-way included, since the rounds before it wrote theirs.
 */
export const useImportEventsMutation = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      calendar,
      file,
      progress,
    }: {
      calendar: string
      file: File
      progress: (done: number, total: number) => void
    }): Promise<ImportTotals> => {
      const totals = { imported: 0, skipped: 0, failed: 0 }
      let round = await calendarsApi.import({ calendar, offset: 0, file })
      for (;;) {
        totals.imported += round.imported
        totals.skipped += round.skipped
        totals.failed += round.failed
        progress(round.offset, round.total)
        if (round.finished) return totals
        round = await calendarsApi.import({
          calendar,
          offset: round.offset,
          staged: round.import,
        })
      }
    },
    onSettled: () => {
      refresh(queryClient)
      queryClient.invalidateQueries({ queryKey: ['event'] })
      queryClient.invalidateQueries({ queryKey: ['bounds'] })
    },
  })
}
