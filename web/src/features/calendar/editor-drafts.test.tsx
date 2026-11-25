// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { i18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { LocaleProvider } from '@mochi/web'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Component } from '@/api/types/events'
import { EventEditor } from './editor'

const { setEditing, noon, state } = vi.hoisted(() => ({
  setEditing: vi.fn(),
  noon: Date.UTC(2026, 8, 25, 12) / 1000,
  // What the editor is open on, and the stored event an edit reads; set
  // before rendering, so each stays one object for the render's life.
  state: {
    editing: null as unknown,
    event: undefined as unknown,
    create: vi.fn(),
    update: vi.fn(),
    split: vi.fn(),
    preferences: { hours: { start: 8, finish: 17 }, duration: 60 },
  },
}))

type Block = (locations: {
  current: { pathname: string }
  next: { pathname: string }
}) => boolean

const away = {
  current: { pathname: '/' },
  next: { pathname: '/c1' },
}

const router = vi.hoisted(() => ({
  block: null as Block | null,
  blocked: false,
  proceed: vi.fn(),
  reset: vi.fn(),
}))

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useBlocker: (options: { shouldBlockFn: Block }) => {
    router.block = options.shouldBlockFn
    return router.blocked
      ? { status: 'blocked', proceed: router.proceed, reset: router.reset }
      : { status: 'idle' }
  },
}))

vi.mock('@/hooks/use-event-move', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@/hooks/use-event-move')>()
  return { ...original, useOccurrenceMove: () => vi.fn() }
})
vi.mock('@/context/calendar-context', async () => {
  const { newDraft } =
    await vi.importActual<typeof import('@/lib/ical')>('@/lib/ical')
  const creating = {
    mode: 'create',
    draft: newDraft(noon, noon + 3600, {
      allday: false,
      calendar: 'c1',
      reminder: -1,
      user: 'UTC',
      zone: { start: 'UTC', finish: 'UTC' },
    }),
  }
  const context = {
    get editing() {
      return state.editing ?? creating
    },
    setEditing,
    ordered: [{ id: 'c1', name: 'Personal', readonly: false, default: true }],
    get preferences() {
      return state.preferences
    },
    remember: vi.fn(),
    reveal: vi.fn(),
  }
  return { useCalendarContext: () => context }
})

vi.mock('@/hooks/use-events', () => ({
  useEventQuery: () => ({
    data: state.event ? { event: state.event } : undefined,
    isLoading: false,
    refetch: vi.fn(),
  }),
  useCreateEventMutation: () => ({
    mutateAsync: state.create,
    isPending: false,
  }),
  useUpdateEventMutation: () => ({
    mutateAsync: state.update,
    isPending: false,
  }),
  useSplitEventMutation: () => ({ mutateAsync: state.split, isPending: false }),
  useDeleteEventMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

function show() {
  return render(
    <I18nProvider i18n={i18n}>
      <EventEditor />
    </I18nProvider>
  )
}

const title = () => screen.getByLabelText('Title')
const close = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))

// Focus leaving a field for another place in the panel, the header's Close
// standing for it.
function leave(field: HTMLElement) {
  fireEvent.focusOut(field, {
    relatedTarget: screen.getByRole('button', { name: 'Close' }),
  })
}

function titleOf(components: Component[]) {
  return components[0].properties.find((p) => p.name === 'SUMMARY')?.value
}

// The stored event an edit opens on: a one-time Dentist, or a weekly series.
async function stored(recurring = false) {
  const { draftComponent, newDraft } =
    await vi.importActual<typeof import('@/lib/ical')>('@/lib/ical')
  const draft = newDraft(noon, noon + 3600, {
    allday: false,
    calendar: 'c1',
    reminder: -1,
    user: 'UTC',
    zone: { start: 'UTC', finish: 'UTC' },
  })
  const event = {
    id: 'e1',
    calendar: 'c1',
    etag: 'v1',
    recurring,
    summary: 'Dentist',
    updated: 1,
    components: [
      draftComponent({
        ...draft,
        title: 'Dentist',
        repeat: recurring
          ? { ...draft.repeat, frequency: 'weekly' as const }
          : draft.repeat,
      }),
    ],
  }
  state.event = event
  state.editing = { mode: 'edit', event: 'e1', start: noon }
  return event
}

// A stored all-day event over `first` to `last`, which has no times.
function whole(first: string, last: string) {
  const date = (day: string) => day.replace(/-/g, '')
  const after = new Date(`${last}T00:00:00Z`)
  after.setUTCDate(after.getUTCDate() + 1)
  const event = {
    id: 'e1',
    calendar: 'c1',
    etag: 'v1',
    recurring: false,
    summary: 'Trip',
    updated: 1,
    components: [
      {
        name: 'VEVENT',
        properties: [
          { name: 'UID', params: {}, value: 'u1' },
          { name: 'SUMMARY', params: {}, value: 'Trip' },
          { name: 'DTSTART', params: { VALUE: ['DATE'] }, value: date(first) },
          {
            name: 'DTEND',
            params: { VALUE: ['DATE'] },
            value: date(after.toISOString().slice(0, 10)),
          },
        ],
        components: [],
      },
    ],
  }
  state.event = event
  state.editing = {
    mode: 'edit',
    event: 'e1',
    start: Date.parse(`${first}T00:00:00Z`) / 1000,
  }
}

// Turns all day off and saves, giving the start and end the save wrote.
async function untimed() {
  await screen.findByLabelText('Title')
  fireEvent.click(screen.getByLabelText('All day'))
  leave(title())
  await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1))
  const request = state.update.mock.calls[0][0] as { components: Component[] }
  const value = (name: string) =>
    request.components[0].properties.find((p) => p.name === name)?.value
  return [value('DTSTART'), value('DTEND')]
}

