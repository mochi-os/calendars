// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
// The queries the route loaders start, with the keys the hooks' writes
// refetch by. The loaders sit in the app's first file, so this file imports
// only the API calls: the hooks, their writes, the events code and
// react-query's hook code load with the pages that use them.
import { queryOptions, type QueryClient } from '@tanstack/react-query'
import { calendarsApi } from '@/api/calendars'
import { preferencesApi } from '@/api/preferences'
import type { CalendarResponse, CalendarsResponse } from '@/api/types/calendars'
import type { PreferencesResponse } from '@/api/types/preferences'

// How long an answer a route's loader asked for counts as fresh, in
// milliseconds. The loader starts a page's queries beside the route's code,
// and the page's hooks, mounting once that code arrives, take the answer
// while it is this fresh rather than ask again. Only that long, so a page
// opened later reads its data afresh, as it did before the loaders. Writes
// refetch whatever they change however fresh it is.
export const LOADED_FRESH = 3_000

export const calendarKeys = {
  all: () => ['calendars'] as const,
}

export const preferenceKeys = {
  all: () => ['preferences'] as const,
}

/**
 * Fetches the instances listings shown again after a write. An invalidation
 * restarts a fetch in flight only once its query holds data, so a listing
 * still on its first fetch would keep that fetch, which the server may have
 * answered before the write: each such fetch is let go first, and the
 * refetch that follows asks again. Here rather than with the events, as the
 * linked-calendar sync below runs it too.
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

// Started by the layout's loader.
export function calendarsQuery() {
  return queryOptions<CalendarsResponse>({
    queryKey: calendarKeys.all(),
    queryFn: () => calendarsApi.list(),
    staleTime: LOADED_FRESH,
  })
}

// One calendar, as its own page reads it. Started by that page's loader.
export function calendarQuery(fingerprint: string) {
  return queryOptions<CalendarResponse>({
    queryKey: ['calendar', fingerprint],
    queryFn: () => calendarsApi.get(fingerprint),
    staleTime: LOADED_FRESH,
  })
}

/**
 * Linked calendars sync every five minutes. Asking the server to sync them as
 * the app opens, and whenever it comes back into view, brings another
 * server's changes in moments after the user looks; the server leaves alone
 * any synced in the last minute. Started by the layout's loader.
 */
export function calendarsRefreshQuery() {
  return queryOptions({
    // Not under 'calendars': invalidating those would run it again.
    queryKey: ['refresh'],
    queryFn: async ({ client }) => {
      const result = await calendarsApi.refresh()
      if (result.changed) {
        client.invalidateQueries({ queryKey: calendarKeys.all() })
        client.invalidateQueries({ queryKey: ['calendar'] })
        refresh(client)
        client.invalidateQueries({ queryKey: ['bounds'] })
      }
      return result
    },
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    retry: false,
  })
}

// Started by the layout's loader.
export function preferencesQuery() {
  return queryOptions<PreferencesResponse>({
    queryKey: preferenceKeys.all(),
    queryFn: () => preferencesApi.get(),
    staleTime: LOADED_FRESH,
  })
}
