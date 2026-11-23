// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { useMemo } from 'react'
import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query'
import { calendarsApi } from '@/api/calendars'
import {
  eventsApi,
  type CreateEvent,
  type SplitEvent,
  type UpdateEvent,
} from '@/api/events'
import type {
  BoundsResponse,
  Event,
  EventResponse,
  Instance,
  InstancesResponse,
} from '@/api/types/events'
import { identity, overlay, usePreviews } from '@/hooks/use-previews'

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
    queryFn: () => eventsApi.list(start, finish, key, timezone),
    enabled: enabled && finish > start,
    placeholderData: (previous) => previous,
    select,
  })
}

/** The shortest range a cut page is asked for again in halves. */
const DAY = 86400

/**
 * The occurrences from `start` to `finish`, asked for until none is left out.
 * The server stops at its limit and says the answer was cut, and the events
 * it left out can fall anywhere in the range, so a cut range longer than a
 * day is asked for again as two halves, each in turn halved while it is cut,
 * and their answers joined: an occurrence crossing the middle comes back
 * from both halves and is kept once. Cut only when a day's own answer is.
 */
async function wholeRange(
  start: number,
  finish: number,
  hidden: string[],
  timezone?: string
): Promise<InstancesResponse> {
  const data = await eventsApi.list(start, finish, hidden, timezone)
  if (!data.truncated || finish - start <= DAY) return data
  const middle = start + Math.floor((finish - start) / 2)
  const halves = await Promise.all([
    wholeRange(start, middle, hidden, timezone),
    wholeRange(middle, finish, hidden, timezone),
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
  const key = [...hidden].sort()
  const previews = usePreviews()
  return useQueries({
    queries: pages.map((page) => ({
      queryKey: eventKeys.instances(page.start, page.finish, key, timezone),
      queryFn: () => wholeRange(page.start, page.finish, key, timezone),
      enabled: enabled && page.finish > page.start,
    })),
    combine: (results) => {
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
        // A day the server still cut, asked for alone.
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
 * Fetches the instances listings shown again after a write. An invalidation
 * restarts a fetch in flight only once its query holds data, so a listing
 * still on its first fetch would keep that fetch, which the server may have
 * answered before the write: each such fetch is let go first, and the
 * refetch that follows asks again.
 */
export function refresh(queryClient: QueryClient) {
  void queryClient.cancelQueries(
    {
      queryKey: ['instances'],
      type: 'active',
      predicate: (query) =>
        query.state.data === undefined &&
        query.state.fetchStatus === 'fetching',
    },
    { silent: true }
  )
  queryClient.invalidateQueries({ queryKey: ['instances'] })
}

/**
 * A mutation over events, refreshing the instances, the events and the bounds
 * when it lands. A deletion names the event it removed, which is left out of
 * the refresh: the dialog that deleted it still holds its query while it
 * closes, and refreshing that would fetch the event again and be answered 404.
 */
function useEventMutation<TVariables, TResult>(
  action: (variables: TVariables) => Promise<TResult>,
  deleted?: (variables: TVariables) => string
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: action,
    onSuccess: (_, variables) => {
      const removed = deleted?.(variables)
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

export const useCreateEventMutation = () => {
  const written = useWritten()
  return useEventMutation((event: CreateEvent) =>
    eventsApi.create(event).then((result) => {
      written(result.event)
      return result
    })
  )
}

export const useUpdateEventMutation = () => {
  const written = useWritten()
  return useEventMutation((event: UpdateEvent) =>
    eventsApi.update(event).then((result) => {
      written(result.event)
      return result
    })
  )
}

export const useSplitEventMutation = () => {
  const written = useWritten()
  return useEventMutation((event: SplitEvent) =>
    eventsApi.split(event).then((result) => {
      written(result.event, result.following)
      return result
    })
  )
}

export const useDeleteEventMutation = () =>
  useEventMutation(
    ({ event, etag }: { event: string; etag?: string }) =>
      eventsApi.delete(event, etag),
    ({ event }) => event
  )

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
