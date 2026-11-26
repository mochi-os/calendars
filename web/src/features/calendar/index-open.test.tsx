// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { i18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Instance } from '@/api/types/events'
import { CalendarPage } from './index'

const { setEditing, listed, context } = vi.hoisted(() => {
  const setEditing = vi.fn()
  return {
    setEditing,
    // What the list offers to click, set by each test.
    listed: { instance: null as unknown },
    context: {
      view: 'list',
      range: { from: '2026-09-28', days: 7 },
      date: '2026-09-30',
      setDate: vi.fn(),
      setView: vi.fn(),
      today: '2026-09-30',
      preferences: {
        zones: false,
        days: [1, 2, 3, 4, 5],
        calendar: '',
        reminder: -1,
        hours: { start: 9, finish: 17 },
        duration: 60,
      },
      visible: [],
      calendars: [{ id: 'c1', name: 'Personal', readonly: false }],
      workweek: false,
      editing: null,
      setEditing,
      remembered: { allday: false },
      reveal: vi.fn(),
    },
  }
})

vi.mock('@/context/calendar-context', () => ({
  useCalendarContext: () => context,
}))
// A copy made of a read-only occurrence, as the server answers it.
const created = vi.hoisted(() => vi.fn())
vi.mock('@/hooks/use-events', () => ({
  useInstancesQuery: () => ({ data: undefined }),
  useCreateEventMutation: () => ({ mutateAsync: created, isPending: false }),
}))
vi.mock('@/hooks/use-event-move', () => ({
  useEventMove: () => ({}),
}))
const router = vi.hoisted(() => ({ history: {} }))
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useRouter: () => router,
  useSearch: () => ({}),
}))
vi.mock('@/features/calendar/components/toolbar', () => ({
  Toolbar: () => null,
}))
// The list is only a way to click an occurrence here.
vi.mock('@/features/calendar/components/agenda', () => ({
  Agenda: ({
    onSelect,
  }: {
    onSelect: (instance: Instance, anchor: HTMLElement) => void
  }) => (
    <button
      type='button'
      onClick={(click) =>
        onSelect(listed.instance as Instance, click.currentTarget)
      }
    >
      occurrence
    </button>
  ),
}))
// The read-only panel as the actions it was handed.
vi.mock('@/features/calendar/components/event-summary', () => ({
  EventSummaryPanel: (props: {
    instance: Instance | null
    onCopy?: (instance: Instance) => void
    onClose: () => void
  }) =>
    props.instance ? (
      <div data-testid='summary'>
        {props.onCopy && (
          <button type='button' onClick={() => props.onCopy!(props.instance!)}>
            onCopy
          </button>
        )}
        <button type='button' onClick={props.onClose}>
          onClose
        </button>
      </div>
    ) : null,
}))

const start = Date.UTC(2026, 8, 30, 9) / 1000

function occurrence(overrides: Partial<Instance> = {}): Instance {
  return {
    event: 'e1',
    calendar: 'c1',
    summary: 'Standup',
    location: '',
    description: '',
    colour: '',
    start,
    finish: start + 3600,
    allday: false,
    readonly: false,
    recurring: false,
    exception: false,
    ...overrides,
  } as Instance
}

function show() {
  render(
    <I18nProvider i18n={i18n}>
      <CalendarPage />
    </I18nProvider>
  )
  fireEvent.click(screen.getByRole('button', { name: 'occurrence' }))
}

describe('a click on an occurrence', () => {
  beforeEach(() => {
    setEditing.mockClear()
    created.mockReset().mockResolvedValue({ event: { id: 'e9' } })
  })

  it('opens an own event straight in the editor', () => {
    listed.instance = occurrence()
    show()
    expect(setEditing).toHaveBeenCalledWith({
      mode: 'edit',
      event: 'e1',
      start,
      occurrence: start,
    })
    expect(screen.queryByTestId('summary')).toBeNull()
  })

  it('opens a moved occurrence at the one its override replaces, where the listing names it', () => {
    listed.instance = occurrence({
      exception: true,
      occurrence: start - 86_400,
    })
    show()
    expect(setEditing).toHaveBeenCalledWith({
      mode: 'edit',
      event: 'e1',
      start,
      occurrence: start - 86_400,
    })
  })

  it('opens a read-only occurrence in its read-only panel, offering only a copy', () => {
    listed.instance = occurrence({ readonly: true })
    show()
    expect(screen.getByTestId('summary')).toBeInTheDocument()
    expect(setEditing).not.toHaveBeenCalled()

    // The copy opens as a new event, made only by its Create.
    fireEvent.click(screen.getByRole('button', { name: 'onCopy' }))
    expect(setEditing).toHaveBeenCalledWith({
      mode: 'create',
      draft: expect.objectContaining({
        title: 'Standup',
        calendar: 'c1',
        start: '2026-09-30',
        startTime: 9 * 60,
      }),
    })
    expect(created).not.toHaveBeenCalled()
    expect(screen.queryByTestId('summary')).toBeNull()
  })

  it('holds beneath a copied all-day occurrence the times turning all day off gives', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-28T14:37:00Z'))
    try {
      listed.instance = occurrence({
        readonly: true,
        allday: true,
        date: '2026-09-30',
        start: Date.UTC(2026, 8, 30) / 1000,
        finish: Date.UTC(2026, 9, 1) / 1000,
      })
      show()
      fireEvent.click(screen.getByRole('button', { name: 'onCopy' }))
      expect(setEditing).toHaveBeenCalledWith({
        mode: 'create',
        draft: expect.objectContaining({
          allday: true,
          start: '2026-09-30',
          startTime: 9 * 60,
          finish: '2026-09-30',
          finishTime: 10 * 60,
        }),
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('names the open event in the address, and takes it out on closing', () => {
    window.history.replaceState(null, '', '/?view=week')
    listed.instance = occurrence({ readonly: true })
    show()
    const params = new URLSearchParams(window.location.search)
    expect(params.get('event')).toBe('e1')
    expect(params.get('occurrence')).toBe(String(start))
    expect(params.get('view')).toBe('week')
    fireEvent.click(screen.getByRole('button', { name: 'onClose' }))
    expect(window.location.search).toBe('?view=week')
  })

  it("leaves the page's first address, a reminder's link, to the reminder", () => {
    window.history.replaceState(null, '', '/?event=e5&occurrence=100')
    listed.instance = occurrence({ readonly: true })
    render(
      <I18nProvider i18n={i18n}>
        <CalendarPage />
      </I18nProvider>
    )
    expect(window.location.search).toBe('?event=e5&occurrence=100')
  })

  it('opens a birthday in its read-only panel', () => {
    listed.instance = occurrence({ event: 'birthday-c1-2026' })
    show()
    expect(screen.getByTestId('summary')).toBeInTheDocument()
    expect(setEditing).not.toHaveBeenCalled()
  })
})
