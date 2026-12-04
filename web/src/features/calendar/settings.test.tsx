// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { i18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Calendar } from '@/api/types/calendars'
import { CalendarSettings } from './settings'

// A calendar publishes nothing by itself: its events are shared one at a
// time, so its page has no Publish to.

const own: Calendar = {
  id: 'c1',
  fingerprint: 'abcdefghi',
  slug: 'work',
  name: 'Work',
  colour: '#4ade80',
  kind: 'own',
  url: '',
  account: '',
  collection: '',
  readonly: false,
  default: false,
  version: 1,
  fetched: 0,
  failure: '',
  created: 1,
  updated: 1,
}

// The calendar the page is given.
let shown: Calendar = own

vi.mock('@/api/calendars', () => ({
  calendarsApi: { get: () => Promise.resolve({ calendar: shown }) },
}))
vi.mock('@/hooks/use-calendars', async (importOriginal) => ({
  // The page reads the calendar through the real query, on the API above.
  calendarQuery: (
    await importOriginal<typeof import('@/hooks/use-calendars')>()
  ).calendarQuery,
  useRenameCalendarMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useColourCalendarMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/hooks/use-ics-copy', () => ({
  useIcsCopy: () => ({ copy: vi.fn(), revoke: vi.fn() }),
}))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => vi.fn(),
}))

function show() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider i18n={i18n}>
        <CalendarSettings fingerprint='abcdefghi' />
      </I18nProvider>
    </QueryClientProvider>
  )
}

describe("an own calendar's page", () => {
  beforeEach(() => {
    i18n.load('en', {})
    i18n.activate('en')
    shown = own
  })

  it('has its settings and no Publish to', async () => {
    show()
    expect(await screen.findByLabelText('Name')).toBeTruthy()
    expect(screen.getByText('Calendar address')).toBeTruthy()
    expect(screen.queryByText('Publish to')).toBeNull()
    expect(screen.queryByRole('tab')).toBeNull()
  })
})

describe("a subscription's page", () => {
  beforeEach(() => {
    i18n.load('en', {})
    i18n.activate('en')
  })

  // The server books a poll as failed before it runs, and the poll's own
  // outcome replaces that once it finishes.
  it('says a fetch that never finished did not finish', async () => {
    shown = { ...own, kind: 'subscription', failure: 'interrupted' }
    show()
    expect(
      await screen.findByText('The last fetch did not finish')
    ).toBeTruthy()
    expect(screen.queryByText(/The last fetch failed/)).toBeNull()
  })
})