beforeEach(() => {
  setEditing.mockClear()
  state.editing = null
  state.event = undefined
  state.preferences = { hours: { start: 8, finish: 17 }, duration: 60 }
  state.create = vi.fn().mockResolvedValue({ event: { id: 'e9' } })
  state.update = vi.fn().mockImplementation(async (written) => ({
    event: { ...(state.event as object), ...written, etag: 'v2' },
  }))
  state.split = vi
    .fn()
    .mockResolvedValue({ event: { id: 'e1' }, following: { id: 'e7' } })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('EventEditor making an event', () => {
  it('opens in a side panel with Create, and no Copy or Delete', () => {
    show()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'New event' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Create' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
  })

  it('saves nothing while it is typed into', () => {
    vi.useFakeTimers()
    show()
    fireEvent.change(title(), { target: { value: 'Dentist' } })
    leave(title())
    act(() => vi.advanceTimersByTime(2000))
    expect(state.create).not.toHaveBeenCalled()
    expect(state.update).not.toHaveBeenCalled()
  })

  it('creates the event with Create, then closes', async () => {
    show()
    fireEvent.change(title(), { target: { value: 'Dentist' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(setEditing).toHaveBeenCalledWith(null))
    expect(setEditing).not.toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'edit' })
    )
    const request = state.create.mock.calls[0][0] as {
      calendar: string
      components: Component[]
    }
    expect(request.calendar).toBe('c1')
    expect(titleOf(request.components)).toBe('Dentist')
  })

  it('creates on Enter in the title, refusing one with no title and saying so', () => {
    show()
    expect(screen.queryByTestId('untitled')).toBeNull()
    fireEvent.keyDown(title(), { key: 'Enter' })
    expect(screen.getByTestId('untitled')).toBeInTheDocument()
    expect(state.create).not.toHaveBeenCalled()
  })

  it('does not create on the Enter that ends an IME composition', () => {
    show()
    fireEvent.keyDown(title(), { key: 'Enter', isComposing: true })
    expect(screen.queryByTestId('untitled')).toBeNull()
  })

  it('closes untouched at once', () => {
    show()
    close()
    expect(setEditing).toHaveBeenCalledWith(null)
    expect(screen.queryByText('Discard draft?')).toBeNull()
  })

  it('asks before closing drops what was typed', () => {
    show()
    fireEvent.change(title(), { target: { value: 'Dentist' } })
    close()
    expect(setEditing).not.toHaveBeenCalled()
    expect(screen.getByText('Discard draft?')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(setEditing).toHaveBeenCalledWith(null)
  })

  it('asks before Escape drops what was typed', () => {
    show()
    fireEvent.change(title(), { target: { value: 'Dentist' } })
    fireEvent.keyDown(title(), { key: 'Escape' })
    expect(setEditing).not.toHaveBeenCalled()
    expect(screen.getByText('Discard draft?')).toBeInTheDocument()
  })

  it('asks before a click outside drops what was typed', async () => {
    show()
    fireEvent.change(title(), { target: { value: 'Dentist' } })
    // The panel listens for a press outside only once it has opened.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    fireEvent.pointerDown(document.body)
    fireEvent.mouseDown(document.body)
    fireEvent.pointerUp(document.body)
    fireEvent.mouseUp(document.body)
    fireEvent.click(document.body)
    expect(setEditing).not.toHaveBeenCalled()
    expect(screen.getByText('Discard draft?')).toBeInTheDocument()
  })

  it('shows event colour and URL fields', () => {
    show()
    expect(screen.getByText('Colour')).toBeInTheDocument()
    expect(screen.getByLabelText('URL')).toBeInTheDocument()
  })
})

describe('EventEditor leaving', () => {
  beforeEach(() => {
    router.block = null
    router.proceed.mockReset()
    router.reset.mockReset()
  })

  afterEach(() => {
    router.blocked = false
  })

  // Something typed into a new event, then a navigation the blocker holds:
  // the question opens over the panel, as it does when a link is followed.
  function hold() {
    show()
    fireEvent.change(title(), { target: { value: 'Dentist' } })
    router.blocked = true
    fireEvent.change(title(), { target: { value: 'Dentist at noon' } })
  }

  it('lets a link away through while a new event is untouched', () => {
    show()
    expect(router.block!(away)).toBe(false)
  })

  it('holds a link away while a new event holds something typed', () => {
    show()
    fireEvent.change(title(), { target: { value: 'Dentist' } })
    expect(router.block!(away)).toBe(true)
    fireEvent.change(title(), { target: { value: '' } })
    expect(router.block!(away)).toBe(false)
  })

  it('asks the question closing asks, and discards and leaves on Discard', () => {
    hold()
    expect(screen.getByText('Discard draft?')).toBeInTheDocument()
    expect(screen.getByText('Your changes will be lost.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(router.proceed).toHaveBeenCalledTimes(1)
    expect(setEditing).toHaveBeenCalledWith(null)
  })

  it('stays, with the panel open, when the question is dismissed', () => {
    hold()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(router.reset).toHaveBeenCalledTimes(1)
    expect(router.proceed).not.toHaveBeenCalled()
    expect(setEditing).not.toHaveBeenCalled()
  })

  it('lets a link away through from a one-time event, which saves itself', async () => {
    await stored()
    show()
    fireEvent.change(title(), { target: { value: 'Dentist, moved' } })
    expect(router.block!(away)).toBe(false)
  })
})

describe('EventEditor saving a one-time event', () => {
  it('opens titled with the event, Copy and Delete in its header', async () => {
    await stored()
    show()
    expect(screen.getByRole('heading', { name: 'Dentist' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Create' })).toBeNull()
  })

  it('saves once typing rests for a second, against the etag it read', async () => {
    vi.useFakeTimers()
    await stored()
    show()
    fireEvent.change(title(), { target: { value: 'Dentist, moved' } })
    act(() => vi.advanceTimersByTime(900))
    expect(state.update).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(100))
    expect(state.update).toHaveBeenCalledTimes(1)
    const request = state.update.mock.calls[0][0] as {
      event: string
      etag: string
      components: Component[]
    }
    expect(request).toMatchObject({ event: 'e1', etag: 'v1' })
    expect(titleOf(request.components)).toBe('Dentist, moved')
  })

  it('saves a field when it is left for another place in the panel', async () => {
    await stored()
    show()
    fireEvent.change(title(), { target: { value: 'Dentist, moved' } })
    leave(title())
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1))
  })

  it("does not save when focus goes into a field's picker outside the panel", async () => {
    await stored()
    show()
    const outside = document.createElement('button')
    document.body.appendChild(outside)
    fireEvent.change(title(), { target: { value: 'Dentist, moved' } })
    fireEvent.focusOut(title(), { relatedTarget: outside })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(state.update).not.toHaveBeenCalled()
    outside.remove()
  })

  it('saves the next change against the etag the last save came back with', async () => {
    await stored()
    show()
    fireEvent.change(title(), { target: { value: 'Dentist, moved' } })
    leave(title())
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1))
    fireEvent.change(title(), { target: { value: 'Dentist, moved again' } })
    leave(title())
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(2))
    expect(state.update.mock.calls[1][0]).toMatchObject({ etag: 'v2' })
  })

  it('saves what was typed on closing, then closes', async () => {
    await stored()
    show()
    fireEvent.change(title(), { target: { value: 'Dentist, moved' } })
    close()
    await waitFor(() => expect(setEditing).toHaveBeenCalledWith(null))
    expect(state.update).toHaveBeenCalledTimes(1)
  })

  it('writes nothing more over an event changed elsewhere until it is read again', async () => {
    await stored()
    state.update = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('changed'), { status: 412 }))
    show()
    fireEvent.change(title(), { target: { value: 'Dentist, moved' } })
    leave(title())
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1))
    fireEvent.change(title(), { target: { value: 'Dentist, moved again' } })
    leave(title())
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(state.update).toHaveBeenCalledTimes(1)
  })

  it('closes untouched without saving', async () => {
    await stored()
    show()
    close()
    expect(setEditing).toHaveBeenCalledWith(null)
    expect(state.update).not.toHaveBeenCalled()
  })

  it('saves nothing without a title, says so, and asks before closing drops it', async () => {
    await stored()
    show()
    fireEvent.change(title(), { target: { value: ' ' } })
    leave(title())
    expect(screen.getByTestId('untitled')).toBeInTheDocument()
    close()
    expect(screen.getByText('Discard draft?')).toBeInTheDocument()
    expect(state.update).not.toHaveBeenCalled()
  })

  it('shows an existing named event colour', async () => {
    const event = await stored()
    event.components[0].properties.push({
      name: 'COLOR',
      params: {},
      value: 'Turquoise',
    })
    show()
    expect(screen.getByRole('textbox', { name: 'Colour value' })).toHaveValue(
      'Turquoise'
    )
  })
})

