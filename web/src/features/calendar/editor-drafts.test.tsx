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
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import type { Component } from '@/api/types/events'
import { editor } from './editor-part'
import { EventEditor } from './event-editor'

// The editor loads apart from its panel; loaded once here, so each test's
// panel has it at once, as a settled page's does.
beforeAll(() => editor.load(), 60_000)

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

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('@mochi/web', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@mochi/web')>()),
  toast: toasts,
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
  toasts.success.mockClear()
  toasts.error.mockClear()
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

  // A new event starts at its title: the panel takes the focus as it opens,
  // and the title as the fields show.
  it('starts at the title', async () => {
    show()
    await waitFor(() => expect(document.activeElement).toBe(title()))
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

  // Safari marks the Enter that ends a composition by its keyCode alone.
  it('does not create on the Enter that ends an IME composition', () => {
    show()
    fireEvent.keyDown(title(), { key: 'Enter', isComposing: true })
    fireEvent.keyDown(title(), { key: 'Enter', keyCode: 229 })
    expect(screen.queryByTestId('untitled')).toBeNull()
    fireEvent.keyDown(title(), { key: 'Enter' })
    expect(screen.getByTestId('untitled')).toBeInTheDocument()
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

// An event opened to read takes the focus on its panel, not in a field, so a
// phone's keyboard does not come up over it.
describe('EventEditor opening an event', () => {
  it('focuses the panel, not its title', async () => {
    // Opened from the page, as a click on the event leaves the focus there;
    // with none, the panel's focus trap would take it whatever opening did.
    const opener = document.createElement('button')
    document.body.append(opener)
    opener.focus()
    try {
      await stored()
      show()
      await screen.findByDisplayValue('Dentist')
      const panel = screen.getByRole('dialog')
      expect(document.activeElement).not.toBe(title())
      expect(panel.contains(document.activeElement)).toBe(true)
      expect(document.activeElement?.matches('input, textarea')).toBe(false)
    } finally {
      opener.remove()
    }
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
    expect(await untimed()).toEqual(['20260921T080000Z', '20260921T090000Z'])
  })

  it('starts today at the next whole hour, as a new event does', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-21T14:37:00Z'))
    whole('2026-09-21', '2026-09-21')
    show()
    expect(await untimed()).toEqual(['20260921T150000Z', '20260921T160000Z'])
  })

  it('keeps the days of an event across several, ending the default length after the start on the last', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-15T14:37:00Z'))
    whole('2026-09-21', '2026-09-23')
    show()
    expect(await untimed()).toEqual(['20260921T080000Z', '20260923T090000Z'])
  })

  it('reads the working hours and the default length from the preferences', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-15T14:37:00Z'))
    state.preferences = { hours: { start: 9, finish: 17 }, duration: 30 }
    whole('2026-09-21', '2026-09-21')
    show()
    expect(await untimed()).toEqual(['20260921T090000Z', '20260921T093000Z'])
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
      '20260925T120000Z',
      '20260925T130000Z',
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

  // The second week's occurrence, moved to the next day at 14:00, as the
  // listing names it.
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
      occurrence: Date.UTC(2026, 9, 2, 12) / 1000,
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
    ).toBe('20261002T120000Z')
  })

  it("moves a rule's weekday with a start set to another day, and keeps it there at the next save", async () => {
    // Fridays from 25 September 2026, the start set to Saturday the 26th.
    const event = await stored(true)
    event.components[0].properties = event.components[0].properties.map(
      (item) =>
        item.name === 'RRULE'
          ? { ...item, value: 'FREQ=WEEKLY;BYDAY=FR' }
          : item
    )
    const view = show()
    const save = async (times: number) => {
      leave(title())
      fireEvent.click(await screen.findByRole('button', { name: 'All events' }))
      await waitFor(() => expect(state.update).toHaveBeenCalledTimes(times))
      // Let the save's answer settle, which the form goes on from.
      await act(async () => {})
      const { components } = state.update.mock.calls[times - 1][0] as {
        components: Component[]
      }
      state.event = { ...event, components, etag: 'v2' }
      return components[0].properties
        .filter((p) => p.name === 'DTSTART' || p.name === 'RRULE')
        .map((p) => p.value)
    }
    const start = document.getElementById('event-start') as HTMLInputElement
    fireEvent.focus(start)
    fireEvent.change(start, { target: { value: '2026-09-26' } })
    fireEvent.blur(start)
    const moved = ['20260926T120000Z', 'FREQ=WEEKLY;BYDAY=SA']
    expect(await save(1)).toEqual(moved)
    const calls = setEditing.mock.calls
    state.editing = calls[calls.length - 1][0]
    view.rerender(
      <I18nProvider i18n={i18n}>
        <EventEditor />
      </I18nProvider>
    )
    fireEvent.change(title(), { target: { value: 'Standup' } })
    expect(await save(2)).toEqual(moved)
  })

  it("copies a series whose start is set to another day with its rule's weekday moved", async () => {
    // Fridays from 25 September 2026, the start set to Saturday the 26th
    // and the whole series copied before it is saved.
    const event = await stored(true)
    event.components[0].properties = event.components[0].properties.map(
      (item) =>
        item.name === 'RRULE'
          ? { ...item, value: 'FREQ=WEEKLY;BYDAY=FR' }
          : item
    )
    show()
    await screen.findByLabelText('Title')
    const start = document.getElementById('event-start') as HTMLInputElement
    fireEvent.focus(start)
    fireEvent.change(start, { target: { value: '2026-09-26' } })
    fireEvent.blur(start)
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    fireEvent.click(await screen.findByRole('button', { name: 'All events' }))
    const call = setEditing.mock.calls.find(
      ([next]) => (next as { mode?: string } | null)?.mode === 'create'
    )
    expect(call).toBeDefined()
    const { draft } = call![0] as {
      draft: { start: string; repeat: { rule: string } }
    }
    expect([draft.start, draft.repeat.rule]).toEqual([
      '2026-09-26',
      'FREQ=WEEKLY;BYDAY=SA',
    ])
  })

  it('goes on at the occurrence where the written series has it', async () => {
    // The second Tuesday from 9 June 2026, July's, the 14th, set to
    // Wednesday the 15th: the series goes to the third Wednesday, from
    // June's, the 17th (#301), which July's is the 15th, and a later change
    // leaves it there.
    const event = await stored(true)
    const values: Record<string, string> = {
      RRULE: 'FREQ=MONTHLY;BYDAY=2TU',
      DTSTART: '20260609T120000',
      DTEND: '20260609T130000',
    }
    event.components[0].properties = event.components[0].properties.map(
      (item) =>
        item.name in values ? { ...item, value: values[item.name] } : item
    )
    state.editing = {
      mode: 'edit',
      event: 'e1',
      start: Date.UTC(2026, 6, 14, 12) / 1000,
    }
    const view = show()
    await screen.findByLabelText('Title')
    const start = document.getElementById('event-start') as HTMLInputElement
    fireEvent.focus(start)
    fireEvent.change(start, { target: { value: '2026-07-15' } })
    fireEvent.blur(start)
    const save = async (times: number) => {
      leave(title())
      fireEvent.click(await screen.findByRole('button', { name: 'All events' }))
      await waitFor(() => expect(state.update).toHaveBeenCalledTimes(times))
      await act(async () => {})
      const { components } = state.update.mock.calls[times - 1][0] as {
        components: Component[]
      }
      state.event = { ...event, components, etag: 'v2' }
      return components[0].properties
        .filter((p) => p.name === 'DTSTART' || p.name === 'RRULE')
        .map((p) => p.value)
    }
    const written = ['20260617T120000', 'FREQ=MONTHLY;BYDAY=3WE']
    expect(await save(1)).toEqual(written)
    const fifteenth = Date.UTC(2026, 6, 15, 12) / 1000
    expect(setEditing).toHaveBeenLastCalledWith({
      mode: 'edit',
      event: 'e1',
      start: fifteenth,
      occurrence: fifteenth,
    })
    expect(start).toHaveValue('2026-07-15')
    const calls = setEditing.mock.calls
    state.editing = calls[calls.length - 1][0]
    view.rerender(
      <I18nProvider i18n={i18n}>
        <EventEditor />
      </I18nProvider>
    )
    fireEvent.change(title(), { target: { value: 'Standup' } })
    expect(await save(2)).toEqual(written)
  })

  it('goes on from the override that governs an occurrence once All events has moved it', async () => {
    // Fridays at 12:00 UTC from 25 September 2026; from 2 October on, an
    // override for this and future occurrences moves them to 14:00 and
    // names them Later. The 9th, drawn at 14:00, moved to 15:00 for All
    // events moves the series and the override an hour: the 9th is then the
    // series' 13:00 occurrence, still governed by the override, now named
    // at 13:00, and a later This event names the 9th's 13:00.
    const event = await stored(true)
    const at = (day: number, hour: number) =>
      Date.UTC(2026, 9, day, hour) / 1000
    const line = (
      name: string,
      value: string,
      range = false
    ): Component['properties'][number] => ({
      name,
      params: range ? { RANGE: ['THISANDFUTURE'] } : {},
      value,
    })
    event.components = [
      {
        name: 'VEVENT',
        properties: [
          line('UID', 'u1'),
          line('SUMMARY', 'Dentist'),
          line('DTSTART', '20260925T120000Z'),
          line('DTEND', '20260925T130000Z'),
          line('RRULE', 'FREQ=WEEKLY'),
        ],
        components: [],
      },
      {
        name: 'VEVENT',
        properties: [
          line('UID', 'u1'),
          line('SUMMARY', 'Later'),
          line('RECURRENCE-ID', '20261002T120000Z', true),
          line('DTSTART', '20261002T140000Z'),
          line('DTEND', '20261002T150000Z'),
        ],
        components: [],
      },
    ]
    state.editing = {
      mode: 'edit',
      event: 'e1',
      start: at(9, 14),
      occurrence: at(9, 12),
      override: at(2, 12),
    }
    const view = show()
    await waitFor(() => expect(title()).toHaveValue('Later'))
    const time = document.querySelector<HTMLInputElement>(
      '[aria-label="Start time"]'
    )!
    fireEvent.change(time, { target: { value: '15:00' } })
    fireEvent.keyDown(time, { key: 'Enter' })
    leave(title())
    fireEvent.click(await screen.findByRole('button', { name: 'All events' }))
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1))
    await act(async () => {})
    const { components } = state.update.mock.calls[0][0] as {
      components: Component[]
    }
    expect(
      components.map((component) =>
        ['RECURRENCE-ID', 'DTSTART', 'SUMMARY'].map(
          (name) => component.properties.find((p) => p.name === name)?.value
        )
      )
    ).toEqual([
      [undefined, '20260925T130000Z', 'Dentist'],
      ['20261002T130000Z', '20261002T150000Z', 'Later'],
    ])
    expect(setEditing).toHaveBeenLastCalledWith({
      mode: 'edit',
      event: 'e1',
      start: at(9, 15),
      occurrence: at(9, 13),
      override: at(2, 13),
    })
    state.event = { ...event, components, etag: 'v2' }
    const calls = setEditing.mock.calls
    state.editing = calls[calls.length - 1][0]
    view.rerender(
      <I18nProvider i18n={i18n}>
        <EventEditor />
      </I18nProvider>
    )
    fireEvent.change(title(), { target: { value: 'Just this once' } })
    leave(title())
    fireEvent.click(await screen.findByRole('button', { name: 'This event' }))
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(2))
    const second = (
      state.update.mock.calls[1][0] as { components: Component[] }
    ).components.find((component) =>
      component.properties.some(
        (p) => p.name === 'SUMMARY' && p.value === 'Just this once'
      )
    )
    expect(
      ['RECURRENCE-ID', 'DTSTART'].map(
        (name) => second?.properties.find((p) => p.name === name)?.value
      )
    ).toEqual(['20261009T130000Z', '20261009T150000Z'])
  })

  it('keeps what is typed while that save is made', async () => {
    // As above: the title typed before the save is answered stays, and the
    // form goes on at July's on the 15th.
    const event = await stored(true)
    const values: Record<string, string> = {
      RRULE: 'FREQ=MONTHLY;BYDAY=2TU',
      DTSTART: '20260609T120000',
      DTEND: '20260609T130000',
    }
    event.components[0].properties = event.components[0].properties.map(
      (item) =>
        item.name in values ? { ...item, value: values[item.name] } : item
    )
    state.editing = {
      mode: 'edit',
      event: 'e1',
      start: Date.UTC(2026, 6, 14, 12) / 1000,
    }
    let answer = () => {}
    state.update = vi.fn().mockImplementation(
      (written: object) =>
        new Promise((resolve) => {
          answer = () =>
            resolve({ event: { ...event, ...written, etag: 'v2' } })
        })
    )
    show()
    await screen.findByLabelText('Title')
    const start = document.getElementById('event-start') as HTMLInputElement
    fireEvent.focus(start)
    fireEvent.change(start, { target: { value: '2026-07-15' } })
    fireEvent.blur(start)
    leave(title())
    fireEvent.click(await screen.findByRole('button', { name: 'All events' }))
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1))
    fireEvent.change(title(), { target: { value: 'Standup' } })
    await act(async () => answer())
    await waitFor(() => expect(start).toHaveValue('2026-07-15'))
    expect(title()).toHaveValue('Standup')
  })

  it('goes on as the one event a series made not to repeat for all its occurrences becomes', async () => {
    // Weekly from Friday 25 September 2026, opened on the second week's and
    // made not to repeat: the event is the first occurrence, which a later
    // change writes alone, there, without asking which occurrences.
    const event = await stored(true)
    state.editing = { mode: 'edit', event: 'e1', start: noon + 7 * 86400 }
    state.update = vi
      .fn()
      .mockImplementation(async (written: { components: Component[] }) => ({
        event: {
          ...event,
          ...written,
          etag: 'v2',
          recurring: written.components[0].properties.some(
            (p) => p.name === 'RRULE'
          ),
        },
      }))
    const view = show()
    await screen.findByLabelText('Title')
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Repeat' }), {
      key: 'ArrowDown',
    })
    fireEvent.keyDown(await screen.findByRole('option', { name: 'Never' }), {
      key: 'Enter',
    })
    leave(title())
    fireEvent.click(await screen.findByRole('button', { name: 'All events' }))
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1))
    await act(async () => {})
    // The editor's query holds what the save answered, as the app's does.
    const answered = (await state.update.mock.results[0].value) as {
      event: unknown
    }
    state.event = answered.event
    const calls = setEditing.mock.calls
    if (calls.length) state.editing = calls[calls.length - 1][0]
    view.rerender(
      <I18nProvider i18n={i18n}>
        <EventEditor />
      </I18nProvider>
    )
    fireEvent.change(title(), { target: { value: 'Standup' } })
    leave(title())
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('button', { name: 'All events' })).toBeNull()
    const dates = (call: number) =>
      (
        state.update.mock.calls[call][0] as { components: Component[] }
      ).components.map((component) =>
        component.properties
          .filter((p) => ['DTSTART', 'RRULE', 'RECURRENCE-ID'].includes(p.name))
          .map((p) => `${p.name} ${p.value}`)
      )
    expect(dates(0)).toEqual([['DTSTART 20260925T120000Z']])
    expect(dates(1)).toEqual(dates(0))
  })

  describe('moved where its rule cannot carry it', () => {
    // The 25th of each month from 25 September 2026, October's set to the
    // 29th: past the 28 days every month has.
    const refusal =
      "This series can't be moved that way. Change its repeat in the editor."
    async function monthly() {
      const event = await stored(true)
      event.components[0].properties = event.components[0].properties.map(
        (item) =>
          item.name === 'RRULE'
            ? { ...item, value: 'FREQ=MONTHLY;BYMONTHDAY=25' }
            : item
      )
      state.editing = {
        mode: 'edit',
        event: 'e1',
        start: Date.UTC(2026, 9, 25, 12) / 1000,
      }
      show()
      await screen.findByLabelText('Title')
      const start = document.getElementById('event-start') as HTMLInputElement
      fireEvent.focus(start)
      fireEvent.change(start, { target: { value: '2026-10-29' } })
      fireEvent.blur(start)
      return start
    }

    it.each([['All events'], [/following/i]])(
      'says so for %s, writes nothing and stays open',
      async (scope) => {
        const start = await monthly()
        leave(title())
        fireEvent.click(await screen.findByRole('button', { name: scope }))
        await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(refusal))
        expect(state.update).not.toHaveBeenCalled()
        expect(state.split).not.toHaveBeenCalled()
        expect(setEditing).not.toHaveBeenCalled()
        expect(start).toHaveValue('2026-10-29')
      }
    )

    it('says so for a copy of every occurrence, and opens none', async () => {
      await monthly()
      fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
      fireEvent.click(await screen.findByRole('button', { name: 'All events' }))
      await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(refusal))
      expect(setEditing).not.toHaveBeenCalled()
    })

    it('says so on closing, and offers to discard the move, staying open', async () => {
      await monthly()
      close()
      fireEvent.click(await screen.findByRole('button', { name: 'All events' }))
      await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(refusal))
      expect(await screen.findByText('Discard draft?')).toBeInTheDocument()
      expect(setEditing).not.toHaveBeenCalledWith(null)
      expect(state.update).not.toHaveBeenCalled()
    })
  })

  it('goes on at the day the form set where an ordinal save moves its series by months', async () => {
    // The fourth Thursday from 28 May 2026; November's, the 26th, set to the
    // 27th, the fourth Friday: the series is the fourth Friday from May's,
    // the 22nd (#301), so November's is the 27th.
    const event = await stored(true)
    const values: Record<string, string> = {
      RRULE: 'FREQ=MONTHLY;BYDAY=4TH',
      DTSTART: '20260528T120000',
      DTEND: '20260528T130000',
    }
    event.components[0].properties = event.components[0].properties.map(
      (item) =>
        item.name in values ? { ...item, value: values[item.name] } : item
    )
    state.editing = {
      mode: 'edit',
      event: 'e1',
      start: Date.UTC(2026, 10, 26, 12) / 1000,
    }
    show()
    await screen.findByLabelText('Title')
    const start = document.getElementById('event-start') as HTMLInputElement
    fireEvent.focus(start)
    fireEvent.change(start, { target: { value: '2026-11-27' } })
    fireEvent.blur(start)
    leave(title())
    fireEvent.click(await screen.findByRole('button', { name: 'All events' }))
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1))
    await act(async () => {})
    const next = Date.UTC(2026, 10, 27, 12) / 1000
    expect(setEditing).toHaveBeenLastCalledWith({
      mode: 'edit',
      event: 'e1',
      start: next,
      occurrence: next,
    })
    expect(start).toHaveValue('2026-11-27')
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
// reads 02:30 that day: the server places a date written then after the
// gap, at 03:30 in summer time, as it places the series' own occurrence.
// London's 01:00 to 02:00 comes round twice on 27 October 2024, and the
// server takes the first, in summer time.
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

  /**
   * The stored series, opened on the occurrence at `opens`, with the
   * reading the listing gives it where `reading` is given.
   */
  function series(components: Component[], opens: number, reading?: string) {
    state.event = {
      id: 'e1',
      calendar: 'c1',
      etag: 'v1',
      recurring: true,
      summary: 'Night shift',
      updated: 1,
      components,
    }
    state.editing = { mode: 'edit', event: 'e1', start: opens, reading }
  }

  // The 10th's occurrence of a New York series at 02:30 as the server lists
  // it, after the gap with its reading, and as the editor goes on to one it
  // saved there, with none, to be read from the series.
  const TENTH = [
    ['with its reading', '2024-03-10T07:30:00Z', '20240310T023000'],
    ['with none, after a save', '2024-03-10T07:30:00Z', undefined],
  ] as const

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

  it.each(
    TENTH.flatMap(
      ([listed, opens, reading]) =>
        [
          [
            '03:30',
            listed,
            opens,
            reading,
            '20240310T033000',
            '20240312T033000',
          ],
          [
            '02:45',
            listed,
            opens,
            reading,
            '20240310T024500',
            '20240312T024500',
          ],
        ] as const
    )
  )(
    'moves the dates after a cut at an occurrence the clocks skip by as far as its time of day moved, to %s, opened %s',
    async (time, _, opens, reading, start, excluded) => {
      // The 10th's occurrence, which the editor opens at the series' 02:30:
      // moved to 03:30 the series goes an hour on, and to 02:45, a reading
      // the clocks skip as well, a quarter of an hour, and the 12th's
      // exclusion with it.
      series(
        [
          daily(
            YORK,
            '20240301T023000',
            '20240301T033000',
            tzid(YORK, 'EXDATE', '20240312T023000')
          ),
        ],
        at(opens),
        reading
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
      // Daily at 00:30: the server places the 10th's occurrence after the
      // gap, at 01:30 that day.
      ['20240301T003000', '20240301T013000', '20240312T003000'],
      ['2024-03-10T05:30:00Z', '20240310T003000'],
      ['00:45', '20240310T004500', '20240312T004500'],
    ],
    [
      'Dhaka, whose clocks went from 23:00 to midnight on 19 June 2009',
      'Asia/Dhaka',
      // Daily at 23:30: the server places the 19th's occurrence at 00:30
      // on the 20th, the day after its reading.
      ['20090615T233000', '20090616T003000', '20090621T233000'],
      ['2009-06-19T17:30:00Z', '20090619T233000'],
      ['23:45', '20090619T234500', '20090621T234500'],
    ],
    [
      'Dhaka, read from the series',
      'Asia/Dhaka',
      ['20090615T233000', '20090616T003000', '20090621T233000'],
      ['2009-06-19T17:30:00Z', undefined],
      ['23:45', '20090619T234500', '20090621T234500'],
    ],
  ] as const)(
    'opens and cuts an occurrence by its reading in %s',
    async (
      _,
      zone,
      [first, end, exclusion],
      [opens, reading],
      [time, start, excluded]
    ) => {
      // Opened at the series' reading on the occurrence's own day, and moved
      // a quarter of an hour on from there: the series goes a quarter of an
      // hour on, and its exclusion two days later with it.
      series(
        [daily(zone, first, end, tzid(zone, 'EXDATE', exclusion))],
        at(opens),
        reading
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

  it.each(
    TENTH.flatMap(
      ([listed, opens, reading]) =>
        [
          ['All events', listed, opens, reading, '20240301T023000'],
          [/following/i, listed, opens, reading, '20240310T023000'],
        ] as const
    )
  )(
    "opens a later occurrence the clocks skip at the series' reading, and saving only its title leaves the series there (%s, opened %s)",
    async (scope, _, opens, reading, start) => {
      // The 10th's occurrence opens at 02:30, as the series writes it.
      series([nightly()], at(opens), reading)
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

  it.each([
    ['with its reading', '2024-03-10T07:00:00Z', '20240310T020000'],
    ['with none, after a save', '2024-03-10T07:00:00Z', undefined],
  ])(
    "opens a later occurrence whose start and end the clocks both skip at the series' readings, opened %s",
    async (_, opens, reading) => {
      // Daily from 02:00 to 02:45, both readings the 10th skips: its
      // occurrence opens at 02:00 to 02:45, and the series goes on so from
      // it.
      series(
        [daily(YORK, '20240301T020000', '20240301T024500')],
        at(opens),
        reading
      )
      await saved(
        () =>
          fireEvent.change(title(), {
            target: { value: 'Night shift, late' },
          }),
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
    }
  )

  it.each(TENTH)(
    "copies a later occurrence the clocks skip at the series' reading, opened %s",
    async (_, opens, reading) => {
      // 02:30 that day names 07:30Z, as 03:30 does, so the hour the
      // occurrence lasts ends at 04:30.
      series([nightly()], at(opens), reading)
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
            finishTime: 270,
          }),
        })
      )
    }
  )

  it.each(TENTH)(
    'moves a series from the reading a later occurrence the clocks skip opens at, opened %s',
    async (_, opens, reading) => {
      // The 10th's occurrence, opened at 02:30 and moved to 03:30: the
      // series goes an hour on, and the 12th's exclusion with it.
      series([nightly()], at(opens), reading)
      expect(await saved(typed('03:30'))).toEqual({
        start: [['20240301T033000', YORK]],
        excluded: [['20240312T033000', YORK]],
        added: [],
        occurrence: [],
        late: [],
      })
    }
  )

  it('opens a date listed at another time the clocks skip at the reading the listing gives it, and moves the series from there', async () => {
    // Daily at 09:00 from 1 March, with 02:30 on the 10th listed, which the
    // server lists after the gap, at 03:30 in summer time: the series' own
    // time of day does not find its reading, which the listing gives. Typed
    // to 03:30, the series goes an hour on from it.
    series(
      [
        daily(
          YORK,
          '20240301T090000',
          '20240301T100000',
          tzid(YORK, 'RDATE', '20240310T023000')
        ),
      ],
      at('2024-03-10T07:30:00Z'),
      '20240310T023000'
    )
    const written = await saved(() => {
      expect(document.querySelector('[aria-label="Start time"]')).toHaveValue(
        '02:30'
      )
      typed('03:30')()
    })
    expect(written.start).toEqual([['20240301T100000', YORK]])
  })

  it.each(TENTH)(
    "opens and moves a floating series by its readings in the user's zone, opened %s",
    async (_, opens, reading) => {
      // Floating daily at 02:30, read in New York, the user's zone: on the
      // 10th 01:45 is added and moved to 01:50 until 04:00, and the 12th's
      // excluded. The 10th's occurrence opens at 02:30, and moved to 03:30
      // each date goes an hour on its clock with the series, floating
      // still, those landing on readings the 10th skips written at those
      // readings.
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
        at(opens),
        reading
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
    }
  )

  it('takes the dates along when a series at 01:30 on the day the clocks skip to 03:00 is typed to 02:30 there', async () => {
    // Daily from 01:30 on the 10th, with the 12th's excluded. 02:30 that
    // day names the instant 03:30 does, but the series is at 02:30 from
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
    // The override lasts an hour, from 02:50, which names 07:50Z as 03:50
    // does, to 04:50, and keeps it.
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
        override(YORK, '20240310T024500', '20240310T025000', '20240310T045000'),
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

  it.each(
    TENTH.flatMap(
      ([listed, opens, reading]) =>
        [
          [
            'moved to 03:30',
            listed,
            opens,
            reading,
            typed('03:30'),
            YORK,
            '20240310T033000',
            '20240312T033000',
          ],
          [
            'moved to Phoenix',
            listed,
            opens,
            reading,
            zoned('America/Phoenix'),
            'America/Phoenix',
            '20240310T023000',
            '20240312T053000',
          ],
        ] as const
    )
  )(
    'moves a series written at a time the clocks skip from that reading when %s on its first occurrence, opened %s',
    async (_, __, opens, reading, change, zone, start, excluded) => {
      // Daily from 02:30 on the 10th, with the 12th's excluded.
      series(
        [
          daily(
            YORK,
            '20240310T023000',
            '20240310T033000',
            tzid(YORK, 'EXDATE', '20240312T023000')
          ),
        ],
        at(opens),
        reading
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
    // New York too. Each lands where it did before readings were kept: a
    // reading the clocks read twice names the instant the server places it
    // at, and the others move by their instants. The two added, which named
    // one instant before, are left as they were, both written (#367).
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
      excluded: [['20241027T003000Z', null]],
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

  it.each([
    [
      'Start time zone',
      [
        ['20241027T013000', 'Europe/Paris'],
        ['20241027T023000', 'Europe/Paris'],
      ],
    ],
    [
      'End time zone',
      [
        ['20241027T013000', 'Europe/London'],
        ['20241027T013000Z', null],
      ],
    ],
  ])(
    'moves an occurrence ending at the second 01:30 into another zone with the hour it lasts, by its %s',
    async (picker, written) => {
      // London's 01:00 to 02:00 comes round twice on 27 October 2024: the
      // 27th's occurrence of a daily 01:30 to 02:30 runs from the first
      // 01:30 to the second. Moved to Paris, which reads 01:30 once that
      // day, it ends an hour after 01:30 there, at 02:30; its end alone
      // moved there ends at 02:30 there, which Paris reads twice, at the
      // second.
      const PARIS = 'Europe/Paris'
      series(
        [daily(LONDON, '20241020T013000', '20241020T023000')],
        at('2024-10-27T00:30:00Z')
      )
      show()
      await waitFor(() => expect(title()).toHaveValue('Night shift'))
      fireEvent.click(screen.getByRole('combobox', { name: picker }))
      fireEvent.change(await screen.findByPlaceholderText('Search time zone'), {
        target: { value: 'Paris' },
      })
      const listed = await within(
        screen.getByRole('dialog', { name: picker })
      ).findByText(PARIS)
      fireEvent.click(listed.closest('[cmdk-item]')!)
      await waitFor(() =>
        expect(screen.queryByPlaceholderText('Search time zone')).toBeNull()
      )
      leave(title())
      fireEvent.click(await screen.findByRole('button', { name: 'This event' }))
      await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1))
      const { components } = state.update.mock.calls[0][0] as {
        components: Component[]
      }
      const moved = components.find((item) =>
        item.properties.some((p) => p.name === 'RECURRENCE-ID')
      )!
      expect(
        moved.properties
          .filter((p) => p.name === 'DTSTART' || p.name === 'DTEND')
          .map((p) => [p.value, p.params.TZID?.[0] ?? null])
      ).toEqual(written)
    }
  )

  it('stays on a date listed at the second 01:30 saved there with "This event"', async () => {
    // The 27th's second 01:30, 01:30Z, listed beside a daily 01:30, whose
    // own 27th is the first, 00:30Z: saved alone, it has not moved.
    series(
      [
        daily(
          LONDON,
          '20241020T013000',
          '20241020T023000',
          plain('RDATE', '20241027T013000Z')
        ),
      ],
      at('2024-10-27T01:30:00Z')
    )
    show()
    await waitFor(() => expect(title()).toHaveValue('Night shift'))
    fireEvent.change(title(), { target: { value: 'Night shift, late' } })
    leave(title())
    fireEvent.click(await screen.findByRole('button', { name: 'This event' }))
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1))
    // Let the save's answer settle, after which the editor would go on.
    await act(async () => {})
    expect(setEditing).not.toHaveBeenCalled()
    const { components } = state.update.mock.calls[0][0] as {
      components: Component[]
    }
    const value = (name: string) =>
      components[1].properties.find((p) => p.name === name)?.value
    expect([value('RECURRENCE-ID'), value('DTSTART')]).toEqual([
      '20241027T013000Z',
      '20241027T013000Z',
    ])
  })

  it('goes on as the new series "This and following" begins at the second 01:30, there', async () => {
    const second = at('2024-10-27T01:30:00Z')
    series(
      [
        daily(
          LONDON,
          '20241020T013000',
          '20241020T023000',
          plain('RDATE', '20241027T013000Z')
        ),
      ],
      second
    )
    show()
    await waitFor(() => expect(title()).toHaveValue('Night shift'))
    fireEvent.change(title(), { target: { value: 'Night shift, late' } })
    leave(title())
    fireEvent.click(await screen.findByRole('button', { name: /following/i }))
    await waitFor(() => expect(setEditing).toHaveBeenCalled())
    expect(setEditing.mock.calls[0][0]).toEqual({
      mode: 'edit',
      event: 'e7',
      start: second,
      occurrence: second,
    })
  })

  it.each([
    ['1994-12-31', '19941231'],
    ['1995-01-01', '19950101'],
  ])(
    'deletes the all-day occurrence the listing dates %s, whose start the next day shares',
    async (date, excluded) => {
      // Kiritimati skipped 31 December 1994 whole: that day's midnight and
      // 1 January's name one instant, and only the date the listing gives
      // tells which occurrence of a daily series was opened.
      const whole = (name: string, value: string) => ({
        name,
        params: { VALUE: ['DATE'] },
        value,
      })
      series(
        [
          {
            name: 'VEVENT',
            properties: [
              plain('UID', 'uid-1@mochi'),
              plain('SUMMARY', 'Night shift'),
              whole('DTSTART', '19941229'),
              whole('DTEND', '19941230'),
              plain('RRULE', 'FREQ=DAILY'),
            ],
            components: [],
          },
        ],
        at('1994-12-31T10:00:00Z'),
        date
      )
      show()
      await waitFor(() => expect(title()).toHaveValue('Night shift'))
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
      fireEvent.click(await screen.findByRole('button', { name: 'This event' }))
      await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1))
      const { components } = state.update.mock.calls[0][0] as {
        components: Component[]
      }
      expect(
        components[0].properties
          .filter((p) => p.name === 'EXDATE')
          .map((p) => p.value)
      ).toEqual([excluded])
    }
  )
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
