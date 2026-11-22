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

vi.mock('@/api/calendars', () => ({
  calendarsApi: { get: () => Promise.resolve({ calendar: own }) },
}))
vi.mock('@/hooks/use-calendars', () => ({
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

describe("an own calendar's page", () => {
  beforeEach(() => {
    i18n.load('en', {})
    i18n.activate('en')
  })

  it('has its settings and no Publish to', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider i18n={i18n}>
          <CalendarSettings fingerprint='abcdefghi' />
        </I18nProvider>
      </QueryClientProvider>
    )
    expect(await screen.findByLabelText('Name')).toBeTruthy()
    expect(screen.getByText('Calendar address')).toBeTruthy()
    expect(screen.queryByText('Publish to')).toBeNull()
    expect(screen.queryByRole('tab')).toBeNull()
  })
})
