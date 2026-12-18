// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { act, render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULTS } from '@/hooks/use-preferences'
import { CalendarProvider, useCalendarContext } from './calendar-context'

// What the provider reads: the view this browser stored, the shared
// preferences, the calendar list's state, and what it saves.
const state = vi.hoisted(() => ({
  stored: null as string | null,
  view: 'month',
  failed: false,
  refetch: vi.fn(),
  save: vi.fn(),
  search: {} as Record<string, string>,
  hiddenKnown: true,
  viewKnown: true,
  preferencesFetched: true,
  zones: false,
  storedZones: false,
  zonesKnown: true,
  storeZones: vi.fn(),
  storeView: vi.fn(),
}))

beforeEach(() => {
  state.hiddenKnown = true
  state.viewKnown = true
  state.preferencesFetched = true
  state.zones = false
  state.storedZones = false
  state.zonesKnown = true
  state.storeZones.mockReset()
  state.storeView.mockReset()
  state.stored = null
  state.view = 'month'
  state.failed = false
  state.refetch.mockReset()
  state.save.mockReset()
  state.search = {}
})

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useSearch: () => state.search,
}))
vi.mock('@/hooks/use-calendars', () => ({
  useCalendarsQuery: () => ({
    data: state.failed ? undefined : { calendars: [] },
    isLoading: false,
    isError: state.failed,
    refetch: state.refetch,
  }),
  useCalendarsRefresh: () => undefined,
}))
vi.mock('@/hooks/use-preferences', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/hooks/use-preferences')>()
  return {
    ...original,
    usePreferencesQuery: () =>
      state.preferencesFetched
        ? {
            data: {
              preferences: {
                ...original.DEFAULTS,
                view: state.view,
                zones: state.zones,
              },
            },
            isFetched: true,
          }
        : { data: undefined, isFetched: false },
    useSetPreferencesMutation: () => ({ mutate: state.save }),
  }
})
vi.mock('@/hooks/use-shown', () => ({
  useShownCalendars: () => ({
    shown: () => true,
    toggle: vi.fn(),
    reveal: vi.fn(),
    only: vi.fn(),
    visible: [],
    hidden: ['c2'],
    known: state.hiddenKnown,
  }),
}))
vi.mock('@mochi/web', async (importOriginal) => {
  const original = await importOriginal<typeof import('@mochi/web')>()
  return {
    ...original,
    useScreenSize: () => ({ isDesktop: true }),
    // The view is the one key read from storage here; the rest start empty.
    useShellStorage: <T,>(key: string, fallback: T) =>
      key === 'calendars:view'
        ? [(state.stored ?? fallback) as T, state.storeView, state.viewKnown]
        : key === 'calendars:zones'
          ? [state.storedZones as T, state.storeZones, state.zonesKnown]
          : [fallback, vi.fn(), true],
  }
})

function provide() {
  const seen: { current: ReturnType<typeof useCalendarContext> | null } = {
    current: null,
  }
  function Reader() {
    seen.current = useCalendarContext()
    return null
  }
  render(
    <CalendarProvider>
      <Reader />
    </CalendarProvider>
  )
  return seen
}

describe('CalendarProvider list', () => {
  it('holds the day atop the list under its anchor, and lets it go with the anchor or the view', () => {
    state.search = { view: 'list', date: '2026-09-22' }
    const seen: { current: ReturnType<typeof useCalendarContext> | null } = {
      current: null,
    }
    function Reader() {
      seen.current = useCalendarContext()
      return null
    }
    const tree = () => (
      <CalendarProvider>
        <Reader />
      </CalendarProvider>
    )
    const { rerender } = render(tree())
    expect(seen.current?.listed).toBeUndefined()
    act(() => seen.current?.setListed('2026-10-12'))
    expect(seen.current?.listed).toBe('2026-10-12')
    state.search = { view: 'month', date: '2026-09-22' }
    rerender(tree())
    expect(seen.current?.listed).toBeUndefined()
    state.search = { view: 'list', date: '2026-09-22' }
    rerender(tree())
    expect(seen.current?.listed).toBe('2026-10-12')
    state.search = { view: 'list', date: '2026-11-01' }
    rerender(tree())
    expect(seen.current?.listed).toBeUndefined()
  })

  it('sends the list back to the anchor it already has when that day is asked for again, and only the list', () => {
    state.search = { view: 'list', date: '2026-09-22' }
    const seen = provide()
    expect(seen.current?.returning).toBe(0)
    // Another day is a new anchor, which the list opens on as it is.
    act(() => seen.current?.setDate('2026-10-12'))
    expect(seen.current?.returning).toBe(0)
    act(() => seen.current?.setDate('2026-09-22'))
    expect(seen.current?.returning).toBe(1)
    act(() => seen.current?.setDate('2026-09-22'))
    expect(seen.current?.returning).toBe(2)
  })

  it('sends no grid back to the anchor it already has, which it cannot have left', () => {
    state.search = { view: 'month', date: '2026-09-22' }
    const seen = provide()
    act(() => seen.current?.setDate('2026-09-22'))
    expect(seen.current?.returning).toBe(0)
  })
})