describe('EventEditor turning all day off', () => {
  it('starts on another day at the working hours, for the default length', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-15T14:37:00Z'))
    whole('2026-09-21', '2026-09-21')
    show()
    expect(await untimed()).toEqual(['20260921T080000', '20260921T090000'])
  })

  it('starts today at the next whole hour, as a new event does', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-21T14:37:00Z'))
    whole('2026-09-21', '2026-09-21')
    show()
    expect(await untimed()).toEqual(['20260921T150000', '20260921T160000'])
  })

  it('keeps the days of an event across several, ending the default length after the start on the last', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-15T14:37:00Z'))
    whole('2026-09-21', '2026-09-23')
    show()
    expect(await untimed()).toEqual(['20260921T080000', '20260923T090000'])
  })

  it('reads the working hours and the default length from the preferences', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-15T14:37:00Z'))
    state.preferences = { hours: { start: 9, finish: 17 }, duration: 30 }
    whole('2026-09-21', '2026-09-21')
    show()
    expect(await untimed()).toEqual(['20260921T090000', '20260921T093000'])
  })

  it('gives back the times a timed event had when all day goes on and off again', async () => {
    await stored()
    show()
    await screen.findByLabelText('Title')
    fireEvent.click(screen.getByLabelText('All day'))
    leave(title())
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByLabelText('All day'))
    leave(title())
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(2))
    const request = state.update.mock.calls[1][0] as { components: Component[] }
    const value = (name: string) =>
      request.components[0].properties.find((p) => p.name === name)?.value
    expect([value('DTSTART'), value('DTEND')]).toEqual([
      '20260925T120000',
      '20260925T130000',
    ])
  })
})

describe('EventEditor saving a series', () => {
  it('saves nothing as it is typed, and asks which occurrences when the field is left', async () => {
    vi.useFakeTimers()
    await stored(true)
    show()
    fireEvent.change(title(), { target: { value: 'Standup' } })
    act(() => vi.advanceTimersByTime(2000))
    expect(screen.queryByRole('button', { name: 'All events' })).toBeNull()
    vi.useRealTimers()
    leave(title())
    fireEvent.click(await screen.findByRole('button', { name: 'All events' }))
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1))
    expect(setEditing).not.toHaveBeenCalled()
  })

  it('asks on closing, saves, and then closes', async () => {
    await stored(true)
    show()
    fireEvent.change(title(), { target: { value: 'Standup' } })
    close()
    fireEvent.click(await screen.findByRole('button', { name: 'All events' }))
    await waitFor(() => expect(setEditing).toHaveBeenCalledWith(null))
    expect(state.update).toHaveBeenCalledTimes(1)
  })

  it('stays open with the change when the question is dismissed', async () => {
    await stored(true)
    show()
    fireEvent.change(title(), { target: { value: 'Standup' } })
    close()
    await screen.findByRole('button', { name: 'All events' })
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: 'Escape',
    })
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'All events' })).toBeNull()
    )
    expect(setEditing).not.toHaveBeenCalled()
    expect(title()).toHaveValue('Standup')
  })

  // The second week's occurrence, moved to the next day at 14:00; a core
  // that does not name the occurrence lists it only there.
  it('opens a moved occurrence on its own override, and "This event" replaces it', async () => {
    const event = await stored(true)
    const zoned = (value: string) => ({
      params: { TZID: ['UTC'] },
      value,
    })
    event.components.push({
      name: 'VEVENT',
      properties: [
        { name: 'SUMMARY', params: {}, value: 'Late' },
        { name: 'RECURRENCE-ID', ...zoned('20261002T120000') },
        { name: 'DTSTART', ...zoned('20261003T140000') },
        { name: 'DTEND', ...zoned('20261003T150000') },
      ],
      components: [],
    })
    state.editing = {
      mode: 'edit',
      event: 'e1',
      start: Date.UTC(2026, 9, 3, 14) / 1000,
    }
    show()
    await waitFor(() => expect(title()).toHaveValue('Late'))
    fireEvent.change(title(), { target: { value: 'Later' } })
    leave(title())
    fireEvent.click(await screen.findByRole('button', { name: 'This event' }))
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1))
    const request = state.update.mock.calls[0][0] as {
      components: Component[]
    }
    const overrides = request.components.filter((item) =>
      item.properties.some((p) => p.name === 'RECURRENCE-ID')
    )
    expect(overrides).toHaveLength(1)
    expect(titleOf(overrides)).toBe('Later')
    expect(
      overrides[0].properties.find((p) => p.name === 'RECURRENCE-ID')?.value
    ).toBe('20261002T120000')
  })

  it('goes on as the new series a change to this and the following occurrences makes', async () => {
    await stored(true)
    // The second occurrence: the first has nothing before it to keep.
    const week = noon + 7 * 86400
    state.editing = { mode: 'edit', event: 'e1', start: week }
    show()
    fireEvent.change(title(), { target: { value: 'Standup' } })
    leave(title())
    fireEvent.click(
      await screen.findByRole('button', { name: /following/i })
    )
    await waitFor(() =>
      expect(setEditing).toHaveBeenCalledWith({
        mode: 'edit',
        event: 'e7',
        start: week,
        occurrence: week,
      })
    )
    expect(state.split).toHaveBeenCalledTimes(1)
  })
})

