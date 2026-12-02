// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { i18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { coveredDays, zonedDay } from '@mochi/web'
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
  /** Whether the preferences show events in their own zones. */
  zones: false,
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
  state.zones = false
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
    preferences: {
      ...DEFAULTS,
      zones: state.zones,
      week: { numbers: state.numbers },
    },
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
  toTime: vi.fn((..._: unknown[]) => vi.fn()),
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

  describe('an occurrence as the listing gives it', () => {
    const start = Date.UTC(2026, 8, 17, 9) / 1000
    const base = {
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
    type Placed = { zone?: { start?: string; finish?: string } }

    it("places an event written in UTC in the user's zone with events shown in their own, and one written elsewhere in its own", () => {
      state.zones = true
      state.query.data = {
        instances: [
          { ...base, zone: { start: 'UTC', finish: 'UTC' } },
          {
            ...base,
            event: 'e2',
            zone: { start: 'Europe/London', finish: 'Etc/UTC' },
          },
        ],
      }
      show()
      const events = state.month.events as Placed[]
      expect(events.map((event) => event.zone)).toEqual([
        { start: undefined, finish: undefined },
        { start: 'Europe/London', finish: undefined },
      ])
    })

    it("gives the grids an all-day occurrence's own date, which places it there and not on the day its start reads", () => {
      // Kiritimati skipped 31 December 1994 whole: the server lists that
      // day's all-day occurrence from 10:00 UTC, which reads midnight on 1
      // January 1995 there, and dates it the 31st.
      const midnight = Date.UTC(1994, 11, 31, 10) / 1000
      state.query.data = {
        instances: [
          {
            ...base,
            allday: true,
            date: '1994-12-31',
            start: midnight,
            finish: midnight + 86400,
          },
        ],
      }
      show()
      const [event] = state.month.events as Parameters<typeof coveredDays>[0][]
      const kiritimati = (date: Date) => zonedDay(date, 'Pacific/Kiritimati')
      expect(kiritimati(new Date(midnight * 1000))).toBe('1995-01-01')
      expect(coveredDays(event, kiritimati)).toEqual({
        start: '1994-12-31',
        finish: '1994-12-31',
      })
    })

    it.each([
      [
        'an occurrence of a series at the reading the listing gives it',
        false,
        '20240310T023000',
      ],
      ['an override without the reading of its own start', true, undefined],
    ])('opens %s', (_, exception, reading) => {
      const skipped = Date.parse('2024-03-10T07:30:00Z') / 1000
      const listed = {
        ...base,
        recurring: true,
        start: skipped,
        finish: skipped + 3600,
        reading: '20240310T023000',
        ...(exception ? { exception: true, occurrence: skipped - 86400 } : {}),
      }
      state.query.data = { instances: [listed] }
      show()
      const select = state.month.onSelect as (key: string) => void
      const key = `e1:${exception ? skipped - 86400 : skipped}`
      act(() => select(key))
      expect(state.setEditing).toHaveBeenCalledWith(
        expect.objectContaining({ mode: 'edit', event: 'e1', reading })
      )
      window.history.replaceState(null, '', '/')
    })

    it('opens an all-day occurrence of a series with the date the listing gives it', () => {
      const midnight = 1710043200
      state.query.data = {
        instances: [
          {
            ...base,
            recurring: true,
            allday: true,
            date: '2024-03-10',
            start: midnight,
            finish: midnight + 86400,
          },
        ],
      }
      show()
      const select = state.month.onSelect as (key: string) => void
      act(() => select(`e1:${midnight}`))
      expect(state.setEditing).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: 'edit',
          event: 'e1',
          reading: '2024-03-10',
        })
      )
      window.history.replaceState(null, '', '/')
    })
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

  it('hands a block dropped in the week on to the move with the reading of the row it landed on', () => {
    // 02:30 on New York's 10 March 2024, a reading the clocks skip, names
    // 07:30Z, as 03:30 does.
    const start = Date.parse('2024-03-10T13:00:00Z') / 1000
    const instance = {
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
      zone: { start: 'America/New_York', finish: 'America/New_York' },
    }
    state.view = 'week'
    state.query.data = { instances: [instance] }
    mover.toTime.mockClear()
    show()
    const move = state.time.onMove as (drop: Record<string, unknown>) => void
    const drop = Date.parse('2024-03-10T07:30:00Z') / 1000
    const zone = 'America/New_York'
    const reading = { day: '2024-03-10', minutes: 150, zone }
    move({
      key: `e1:${start}`,
      start: drop,
      finish: drop + 3600,
      reading,
      copy: false,
    })
    expect(mover.toTime).toHaveBeenCalledWith(
      instance,
      drop,
      drop + 3600,
      { copy: false },
      reading
    )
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
