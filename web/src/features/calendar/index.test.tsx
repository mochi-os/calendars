// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { i18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULTS } from '@/hooks/use-preferences'
import { CalendarPage } from './index'

const calendar = { id: 'c1', name: 'Home', colour: '#000', readonly: false }

// What the page is given: the calendars and their state, and the range's
// occurrences as the query answers them.
const state = vi.hoisted(() => ({
  visible: [] as unknown[],
  failed: false,
  reload: vi.fn(),
  setEditing: vi.fn(),
  setDate: vi.fn(),
  setListed: vi.fn(),
  listed: undefined as string | undefined,
  /** What the page last gave the month grid, the time grid and the toolbar. */
  month: {} as Record<string, unknown>,
  time: {} as Record<string, unknown>,
  toolbar: {} as Record<string, unknown>,
  agenda: {} as Record<string, unknown>,
  view: 'month',
  date: '2026-09-15',
  hidden: [] as string[],
  none: false,
  settled: true,
  /** Whether the preferences ask for week numbers. */
  numbers: false,
  /** The occurrence open in the editor. */
  editing: null as unknown,
  /** What the page last asked the range query for. */
  asked: [] as unknown[],
  query: {
    data: undefined as unknown,
    isSuccess: true,
    isPlaceholderData: false,
    isError: false,
    error: null as unknown,
    refetch: vi.fn(),
  },
}))

beforeEach(() => {
  state.visible = [calendar]
  state.failed = false
  state.reload.mockReset()
  state.setEditing.mockReset()
  state.setDate.mockReset()
  state.setListed.mockReset()
  state.listed = undefined
  state.month = {}
  state.time = {}
  state.toolbar = {}
  state.agenda = {}
  state.view = 'month'
  state.date = '2026-09-15'
  state.hidden = []
  state.none = false
  state.settled = true
  state.numbers = false
  state.editing = null
  state.asked = []
  state.query = {
    data: { instances: [] },
    isSuccess: true,
    isPlaceholderData: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }
})

vi.mock('@/context/calendar-context', () => ({
  useCalendarContext: () => ({
    view: state.view,
    range:
      state.view === 'week'
        ? { from: '2026-09-14', days: 7, date: state.date }
        : { from: '2026-08-31', days: 42, date: state.date },
    date: state.date,
    setDate: state.setDate,
    listed: state.listed,
    setListed: state.setListed,
    setView: vi.fn(),
    today: '2026-09-15',
    preferences: { ...DEFAULTS, week: { numbers: state.numbers } },
    visible: state.visible,
    hidden: state.hidden,
    none: state.none,
    settled: state.settled,
    calendars: state.visible,
    workweek: false,
    editing: state.editing,
    setEditing: state.setEditing,
    remembered: {},
    reveal: vi.fn(),
    failed: state.failed,
    reload: state.reload,
  }),
}))
vi.mock('@/hooks/use-events', () => ({
  useInstancesQuery: (...args: unknown[]) => {
    state.asked = args
    return state.query
  },
  useCreateEventMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
// The moves the grids ask for, each answering the run a scope is given to.
const mover = vi.hoisted(() => ({
  toDay: vi.fn((..._: unknown[]) => vi.fn()),
}))
vi.mock('@/hooks/use-event-move', () => ({ useEventMove: () => mover }))
vi.mock('@/hooks/use-reminder', () => ({ useReminder: () => undefined }))
vi.mock('@/features/calendar/components/toolbar', () => ({
  Toolbar: (props: Record<string, unknown>) => {
    state.toolbar = props
    return null
  },
}))
vi.mock('@/features/calendar/components/agenda', () => ({
  Agenda: (props: Record<string, unknown>) => {
    state.agenda = props
    return null
  },
}))
vi.mock('@/features/calendar/components/event-summary', () => ({
  EventSummaryPanel: () => null,
}))
vi.mock('@/features/calendar/components/scope-dialog', () => ({
  ScopeDialog: () => null,
}))
const router = vi.hoisted(() => ({ history: {} }))
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useRouter: () => router,
  useSearch: () => ({}),
}))
vi.mock('@mochi/web', async (importOriginal) => {
  const original = await importOriginal<typeof import('@mochi/web')>()
  return {
    ...original,
    MonthGrid: (props: Record<string, unknown>) => {
      state.month = props
      return <div>month grid</div>
    },
    TimeGrid: (props: Record<string, unknown>) => {
      state.time = props
      return <div>time grid</div>
    },
    usePageTitle: () => undefined,
  }
})

function show() {
  render(
    <I18nProvider i18n={i18n}>
      <CalendarPage />
    </I18nProvider>
  )
}