describe('EventEditor copying', () => {
  // The editor as Copy reopened it, on the new event it asked for.
  function reopen() {
    const call = setEditing.mock.calls.find(
      ([next]) => (next as { mode?: string } | null)?.mode === 'create'
    )
    expect(call).toBeDefined()
    state.editing = call![0]
  }

  it('opens the copy as a new event, making nothing until Create', async () => {
    await stored()
    const view = show()
    await screen.findByLabelText('Title')
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    expect(setEditing).toHaveBeenCalledWith({
      mode: 'create',
      draft: expect.objectContaining({ title: 'Dentist', calendar: 'c1' }),
      base: expect.objectContaining({ title: 'Dentist' }),
    })
    expect(state.create).not.toHaveBeenCalled()
    expect(state.update).not.toHaveBeenCalled()
    reopen()
    view.rerender(
      <I18nProvider i18n={i18n}>
        <EventEditor />
      </I18nProvider>
    )
    expect(
      screen.getByRole('heading', { name: 'New event' })
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(state.create).toHaveBeenCalledTimes(1))
    const request = state.create.mock.calls[0][0] as {
      components: Component[]
    }
    expect(titleOf(request.components)).toBe('Dentist')
    await waitFor(() => expect(setEditing).toHaveBeenLastCalledWith(null))
  })

  it('holds beneath a copied all-day event the times turning all day off gives', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-15T14:37:00Z'))
    whole('2026-09-21', '2026-09-23')
    show()
    await screen.findByLabelText('Title')
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    expect(setEditing).toHaveBeenCalledWith({
      mode: 'create',
      draft: expect.objectContaining({
        allday: true,
        start: '2026-09-21',
        startTime: 8 * 60,
        finish: '2026-09-23',
        finishTime: 9 * 60,
      }),
      base: expect.objectContaining({ startTime: 8 * 60 }),
    })
  })

  it('closes an untouched copy without asking, leaving nothing made', async () => {
    await stored()
    const view = show()
    await screen.findByLabelText('Title')
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    reopen()
    view.rerender(
      <I18nProvider i18n={i18n}>
        <EventEditor />
      </I18nProvider>
    )
    close()
    expect(screen.queryByText('Discard draft?')).toBeNull()
    expect(setEditing).toHaveBeenLastCalledWith(null)
    expect(state.create).not.toHaveBeenCalled()
  })

  it('carries a change not yet saved into the copy, and asks before closing drops it', async () => {
    await stored()
    const view = show()
    fireEvent.change(title(), { target: { value: 'Dentist, moved' } })
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    expect(setEditing).toHaveBeenCalledWith({
      mode: 'create',
      draft: expect.objectContaining({ title: 'Dentist, moved' }),
      base: expect.objectContaining({ title: 'Dentist' }),
    })
    reopen()
    view.rerender(
      <I18nProvider i18n={i18n}>
        <EventEditor />
      </I18nProvider>
    )
    expect(title()).toHaveValue('Dentist, moved')
    close()
    expect(screen.getByText('Discard draft?')).toBeInTheDocument()
    expect(state.create).not.toHaveBeenCalled()
    expect(state.update).not.toHaveBeenCalled()
  })
})

