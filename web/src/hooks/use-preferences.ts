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
import { preferencesApi } from '@/api/preferences'
import type { Preferences, PreferencesResponse } from '@/api/types/preferences'
import { LOADED_FRESH } from '@/lib/fresh'

const preferenceKeys = {
  all: () => ['preferences'] as const,
}

/** The defaults the server applies, so a view can render before the answer. */
export const DEFAULTS: Preferences = {
  hours: { start: 8, finish: 17 },
  days: [1, 2, 3, 4, 5],
  multiweek: { weeks: 4, previous: 0 },
  duration: 60,
  reminder: 15,
  view: 'month',
  zones: false,
  calendar: '',
  allday: 'first',
  week: { numbers: false },
}

// Shared by the hook and the layout's loader, which starts it.
export function preferencesQuery() {
  return queryOptions<PreferencesResponse>({
    queryKey: preferenceKeys.all(),
    queryFn: () => preferencesApi.get(),
    staleTime: LOADED_FRESH,
  })
}

export const usePreferencesQuery = () => useQuery(preferencesQuery())

export const useSetPreferencesMutation = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (values: Partial<Preferences>) => preferencesApi.set(values),
    onSuccess: (answer) => {
      queryClient.setQueryData(preferenceKeys.all(), answer)
    },
  })
}