const TRUNCATED = 'Too many events to show them all. Choose a shorter range.'

describe('CalendarPage list', () => {
  it('tells the context the day atop the list, and pages on from it with the arrow keys', () => {
    state.view = 'list'
    show()
    expect(state.agenda.onTop).toBe(state.setListed)
    fireEvent.keyDown(document.body, { key: 'ArrowRight' })
    expect(state.setDate).toHaveBeenLastCalledWith('2026-10-01')
    cleanup()
    state.listed = '2026-10-03'
    show()
    fireEvent.keyDown(document.body, { key: 'ArrowRight' })
    expect(state.setDate).toHaveBeenLastCalledWith('2026-11-01')
  })

  it('puts a new event on the day the list has scrolled to, not today', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-15T10:00:00Z'))
    try {
      state.view = 'list'
      state.listed = '2026-10-03'
      show()
      ;(state.toolbar.onCreate as () => void)()
      expect(state.setEditing).toHaveBeenCalledWith({
        mode: 'create',
        draft: expect.objectContaining({ start: '2026-10-03' }),
      })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('CalendarPage', () => {
  it('draws the grid when everything has loaded', () => {
    show()
    expect(screen.getByText('month grid')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('keys a copy still being written apart from the occurrence it copies, which can still be dragged', () => {
    const start = Date.UTC(2026, 8, 16, 9) / 1000
    const original = {
      event: 'e1',
      calendar: 'c1',
      colour: '#000',
      readonly: false,
      uid: 'u1',
      component: 'VEVENT',
      summary: 'Standup',
      location: '',
      description: '',
      status: '',
      start,
      finish: start + 3600,
      allday: false,
      recurring: false,
    }
    // Dropped on its own place, as a copy.
    const copy = { ...original, readonly: true, key: `e1:${start}:copy1` }
    state.query.data = { instances: [original, copy] }
    mover.toDay.mockClear()
    show()
    const events = state.month.events as { key: string }[]
    expect(events.map((event) => event.key)).toEqual([
      `e1:${start}`,
      `e1:${start}:copy1`,
    ])
    const move = state.month.onMove as (drop: {
      key: string
      day: string
      copy: boolean
    }) => void
    move({ key: `e1:${start}`, day: '2026-09-17', copy: false })
    expect(mover.toDay).toHaveBeenCalledWith(original, '2026-09-17', {
      copy: false,
    })
  })

  it('keys an override moved onto another occurrence by the occurrence it replaces, apart from the one it lands on', () => {
    const start = Date.UTC(2026, 8, 17, 9) / 1000
    const series = {
      event: 'e1',
      calendar: 'c1',
      colour: '#000',
      readonly: false,
      uid: 'u1',
      component: 'VEVENT',
      summary: 'Standup',
      location: '',
      description: '',
      status: '',
      start,
      finish: start + 3600,
      allday: false,
      recurring: true,
    }
    // The 16th's occurrence moved by "This event" onto the 17th's start.
    const moved = {
      ...series,
      summary: 'Moved',
      exception: true,
      occurrence: start - 86400,
    }
    state.query.data = { instances: [series, moved] }
    mover.toDay.mockClear()
    show()
    const events = state.month.events as { key: string }[]
    expect(events.map((event) => event.key)).toEqual([
      `e1:${start}`,
      `e1:${start - 86400}`,
    ])
    const move = state.month.onMove as (drop: {
      key: string
      day: string
      copy: boolean
    }) => void
    move({ key: `e1:${start - 86400}`, day: '2026-09-18', copy: false })
    expect(mover.toDay).toHaveBeenCalledWith(moved, '2026-09-18', {
      copy: false,
    })
    // Open in the editor, it is the one the grid tints.
    cleanup()
    state.editing = {
      mode: 'edit',
      event: 'e1',
      start,
      occurrence: start - 86400,
    }
    show()
    expect(state.month.selected).toBe(`e1:${start - 86400}`)
  })

  it('names an override open in the editor in the address by the occurrence it replaces', () => {
    const start = Date.UTC(2026, 8, 17, 9) / 1000
    state.editing = {
      mode: 'edit',
      event: 'e1',
      start,
      occurrence: start - 86400,
    }
    try {
      show()
      const address = new URL(window.location.href).searchParams
      expect(address.get('event')).toBe('e1')
      expect(address.get('occurrence')).toBe(String(start - 86400))
    } finally {
      window.history.replaceState(null, '', '/')
    }
  })

  it('names a read-only override open in its summary in the address by the occurrence it replaces', () => {
    const start = Date.UTC(2026, 8, 17, 9) / 1000
    const moved = {
      event: 'e1',
      calendar: 'c1',
      colour: '#000',
      readonly: true,
      uid: 'u1',
      component: 'VEVENT',
      summary: 'Moved',
      location: '',
      description: '',
      status: '',
      start,
      finish: start + 3600,
      allday: false,
      recurring: true,
      exception: true,
      occurrence: start - 86400,
    }
    state.query.data = { instances: [moved] }
    try {
      show()
      const select = state.month.onSelect as (
        key: string,
        anchor: HTMLElement
      ) => void
      act(() => select(`e1:${start - 86400}`, document.body))
      expect(new URL(window.location.href).searchParams.get('occurrence')).toBe(
        String(start - 86400)
      )
    } finally {
      window.history.replaceState(null, '', '/')
    }
  })

  it('numbers the weeks of the grid only when the preference says so', () => {
    show()
    expect(state.month.weekNumbers).toBe(false)
    cleanup()
    state.numbers = true
    show()
    expect(state.month.weekNumbers).toBe(true)
  })

  it('says the calendars could not be read, with a way to try again', () => {
    state.failed = true
    state.visible = []
    show()
    expect(screen.queryByText('month grid')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(state.reload).toHaveBeenCalledTimes(1)
  })

  it("says the range's events could not be read rather than drawing an empty grid", () => {
    state.query = { ...state.query, data: undefined, isSuccess: false, isError: true }
    show()
    expect(screen.queryByText('month grid')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(state.query.refetch).toHaveBeenCalledTimes(1)
  })

  it('shows the too-many banner over the calendars it is about', () => {
    state.query = { ...state.query, data: { instances: [], truncated: true } }
    show()
    expect(screen.getByText(TRUNCATED)).toBeInTheDocument()
  })

  // The range is asked for by the calendars hidden in this browser, so it
  // need not wait for the calendar list.
  it('asks for the range by the hidden calendars once the browser has said which', () => {
    state.hidden = ['c2']
    show()
    expect(state.asked[2]).toEqual(['c2'])
    expect(state.asked[4]).toBe(true)
  })

  it('does not ask before the browser has said which calendars are hidden', () => {
    state.settled = false
    show()
    expect(state.asked[4]).toBe(false)
  })

  it('asks nothing once every calendar is hidden', () => {
    state.none = true
    show()
    expect(state.asked[4]).toBe(false)
  })

  it('leaves the banner a previous range left behind out once every calendar is hidden', () => {
    state.visible = []
    state.none = true
    state.query = {
      ...state.query,
      data: { instances: [], truncated: true },
      isPlaceholderData: true,
    }
    show()
    expect(screen.queryByText(TRUNCATED)).toBeNull()
  })

  it('opens a new all-day event over the days a drag across the month picked', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-15T10:20:00Z'))
    try {
      show()
      const pick = state.month.onCreateRange as (
        first: string,
        last: string
      ) => void
      pick('2026-09-22', '2026-09-25')
      // Beneath, the times turning all day off gives: the working hours on
      // a day that is not today, for the default length, on the last day.
      expect(state.setEditing).toHaveBeenCalledWith({
        mode: 'create',
        draft: expect.objectContaining({
          allday: true,
          calendar: 'c1',
          start: '2026-09-22',
          startTime: 8 * 60,
          finish: '2026-09-25',
          finishTime: 9 * 60,
        }),
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('holds beneath a drag from today the next whole hour, as a new event starts', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-15T10:20:00Z'))
    try {
      show()
      const pick = state.month.onCreateRange as (
        first: string,
        last: string
      ) => void
      pick('2026-09-15', '2026-09-17')
      expect(state.setEditing).toHaveBeenCalledWith({
        mode: 'create',
        draft: expect.objectContaining({
          start: '2026-09-15',
          startTime: 11 * 60,
          finish: '2026-09-17',
          finishTime: 12 * 60,
        }),
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('puts a new event on today when today is in a wide month', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-15T10:00:00Z'))
    try {
      state.date = '2026-09-20'
      show()
      ;(state.toolbar.onCreate as () => void)()
      expect(state.setEditing).toHaveBeenCalledWith({
        mode: 'create',
        draft: expect.objectContaining({ start: '2026-09-15' }),
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it("opens a new all-day event over the days picked in the week's all-day band", () => {
    state.view = 'week'
    show()
    const pick = state.time.onCreateRange as (first: string, last: string) => void
    pick('2026-09-16', '2026-09-18')
    expect(state.setEditing).toHaveBeenCalledWith({
      mode: 'create',
      draft: expect.objectContaining({
        allday: true,
        start: '2026-09-16',
        finish: '2026-09-18',
      }),
    })
  })
})