// A daily series moved an hour on in the editor takes the dates it carries
// along by the clock, as "All events" and "This and following" write them.
// New York's clocks go from 02:00 to 03:00 on 10 March 2024, so no instant
// reads 02:30 that day: the server places a date written then at 01:30 in
// winter time, as it places the series' own occurrence. London's 01:00 to
// 02:00 comes round twice on 27 October 2024, and the server takes the
// second, in winter time.
describe('EventEditor moving a series with what it carries', () => {
  const YORK = 'America/New_York'
  const LONDON = 'Europe/London'
  const tzid = (zone: string, name: string, value: string) => ({
    name,
    params: { TZID: [zone] },
    value,
  })
  const plain = (name: string, value: string) => ({ name, params: {}, value })
  const at = (text: string) => Date.parse(text) / 1000

  /** A daily series in `zone` from `start` to `end`, with `extra` properties. */
  function daily(
    zone: string,
    start: string,
    end: string,
    ...extra: Component['properties']
  ): Component {
    return {
      name: 'VEVENT',
      properties: [
        plain('UID', 'uid-1@mochi'),
        plain('SUMMARY', 'Night shift'),
        tzid(zone, 'DTSTART', start),
        tzid(zone, 'DTEND', end),
        plain('RRULE', 'FREQ=DAILY'),
        ...extra,
      ],
      components: [],
    }
  }

  /** The override of the occurrence `named`, moved to `start` until `end`. */
  function override(
    zone: string,
    named: string,
    start: string,
    end: string
  ): Component {
    return {
      name: 'VEVENT',
      properties: [
        plain('UID', 'uid-1@mochi'),
        plain('SUMMARY', 'Night shift, late'),
        tzid(zone, 'RECURRENCE-ID', named),
        tzid(zone, 'DTSTART', start),
        tzid(zone, 'DTEND', end),
      ],
      components: [],
    }
  }

  /** The stored series, opened on the occurrence at `opens`. */
  function series(components: Component[], opens: number) {
    state.event = {
      id: 'e1',
      calendar: 'c1',
      etag: 'v1',
      recurring: true,
      summary: 'Night shift',
      updated: 1,
      components,
    }
    state.editing = { mode: 'edit', event: 'e1', start: opens }
  }

  /** The start time typed as `time`. */
  const typed = (time: string) => () => {
    const field = document.querySelector<HTMLInputElement>(
      '[aria-label="Start time"]'
    )!
    fireEvent.change(field, { target: { value: time } })
    fireEvent.keyDown(field, { key: 'Enter' })
  }

  /** The start's zone, and the end's with it, set to `zone`. */
  const zoned = (zone: string) => async () => {
    fireEvent.click(screen.getByRole('combobox', { name: 'Start time zone' }))
    fireEvent.change(await screen.findByPlaceholderText('Search time zone'), {
      target: { value: zone.split('/')[1] },
    })
    const listed = await within(
      screen.getByRole('dialog', { name: 'Start time zone' })
    ).findByText(zone)
    fireEvent.click(listed.closest('[cmdk-item]')!)
    await waitFor(() =>
      expect(screen.queryByPlaceholderText('Search time zone')).toBeNull()
    )
  }

  /**
   * What saving the series for `scope` writes once `change` is made in the
   * editor: the new series' start and listed dates, and its override's
   * RECURRENCE-ID, DTSTART and DTEND, each as its value and TZID. With
   * `zone`, the user's own zone is that zone, which a floating series is
   * read in; it is the device's while the preference is "auto".
   */
  async function saved(
    change: () => unknown,
    scope: string | RegExp = 'All events',
    zone?: string
  ) {
    const device = process.env.TZ
    if (zone) {
      process.env.TZ = zone
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => ({ ok: false, json: async () => null }))
      )
      render(
        <I18nProvider i18n={i18n}>
          <LocaleProvider>
            <EventEditor />
          </LocaleProvider>
        </I18nProvider>
      )
    } else {
      show()
    }
    const components = await (async () => {
      try {
        await waitFor(() => expect(title()).toHaveValue('Night shift'))
        await change()
        leave(title())
        fireEvent.click(await screen.findByRole('button', { name: scope }))
        return await waitFor(() => {
          if (scope === 'All events') {
            expect(state.update).toHaveBeenCalledTimes(1)
            return (
              state.update.mock.calls[0][0] as { components: Component[] }
            ).components
          }
          expect(state.split).toHaveBeenCalledTimes(1)
          return (state.split.mock.calls[0][0] as { following: Component[] })
            .following
        })
      } finally {
        if (zone) {
          if (device === undefined) delete process.env.TZ
          else process.env.TZ = device
          vi.unstubAllGlobals()
        }
      }
    })()
    const head = components.find(
      (item) => !item.properties.some((p) => p.name === 'RECURRENCE-ID')
    )!
    const late = components.find((item) =>
      item.properties.some((p) => p.name === 'RECURRENCE-ID')
    )
    const all = (item: Component | undefined, name: string) =>
      (item?.properties ?? [])
        .filter((p) => p.name === name)
        .map((p) => [p.value, p.params.TZID?.[0] ?? null])
    return {
      start: all(head, 'DTSTART'),
      excluded: all(head, 'EXDATE'),
      added: all(head, 'RDATE'),
      occurrence: all(late, 'RECURRENCE-ID'),
      late: [...all(late, 'DTSTART'), ...all(late, 'DTEND')],
    }
  }

  it.each([
    ['All events', '2024-03-01T07:30:00Z', '20240301T033000'],
    [/following/i, '2024-03-05T07:30:00Z', '20240305T033000'],
  ])(
    'carries dates written at a time the clocks skip by their readings, so each goes on naming its occurrence (%s)',
    async (scope, opens, start) => {
      // Daily at 02:30 from 1 March: the 10th's 02:30 is excluded, and 02:45
      // is added and moved to 05:00, each written as it reads. Moved to
      // 03:30, each moves an hour on its clock with the series.
      series(
        [
          daily(
            YORK,
            '20240301T023000',
            '20240301T033000',
            tzid(YORK, 'EXDATE', '20240310T023000'),
            tzid(YORK, 'RDATE', '20240310T024500')
          ),
          override(
            YORK,
            '20240310T024500',
            '20240310T050000',
            '20240310T060000'
          ),
        ],
        at(opens)
      )
      expect(await saved(typed('03:30'), scope)).toEqual({
        start: [[start, YORK]],
        excluded: [['20240310T033000', YORK]],
        added: [['20240310T034500', YORK]],
        occurrence: [['20240310T034500', YORK]],
        late: [
          ['20240310T060000', YORK],
          ['20240310T070000', YORK],
        ],
      })
    }
  )

  it('keeps an override of an occurrence the clocks skip on that occurrence', async () => {
    // The series' own 02:30 on the 10th, moved to 05:00.
    series(
      [
        daily(YORK, '20240301T023000', '20240301T033000'),
        override(YORK, '20240310T023000', '20240310T050000', '20240310T060000'),
      ],
      at('2024-03-01T07:30:00Z')
    )
    expect(await saved(typed('03:30'))).toEqual({
      start: [['20240301T033000', YORK]],
      excluded: [],
      added: [],
      occurrence: [['20240310T033000', YORK]],
      late: [
        ['20240310T060000', YORK],
        ['20240310T070000', YORK],
      ],
    })
  })

  it.each([
    ['03:30', '20240310T033000', '20240312T033000'],
    ['02:45', '20240310T024500', '20240312T024500'],
  ])(
    'moves the dates after a cut at an occurrence the clocks skip by as far as its time of day moved, to %s',
    async (time, start, excluded) => {
      // The 10th's occurrence, which the server lists at 01:30 in winter
      // time and the editor opens at the series' 02:30: moved to 03:30 the
      // series goes an hour on, and to 02:45, a reading the clocks skip as
      // well, a quarter of an hour, and the 12th's exclusion with it.
      series(
        [
          daily(
            YORK,
            '20240301T023000',
            '20240301T033000',
            tzid(YORK, 'EXDATE', '20240312T023000')
          ),
        ],
        at('2024-03-10T06:30:00Z')
      )
      expect(await saved(typed(time), /following/i)).toEqual({
        start: [[start, YORK]],
        excluded: [[excluded, YORK]],
        added: [],
        occurrence: [],
        late: [],
      })
    }
  )

  it.each([
    [
      'Havana, whose clocks go from midnight to 01:00 on 10 March 2024',
      'America/Havana',
      // Daily at 00:30: the server places the 10th's occurrence at 23:30 on
      // the 9th, the day before its reading.
      ['20240301T003000', '20240301T013000', '20240312T003000'],
      '2024-03-10T04:30:00Z',
      ['00:45', '20240310T004500', '20240312T004500'],
    ],
    [
      'Dhaka, whose clocks went from 23:00 to midnight on 19 June 2009',
      'Asia/Dhaka',
      // Daily at 23:30: the server places the 19th's occurrence at 00:30
      // on the 20th, the day after its reading.
      ['20090615T233000', '20090616T003000', '20090621T233000'],
      '2009-06-19T17:30:00Z',
      ['23:45', '20090619T234500', '20090621T234500'],
    ],
  ])(
    'opens and cuts an occurrence by its reading in %s',
    async (
      _,
      zone,
      [first, end, exclusion],
      opens,
      [time, start, excluded]
    ) => {
      // Opened at the series' reading on the occurrence's own day, and moved
      // a quarter of an hour on from there: the series goes a quarter of an
      // hour on, and its exclusion two days later with it.
      series(
        [daily(zone, first, end, tzid(zone, 'EXDATE', exclusion))],
        at(opens)
      )
      expect(await saved(typed(time), /following/i)).toEqual({
        start: [[start, zone]],
        excluded: [[excluded, zone]],
        added: [],
        occurrence: [],
        late: [],
      })
    }
  )

  // Kiritimati's clocks went from 23:59 on 30 December 1994 to midnight on
  // 1 January 1995, and Apia's from 23:59 on 29 December 2011 to midnight on
  // the 31st: each skipped a whole day, so 10:00 that day and 10:00 the next
  // name one instant, which the server lists the skipped day's occurrence
  // at. Which day it is the series' rule says.
  it.each([
    [
      'on Tuesdays and Saturdays',
      'Pacific/Kiritimati',
      '19941213',
      'FREQ=WEEKLY;BYDAY=TU,SA',
      '1994-12-31T20:00:00Z',
      '19941231T100000',
    ],
    [
      'on Sundays',
      'Pacific/Kiritimati',
      '19941218',
      'FREQ=WEEKLY',
      '1994-12-31T20:00:00Z',
      '19950101T100000',
    ],
    [
      'on every other weekend, its weeks from Sunday',
      'Pacific/Kiritimati',
      '19941217',
      'FREQ=WEEKLY;INTERVAL=2;BYDAY=SA,SU;WKST=SU',
      '1994-12-31T20:00:00Z',
      '19941231T100000',
    ],
    [
      'yearly',
      'Pacific/Kiritimati',
      '19931231',
      'FREQ=YEARLY',
      '1994-12-31T20:00:00Z',
      '19941231T100000',
    ],
    [
      'weekly',
      'Pacific/Apia',
      '20111216',
      'FREQ=WEEKLY',
      '2011-12-30T20:00:00Z',
      '20111230T100000',
    ],
    [
      'monthly',
      'Pacific/Apia',
      '20111130',
      'FREQ=MONTHLY',
      '2011-12-30T20:00:00Z',
      '20111230T100000',
    ],
    [
      'every other day',
      'Pacific/Apia',
      '20111228',
      'FREQ=DAILY;INTERVAL=2',
      '2011-12-30T20:00:00Z',
      '20111230T100000',
    ],
  ])(
    'opens an occurrence of a series %s in %s around a whole day the clocks skip on the day its rule gives',
    async (_, zone, first, rule, opens, start) => {
      series(
        [
          {
            name: 'VEVENT',
            properties: [
              plain('UID', 'uid-1@mochi'),
              plain('SUMMARY', 'Night shift'),
              tzid(zone, 'DTSTART', `${first}T100000`),
              tzid(zone, 'DTEND', `${first}T110000`),
              plain('RRULE', rule),
            ],
            components: [],
          },
        ],
        at(opens)
      )
      const written = await saved(
        () =>
          fireEvent.change(title(), { target: { value: 'Night shift, late' } }),
        /following/i
      )
      expect(written.start).toEqual([[start, zone]])
    }
  )

  it('cuts a series of listed dates alone at the occurrence for "This and following"', async () => {
    // From 22 September 2026 at 10:00 in London, with the 25th, the 29th
    // and 6 October listed and no rule: cut at the 29th, the 25th stays with
    // the series before, and the 29th and 6 October go on as the new one.
    series(
      [
        {
          name: 'VEVENT',
          properties: [
            plain('UID', 'uid-1@mochi'),
            plain('SUMMARY', 'Night shift'),
            tzid(LONDON, 'DTSTART', '20260922T100000'),
            tzid(LONDON, 'DTEND', '20260922T110000'),
            tzid(
              LONDON,
              'RDATE',
              '20260925T100000,20260929T100000,20261006T100000'
            ),
          ],
          components: [],
        },
      ],
      at('2026-09-29T09:00:00Z')
    )
    show()
    await waitFor(() => expect(title()).toHaveValue('Night shift'))
    fireEvent.change(title(), { target: { value: 'Night shift, late' } })
    leave(title())
    fireEvent.click(await screen.findByRole('button', { name: /following/i }))
    await waitFor(() => expect(state.split).toHaveBeenCalledTimes(1))
    expect(state.update).not.toHaveBeenCalled()
    const { components, following } = state.split.mock.calls[0][0] as {
      components: Component[]
      following: Component[]
    }
    const values = (item: Component, name: string) =>
      item.properties.filter((p) => p.name === name).map((p) => p.value)
    expect([
      values(components[0], 'DTSTART'),
      values(components[0], 'RDATE'),
      values(components[0], 'RRULE'),
      values(following[0], 'DTSTART'),
      values(following[0], 'RDATE'),
      values(following[0], 'RRULE'),
    ]).toEqual([
      ['20260922T100000'],
      ['20260925T100000'],
      [],
      ['20260929T100000'],
      ['20260929T100000', '20261006T100000'],
      [],
    ])
  })

  it('opens a date listed on a whole day the clocks skip on that date', async () => {
    // From Saturday 24 December 1994, with Saturday the 31st listed: its
    // copy opens on the 31st, not Sunday the 1st, whose 10:00 is the same
    // instant.
    const KIRITIMATI = 'Pacific/Kiritimati'
    series(
      [
        {
          name: 'VEVENT',
          properties: [
            plain('UID', 'uid-1@mochi'),
            plain('SUMMARY', 'Night shift'),
            tzid(KIRITIMATI, 'DTSTART', '19941224T100000'),
            tzid(KIRITIMATI, 'DTEND', '19941224T110000'),
            tzid(KIRITIMATI, 'RDATE', '19941231T100000'),
          ],
          components: [],
        },
      ],
      at('1994-12-31T20:00:00Z')
    )
    show()
    await waitFor(() => expect(title()).toHaveValue('Night shift'))
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    fireEvent.click(await screen.findByRole('button', { name: 'This event' }))
    expect(setEditing).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'create',
        draft: expect.objectContaining({ start: '1994-12-31', startTime: 600 }),
      })
    )
  })

  /** Daily at 02:30 from 1 March, with the 12th's excluded. */
  const nightly = () =>
    daily(
      YORK,
      '20240301T023000',
      '20240301T033000',
      tzid(YORK, 'EXDATE', '20240312T023000')
    )

  it.each([
    ['All events', '20240301T023000'],
    [/following/i, '20240310T023000'],
  ])(
    "opens a later occurrence the clocks skip at the series' reading, and saving only its title leaves the series there (%s)",
    async (scope, start) => {
      // The 10th's occurrence, which the server lists at 01:30 in winter
      // time, opens at 02:30, as the series writes it.
      series([nightly()], at('2024-03-10T06:30:00Z'))
      expect(
        await saved(() => {
          expect(
            document.querySelector('[aria-label="Start time"]')
          ).toHaveValue('02:30')
          fireEvent.change(title(), { target: { value: 'Night shift, late' } })
        }, scope)
      ).toEqual({
        start: [[start, YORK]],
        excluded: [['20240312T023000', YORK]],
        added: [],
        occurrence: [],
        late: [],
      })
    }
  )

  it("opens a later occurrence whose start and end the clocks both skip at the series' readings", async () => {
    // Daily from 02:00 to 02:45, both readings the 10th skips: its
    // occurrence opens at 02:00 to 02:45, and the series goes on so from it.
    series(
      [daily(YORK, '20240301T020000', '20240301T024500')],
      at('2024-03-10T06:00:00Z')
    )
    await saved(
      () =>
        fireEvent.change(title(), { target: { value: 'Night shift, late' } }),
      /following/i
    )
    const { following } = state.split.mock.calls[0][0] as {
      following: Component[]
    }
    expect(
      following[0].properties
        .filter((p) => p.name === 'DTSTART' || p.name === 'DTEND')
        .map((p) => p.value)
    ).toEqual(['20240310T020000', '20240310T024500'])
  })

  it("copies a later occurrence the clocks skip at the series' reading", async () => {
    series([nightly()], at('2024-03-10T06:30:00Z'))
    show()
    await waitFor(() => expect(title()).toHaveValue('Night shift'))
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    fireEvent.click(await screen.findByRole('button', { name: 'This event' }))
    expect(setEditing).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'create',
        draft: expect.objectContaining({
          start: '2024-03-10',
          startTime: 150,
          finish: '2024-03-10',
          finishTime: 210,
        }),
      })
    )
  })

  it('moves a series from the reading a later occurrence the clocks skip opens at', async () => {
    // The 10th's occurrence, opened at 02:30 and moved to 03:30: the series
    // goes an hour on, and the 12th's exclusion with it.
    series([nightly()], at('2024-03-10T06:30:00Z'))
    expect(await saved(typed('03:30'))).toEqual({
      start: [['20240301T033000', YORK]],
      excluded: [['20240312T033000', YORK]],
      added: [],
      occurrence: [],
      late: [],
    })
  })

  it.each([
    ['the listing gives it', '20240310T023000', '02:30', '20240301T100000'],
    [
      'none, from a core that predates it',
      undefined,
      '01:30',
      '20240301T110000',
    ],
  ])(
    'opens a date listed at another time the clocks skip at the reading %s, and moves the series from there',
    async (_, reading, opens, start) => {
      // Daily at 09:00 from 1 March, with 02:30 on the 10th listed, which
      // the server lists at 01:30 in winter time: the series' own time of
      // day does not find its reading, which the listing gives. Typed to
      // 03:30, the series goes an hour on from it, and two from the 01:30
      // its instant reads without it.
      series(
        [
          daily(
            YORK,
            '20240301T090000',
            '20240301T100000',
            tzid(YORK, 'RDATE', '20240310T023000')
          ),
        ],
        at('2024-03-10T06:30:00Z')
      )
      state.editing = { ...(state.editing as object), reading }
      const written = await saved(() => {
        expect(document.querySelector('[aria-label="Start time"]')).toHaveValue(
          opens
        )
        typed('03:30')()
      })
      expect(written.start).toEqual([[start, YORK]])
    }
  )

  it("opens and moves a floating series by its readings in the user's zone", async () => {
    // Floating daily at 02:30, read in New York, the user's zone: on the
    // 10th 01:45 is added and moved to 01:50 until 04:00, and the 12th's
    // excluded. The 10th's occurrence opens at 02:30, and moved to 03:30
    // each date goes an hour on its clock with the series, floating still,
    // those landing on readings the 10th skips written at those readings.
    series(
      [
        {
          name: 'VEVENT',
          properties: [
            plain('UID', 'uid-1@mochi'),
            plain('SUMMARY', 'Night shift'),
            plain('DTSTART', '20240301T023000'),
            plain('DTEND', '20240301T033000'),
            plain('RRULE', 'FREQ=DAILY'),
            plain('EXDATE', '20240312T023000'),
            plain('RDATE', '20240310T014500'),
          ],
          components: [],
        },
        {
          name: 'VEVENT',
          properties: [
            plain('UID', 'uid-1@mochi'),
            plain('SUMMARY', 'Night shift, late'),
            plain('RECURRENCE-ID', '20240310T014500'),
            plain('DTSTART', '20240310T015000'),
            plain('DTEND', '20240310T040000'),
          ],
          components: [],
        },
      ],
      at('2024-03-10T06:30:00Z')
    )
    expect(
      await saved(
        () => {
          // On the clock the user's locale reads, 24-hour or 12.
          expect(
            document.querySelector<HTMLInputElement>(
              '[aria-label="Start time"]'
            )!.value
          ).toMatch(/^0?2:30(\s?AM)?$/)
          typed('03:30')()
        },
        'All events',
        YORK
      )
    ).toEqual({
      start: [['20240301T033000', null]],
      excluded: [['20240312T033000', null]],
      added: [['20240310T024500', null]],
      occurrence: [['20240310T024500', null]],
      late: [
        ['20240310T025000', null],
        ['20240310T050000', null],
      ],
    })
  })

  it('takes the dates along when a series at 01:30 on the day the clocks skip to 03:00 is typed to 02:30 there', async () => {
    // Daily from 01:30 on the 10th, with the 12th's excluded. 02:30 that
    // day names the instant 01:30 does, but the series is at 02:30 from
    // the next day on, and its exclusion with it.
    series(
      [
        daily(
          YORK,
          '20240310T013000',
          '20240310T023000',
          tzid(YORK, 'EXDATE', '20240312T013000')
        ),
      ],
      at('2024-03-10T06:30:00Z')
    )
    expect(await saved(typed('02:30'))).toEqual({
      start: [['20240310T023000', YORK]],
      excluded: [['20240312T023000', YORK]],
      added: [],
      occurrence: [],
      late: [],
    })
  })

  it('writes dates moved onto a time the clocks skip at that reading, as the series is', async () => {
    // Daily at 01:30 from 1 March: the 10th's 01:30 excluded, and 01:45
    // added and moved to 01:50 until 04:00. Moved to 02:30, each date lands
    // on a reading the 10th skips, which names the instant its occurrence
    // is placed at and moves with the series from there next time.
    series(
      [
        daily(
          YORK,
          '20240301T013000',
          '20240301T023000',
          tzid(YORK, 'EXDATE', '20240310T013000'),
          tzid(YORK, 'RDATE', '20240310T014500')
        ),
        override(YORK, '20240310T014500', '20240310T015000', '20240310T040000'),
      ],
      at('2024-03-01T06:30:00Z')
    )
    expect(await saved(typed('02:30'))).toEqual({
      start: [['20240301T023000', YORK]],
      excluded: [['20240310T023000', YORK]],
      added: [['20240310T024500', YORK]],
      occurrence: [['20240310T024500', YORK]],
      late: [
        ['20240310T025000', YORK],
        ['20240310T050000', YORK],
      ],
    })
  })

  it('carries dates written at a time the clocks skip by their readings into another zone', async () => {
    // The 02:30 series moved to Phoenix, which keeps winter time all year,
    // at 02:30 there: each date written in New York moves from its reading
    // there to the same reading in Phoenix, and is written back in New York.
    const PHOENIX = 'America/Phoenix'
    series(
      [
        daily(
          YORK,
          '20240301T023000',
          '20240301T033000',
          tzid(YORK, 'EXDATE', '20240310T023000'),
          tzid(YORK, 'RDATE', '20240310T024500')
        ),
        override(YORK, '20240310T024500', '20240310T025000', '20240310T035000'),
      ],
      at('2024-03-01T07:30:00Z')
    )
    expect(await saved(zoned(PHOENIX))).toEqual({
      start: [['20240301T023000', PHOENIX]],
      excluded: [['20240310T053000', YORK]],
      added: [['20240310T054500', YORK]],
      occurrence: [['20240310T024500', PHOENIX]],
      late: [
        ['20240310T055000', YORK],
        ['20240310T065000', YORK],
      ],
    })
  })

  it.each([
    [
      'moved to 03:30',
      typed('03:30'),
      YORK,
      '20240310T033000',
      '20240312T033000',
    ],
    [
      'moved to Phoenix',
      zoned('America/Phoenix'),
      'America/Phoenix',
      '20240310T023000',
      '20240312T053000',
    ],
  ])(
    'moves a series written at a time the clocks skip from that reading when %s on its first occurrence',
    async (_, change, zone, start, excluded) => {
      // Daily from 02:30 on the 10th, which the server lists at 01:30 in
      // winter time, with the 12th's excluded.
      series(
        [
          daily(
            YORK,
            '20240310T023000',
            '20240310T033000',
            tzid(YORK, 'EXDATE', '20240312T023000')
          ),
        ],
        at('2024-03-10T06:30:00Z')
      )
      expect(await saved(change)).toEqual({
        start: [[start, zone]],
        excluded: [[excluded, YORK]],
        added: [],
        occurrence: [],
        late: [],
      })
    }
  )

  it('carries dates in the hour the clocks read twice, and those written in UTC or another zone, as before', async () => {
    // Daily at 00:30 in London from 20 October 2024, moved to 01:30. On the
    // 27th 01:30 is added and moved to 03:00, the 00:30 occurrence is
    // excluded in UTC, and 00:30 UTC, the first 01:30, is added written in
    // New York. Each lands where it did before readings were kept: a
    // reading the clocks read twice names the instant the server places it
    // at, and the others move by their instants.
    series(
      [
        daily(
          LONDON,
          '20241020T003000',
          '20241020T013000',
          plain('EXDATE', '20241026T233000Z'),
          tzid(LONDON, 'RDATE', '20241027T013000'),
          tzid(YORK, 'RDATE', '20241026T203000')
        ),
        override(
          LONDON,
          '20241027T013000',
          '20241027T030000',
          '20241027T040000'
        ),
      ],
      at('2024-10-19T23:30:00Z')
    )
    expect(await saved(typed('01:30'))).toEqual({
      start: [['20241020T013000', LONDON]],
      excluded: [['20241027T013000Z', null]],
      added: [
        ['20241027T023000', LONDON],
        ['20241026T223000', YORK],
      ],
      occurrence: [['20241027T023000', LONDON]],
      late: [
        ['20241027T040000', LONDON],
        ['20241027T050000', LONDON],
      ],
    })
  })
})

describe('EventEditor making an event from a series', () => {
  async function drafting(repeat: object) {
    const { newDraft } =
      await vi.importActual<typeof import('@/lib/ical')>('@/lib/ical')
    const draft = newDraft(noon, noon + 3600, {
      allday: false,
      calendar: 'c1',
      reminder: -1,
      user: 'UTC',
      zone: { start: 'UTC', finish: 'UTC' },
    })
    state.editing = {
      mode: 'create',
      draft: { ...draft, repeat: { ...draft.repeat, ...repeat } },
    }
  }

  it('shows a custom series in the custom panel, as an edit of it does', async () => {
    await drafting({
      frequency: 'weekly',
      interval: 2,
      weekdays: [1, 4],
      ending: 'count',
      count: 7,
    })
    show()
    expect(screen.getByLabelText('Every')).toHaveValue(2)
    expect(screen.getByLabelText('Occurrences')).toHaveValue(7)
    expect(
      screen
        .getAllByRole('button')
        .filter((button) => button.getAttribute('aria-pressed') === 'true')
    ).toHaveLength(2)
  })

  it('keeps a plain series on its plain choice', async () => {
    await drafting({ frequency: 'weekly' })
    show()
    expect(screen.queryByLabelText('Every')).toBeNull()
  })
})
