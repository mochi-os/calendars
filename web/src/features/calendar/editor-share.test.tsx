// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
//
// An event of one of the user's own calendars offers Share beside its other
// actions, sharing the event as the editor holds it; a new event, or one of a
// calendar kept elsewhere, offers none.
import { i18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Event } from '@/api/types/events'
import { editor } from './editor-part'
import { EventEditor } from './event-editor'

// The editor loads apart from its panel; loaded once here, so each test's
// panel has it at once, as a settled page's does.
beforeAll(() => editor.load(), 60_000)

const { noon, state } = vi.hoisted(() => ({
  noon: Date.UTC(2026, 8, 25, 12) / 1000,
  state: {
    editing: null as unknown,
    kind: 'own',
    create: vi.fn(),
    query: {} as Record<string, unknown>,
  },
}))

const stored: Event = {
  id: 'e1',
  calendar: 'c1',
  slug: 'e1',
  uid: 'u1',
  etag: 'x1',
  component: 'VEVENT',
  summary: 'Launch party',
  start: Date.UTC(2026, 8, 25, 12) / 1000,
  finish: Date.UTC(2026, 8, 25, 13) / 1000,
  allday: false,
  recurring: false,
  created: 0,
  updated: 0,
  ics: '',
  components: [
    {
      name: 'VEVENT',
      properties: [
        { name: 'UID', params: {}, value: 'u1' },
        { name: 'SUMMARY', params: {}, value: 'Launch party' },
        { name: 'DTSTART', params: {}, value: '20260925T120000Z' },
        { name: 'DTEND', params: {}, value: '20260925T130000Z' },
      ],
      components: [],
    },
  ],
}

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('@/hooks/use-event-move', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@/hooks/use-event-move')>()
  return { ...original, useOccurrenceMove: () => vi.fn() }
})
vi.mock('@mochi/web', async (importOriginal) => {
  const original = await importOriginal<typeof import('@mochi/web')>()
  return { ...original, useScreenSize: () => ({ isMobile: false }) }
})
vi.mock('@/context/calendar-context', () => ({
  useCalendarContext: () => ({
    editing: state.editing,
    setEditing: vi.fn(),
    ordered: [
      {
        id: 'c1',
        name: 'Personal',
        readonly: false,
        default: true,
        kind: state.kind,
      },
    ],
    preferences: { hours: { start: 8, finish: 17 }, duration: 60 },
    remember: vi.fn(),
    reveal: vi.fn(),
  }),
}))
vi.mock('@/hooks/use-events', () => ({
  useEventQuery: () => state.query,
  useCreateEventMutation: () => ({
    mutateAsync: state.create,
    isPending: false,
  }),
  useUpdateEventMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSplitEventMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteEventMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
// The menu's own wiring is share-event.test.tsx's; here it says only which
// event it would share.
vi.mock('@/features/calendar/components/share-event', () => ({
  ShareEvent: ({ draft }: { draft: () => { title: string } | null }) => (
    <button type='button'>{`Share ${draft()?.title}`}</button>
  ),
}))

function show() {
  return render(
    <I18nProvider i18n={i18n}>
      <EventEditor />
    </I18nProvider>
  )
}

describe('Sharing from the event editor', () => {
  beforeEach(async () => {
    i18n.load('en', {})
    i18n.activate('en')
    state.kind = 'own'
    state.create = vi.fn().mockResolvedValue({ event: stored })
    state.query = {
      data: { event: stored },
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    }
    const { newDraft } =
      await vi.importActual<typeof import('@/lib/ical')>('@/lib/ical')
    state.editing = {
      mode: 'create',
      draft: newDraft(noon, noon + 3600, {
        allday: false,
        calendar: 'c1',
        reminder: -1,
        user: 'UTC',
        zone: { start: 'UTC', finish: 'UTC' },
      }),
    }
  })

  it('offers no Share on a new event', async () => {
    show()
    fireEvent.change(await screen.findByLabelText('Title'), {
      target: { value: 'Launch party' },
    })
    expect(screen.queryByRole('button', { name: /^Share/ })).toBeNull()
  })

  it('offers Share on an event of an own calendar, sharing it as the editor holds it', async () => {
    state.editing = { mode: 'edit', event: 'e1', start: stored.start }
    show()
    expect(
      await screen.findByRole('button', { name: 'Share Launch party' })
    ).toBeTruthy()
  })

  it('offers no Share on an event of a calendar kept elsewhere', async () => {
    state.kind = 'linked'
    state.editing = { mode: 'edit', event: 'e1', start: stored.start }
    show()
    await screen.findByRole('button', { name: 'Delete' })
    expect(screen.queryByRole('button', { name: /^Share/ })).toBeNull()
  })
})