describe('CalendarProvider', () => {
  it('opens a browser that has shown no view on the view last chosen anywhere', () => {
    state.view = 'week'
    expect(provide().current?.view).toBe('week')
  })

  it("opens a browser on its own last view over the shared one", () => {
    state.view = 'week'
    state.stored = 'day'
    expect(provide().current?.view).toBe('day')
  })

  it('saves a chosen view as the one a new browser or device opens on', () => {
    const seen = provide()
    act(() => seen.current?.setView('list'))
    expect(state.save).toHaveBeenCalledWith({ view: 'list' })
  })

  it('saves nothing when the view chosen is the one already shared', () => {
    const seen = provide()
    act(() => seen.current?.setView(DEFAULTS.view))
    expect(state.save).not.toHaveBeenCalled()
  })

  it('says when the calendar list could not be read, and asks for it again', () => {
    state.failed = true
    const seen = provide()
    expect(seen.current?.failed).toBe(true)
    act(() => seen.current?.reload())
    expect(state.refetch).toHaveBeenCalledTimes(1)
  })
})

// The range the event queries ask for depends on the hidden calendars and the
// last view, both kept in the browser; asking before they are read would ask
// for the wrong calendars or the wrong range, and then again.
describe('CalendarProvider stored choices', () => {
  it('lets the event queries ask once the hidden calendars and the view are read', () => {
    const seen = provide()
    expect(seen.current?.settled).toBe(true)
    expect(seen.current?.hidden).toEqual(['c2'])
  })

  it('holds them back while the hidden calendars are unread', () => {
    state.hiddenKnown = false
    expect(provide().current?.settled).toBe(false)
  })

  it('holds them back while the last view is unread', () => {
    state.viewKnown = false
    expect(provide().current?.settled).toBe(false)
  })

  it('does not call every calendar hidden before the list answers', () => {
    expect(provide().current?.none).toBe(false)
  })

  it('waits for the shared preferences when this browser has shown no view', () => {
    state.preferencesFetched = false
    expect(provide().current?.settled).toBe(false)
  })

  it('does not wait for them when this browser keeps a view of its own', () => {
    state.stored = 'month'
    state.preferencesFetched = false
    expect(provide().current?.settled).toBe(true)
  })

  it('waits for them for the multiweek view, whose length they give', () => {
    state.stored = 'multiweek'
    state.preferencesFetched = false
    expect(provide().current?.settled).toBe(false)
  })

  // Whether events show in their own zones widens the range, so this browser
  // keeps a copy to ask right before the preferences answer.
  it('asks with the zones copy this browser keeps until the preferences answer', () => {
    state.stored = 'month'
    state.preferencesFetched = false
    state.storedZones = true
    const seen = provide()
    expect(seen.current?.preferences.zones).toBe(true)
    expect(seen.current?.settled).toBe(true)
  })

  it('waits for that copy to be read', () => {
    state.stored = 'month'
    state.zonesKnown = false
    expect(provide().current?.settled).toBe(false)
  })

  it('keeps the copy in step with the preferences', () => {
    state.zones = true
    state.storedZones = false
    provide()
    expect(state.storeZones).toHaveBeenCalledWith(true)
  })
})

// A browser that has shown no view waits for the shared preferences before
// asking for events, since they name the view it opens on. It keeps that view
// as its own once they answer, so only its first visit waits.
describe('CalendarProvider first visit', () => {
  it('keeps the shared view as its own once the preferences answer', () => {
    state.view = 'week'
    provide()
    expect(state.storeView).toHaveBeenCalledWith('week')
  })

  it('keeps nothing before the preferences answer', () => {
    state.preferencesFetched = false
    provide()
    expect(state.storeView).not.toHaveBeenCalled()
  })

  it('keeps nothing before its own stored view is read', () => {
    state.viewKnown = false
    provide()
    expect(state.storeView).not.toHaveBeenCalled()
  })

  it('keeps nothing over a view of its own', () => {
    state.stored = 'day'
    state.view = 'week'
    provide()
    expect(state.storeView).not.toHaveBeenCalled()
  })

  it('keeps the view the address names rather than the shared one', () => {
    state.search = { view: 'day' }
    state.view = 'week'
    provide()
    expect(state.storeView).toHaveBeenCalledWith('day')
    expect(state.storeView).not.toHaveBeenCalledWith('week')
  })
})
