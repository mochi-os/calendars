// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { calendarsApi } from '@/api/calendars'
import type {
  AccountsResponse,
  CalendarResponse,
  CalendarsResponse,
  RemoteResponse,
} from '@/api/types/calendars'
import { LOADED_FRESH } from '@/lib/fresh'
import { refresh } from '@/hooks/use-events'

const calendarKeys = {
  all: () => ['calendars'] as const,
}

// Shared by the hook and the layout's loader, which starts it.
export function calendarsQuery() {
  return queryOptions<CalendarsResponse>({
    queryKey: calendarKeys.all(),
    queryFn: () => calendarsApi.list(),
    staleTime: LOADED_FRESH,
  })
}

export const useCalendarsQuery = () => useQuery(calendarsQuery())

// One calendar, as its own page reads it. Shared by the page and its route's
// loader.
export function calendarQuery(fingerprint: string) {
  return queryOptions<CalendarResponse>({
    queryKey: ['calendar', fingerprint],
    queryFn: () => calendarsApi.get(fingerprint),
    staleTime: LOADED_FRESH,
  })
}

function useCalendarMutation<TVariables, TResult>(
  action: (variables: TVariables) => Promise<TResult>,
  // Further queries the change reaches. The accounts and their remote
  // calendars are keyed apart, so a calendar change does not ask the other
  // server again unless it changes what that list shows.
  also: string[][] = []
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: action,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: calendarKeys.all() })
      // A calendar's own page reads it under its fingerprint.
      queryClient.invalidateQueries({ queryKey: ['calendar'] })
      refresh(queryClient)
      queryClient.invalidateQueries({ queryKey: ['bounds'] })
      for (const key of also) queryClient.invalidateQueries({ queryKey: key })
    },
  })
}

export const useCreateCalendarMutation = () =>
  useCalendarMutation(({ name, colour }: { name: string; colour: string }) =>
    calendarsApi.create(name, colour)
  )

export const useRenameCalendarMutation = () =>
  useCalendarMutation(
    ({ calendar, name }: { calendar: string; name: string }) =>
      calendarsApi.rename(calendar, name)
  )

export const useColourCalendarMutation = () =>
  useCalendarMutation(
    ({ calendar, colour }: { calendar: string; colour: string }) =>
      calendarsApi.colour(calendar, colour)
  )

// Deleting a linked calendar frees its collection in the remote list.
export const useDeleteCalendarMutation = () =>
  useCalendarMutation(
    (calendar: string) => calendarsApi.delete(calendar),
    [['remote']]
  )

export const useSubscribeCalendarMutation = () =>
  useCalendarMutation(
    ({ url, name, colour }: { url: string; name: string; colour: string }) =>
      calendarsApi.subscribe(url, name, colour)
  )

/**
 * Linked calendars sync every five minutes. Asking the server to sync them as
 * the app opens, and whenever it comes back into view, brings another
 * server's changes in moments after the user looks; the server leaves alone
 * any synced in the last minute.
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

export const useCalendarsRefresh = () => useQuery(calendarsRefreshQuery())

export const usePollCalendarMutation = () =>
  useCalendarMutation((calendar: string) => calendarsApi.poll(calendar))

/** The connected accounts a calendar can be linked through. */
export const useCalendarAccountsQuery = (enabled: boolean) =>
  useQuery<AccountsResponse>({
    queryKey: ['accounts'],
    queryFn: () => calendarsApi.accounts(),
    enabled,
  })

/** Connects an Apple or CalDAV account the wizard can then link through. */
export const useAddCalendarAccountMutation = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (fields: {
      type: 'apple' | 'caldav'
      url?: string
      username: string
      password: string
      label?: string
    }) => calendarsApi.account(fields),
    // The variables carry the account's password: once the wizard lets go of
    // them, the cache drops them too.
    gcTime: 0,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['accounts'] })
    },
  })
}

/** The calendars an account's own server offers. */
export const useRemoteCalendarsQuery = (account: string | null) =>
  useQuery<RemoteResponse>({
    queryKey: ['remote', account],
    queryFn: () => calendarsApi.remote(account ?? ''),
    enabled: account !== null && account !== '',
  })

export const useLinkCalendarMutation = () =>
  useCalendarMutation(
    (fields: {
      account: string
      collection: string
      name: string
      colour: string
    }) => calendarsApi.link(fields),
    [['remote']]
  )

export const useGrantCalendarMutation = () =>
  useMutation({
    mutationFn: (fields: {
      target: string
      account?: string
      provider?: string
    }) => calendarsApi.grant(fields),
  })
