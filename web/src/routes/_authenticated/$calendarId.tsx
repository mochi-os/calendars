// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { createFileRoute } from '@tanstack/react-router'
import { calendarQuery } from '@/hooks/use-calendars'
import { CalendarSettings } from '@/features/calendar/settings'

// A calendar's own URL, /calendars/<fingerprint>, serves this same SPA; here
// it is that calendar's page rather than the overlay of everything.
export const Route = createFileRoute('/_authenticated/$calendarId')({
  // The calendar, asked for beside the route's code. Not awaited.
  loader: ({ context, params }) => {
    void context.queryClient.prefetchQuery(calendarQuery(params.calendarId))
  },
  component: CalendarSettingsPage,
})

function CalendarSettingsPage() {
  const { calendarId } = Route.useParams()
  return <CalendarSettings fingerprint={calendarId} />
}
