// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { i18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import type { EventDraft } from '@/lib/ical'
import { editor } from './editor-part'
import { EventEditor } from './event-editor'

// The editor loads apart from its panel; loaded once here, so each test's
// panel has it at once, as a settled page's does.
beforeAll(() => editor.load(), 60_000)

const { setEditing, noon, state, api } = vi.hoisted(() => ({
  setEditing: vi.fn(),
  noon: Date.UTC(2026, 8, 25, 12) / 1000,
  // What the editor is open on, and what the server answers its open with:
  // the stored event and the form it reads the occurrence into. Set before
  // rendering, so each stays one object for the render's life.
  state: {
    editing: null as unknown,
    opened: undefined as unknown,
    opening: null as unknown,
    // Whether the answer given stands in for the one being read
    // (placeholderData), the last one asked for.
    placeholder: false,
    // Whether the event is being read again (isFetching).
    fetching: false,
    save: vi.fn(),
    preferences: { hours: { start: 8, finish: 17 }, duration: 60 },
  },
  api: { open: vi.fn() },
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
  useEventOpenQuery: (request: unknown) => {
    state.opening = request
    return {
      data: state.opened,
      isLoading: false,
      isPlaceholderData: state.placeholder,
      isFetching: state.fetching,
      refetch: vi.fn(),
    }
  },
  useEventQuery: () => ({ data: undefined }),
  useSaveEventMutation: () => ({ mutateAsync: state.save, isPending: false }),
  useCreateEventMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateEventMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteEventMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

vi.mock('@/api/events', () => ({ eventsApi: api }))

function show() {
  return render(
    <I18nProvider i18n={i18n}>
      <EventEditor />
    </I18nProvider>
  )
}

// The editor again, on what it was last told to open.
function reopen(view: ReturnType<typeof show>) {
  const calls = setEditing.mock.calls
  state.editing = calls[calls.length - 1][0]
  view.rerender(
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

/** A form as the server reads one: 12:00 to 13:00 UTC on 25 September 2026. */
function form(overrides: Partial<EventDraft> = {}): EventDraft {
  return {
    title: 'Dentist',
    calendar: 'c1',
    allday: false,
    start: '2026-09-25',
    startTime: 12 * 60,
    finish: '2026-09-25',
    finishTime: 13 * 60,
    zone: { start: 'UTC', finish: 'UTC' },
    location: '',
    colour: '',
    url: '',
    tentative: false,
    description: '',
    original: '',
    repeat: {
      frequency: 'never',
      interval: 1,
      weekdays: [],
      ending: 'never',
      until: '',
      count: 10,
      rule: '',
    },
    reminders: [],
    ...overrides,
  }
}

const weekly = { ...form().repeat, frequency: 'weekly' as const }

// The stored event an edit opens on, a one-time Dentist or a weekly series,
// and the form the server reads it into.
function stored(
  recurring = false,
  draft = form(recurring ? { repeat: weekly } : {})
) {
  const event = {
    id: 'e1',
    calendar: 'c1',
    etag: 'v1',
    recurring,
    summary: 'Dentist',
    updated: 1,
    components: [],
  }
  state.opened = { event, draft }
  state.editing = { mode: 'edit', event: 'e1', start: noon }
  return event
}

// A stored all-day event over `first` to `last`, which has no times.
function whole(first: string, last: string) {
  stored(
    false,
    form({
      allday: true,
      start: first,
      finish: last,
      startTime: 0,
      finishTime: 0,
    })
  )
  state.editing = {
    mode: 'edit',
    event: 'e1',
    start: Date.parse(`${first}T00:00:00Z`) / 1000,
  }
}

/** The request the last save sent. */
const sent = () =>
  state.save.mock.calls[state.save.mock.calls.length - 1][0] as {
    event?: string
    etag?: string
    calendar?: string
    draft: EventDraft
    scope?: string
    occurrence?: number
    given?: string
    governing?: { override: number; start: number }
    timezone: string
  }

// Turns all day off and saves, giving the times the save sent.
async function untimed() {
  await screen.findByLabelText('Title')
  fireEvent.click(screen.getByLabelText('All day'))
  leave(title())
  await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
  const { draft } = sent()
  return [
    draft.allday,
    draft.start,
    draft.startTime,
    draft.finish,
    draft.finishTime,
  ]
}

/** A refusal as the server answers one, with the label it names. */
function refused(status: number, label?: string) {
  return Object.assign(new Error('refused'), {
    status,
    data: { error: 'refused', ...(label ? { label } : {}) },
  })
}

const refusal =
  "This series can't be moved that way. Change its repeat in the editor."

beforeEach(() => {
  setEditing.mockClear()
  toasts.success.mockClear()
  toasts.error.mockClear()
  state.editing = null
  state.opened = undefined
  state.opening = null
  state.placeholder = false
  state.fetching = false
  state.preferences = { hours: { start: 8, finish: 17 }, duration: 60 }
  state.save = vi
    .fn()
    .mockImplementation(async (request: { event?: string }) => ({
      event: request.event
        ? {
            ...(state.opened as { event: object }).event,
            etag: 'v2',
          }
        : { id: 'e9', etag: 'n1' },
    }))
  api.open.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('EventEditor making an event', () => {
  it('opens in a side panel with Create, and no Copy or Delete', () => {
    show()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: 'New event' })
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Create' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    // A new event is read from nothing.
    expect(state.opening).toBeNull()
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
    expect(state.save).not.toHaveBeenCalled()
  })

  it('creates the event with Create, from the form, naming no event, then closes', async () => {
    show()
    fireEvent.change(title(), { target: { value: 'Dentist' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(setEditing).toHaveBeenCalledWith(null))
    expect(setEditing).not.toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'edit' })
    )
    expect(sent()).toEqual({
      calendar: 'c1',
      draft: expect.objectContaining({ title: 'Dentist', calendar: 'c1' }),
      timezone: expect.any(String),
    })
    expect(toasts.success).toHaveBeenCalledWith('Event created')
  })

  it('says why a create failed, and stays open', async () => {
    state.save = vi.fn().mockRejectedValue(new Error('offline'))
    show()
    fireEvent.change(title(), { target: { value: 'Dentist' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith('offline'))
    expect(setEditing).not.toHaveBeenCalled()
  })

  it('creates on Enter in the title, refusing one with no title and saying so', () => {
    show()
    expect(screen.queryByTestId('untitled')).toBeNull()
    fireEvent.keyDown(title(), { key: 'Enter' })
    expect(screen.getByTestId('untitled')).toBeInTheDocument()
    expect(state.save).not.toHaveBeenCalled()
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

describe('EventEditor opening an event', () => {
  // An event opened to read takes the focus on its panel, not in a field, so
  // a phone's keyboard does not come up over it.
  it('focuses the panel, not its title', async () => {
    // Opened from the page, as a click on the event leaves the focus there;
    // with none, the panel's focus trap would take it whatever opening did.
    const opener = document.createElement('button')
    document.body.append(opener)
    opener.focus()
    try {
      stored()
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

  it('asks the server for the occurrence open, as the listing names it', () => {
    stored(true)
    state.editing = {
      mode: 'edit',
      event: 'e1',
      start: noon + 3600,
      occurrence: noon,
      reading: '20260925T120000',
      override: noon - 7 * 86400,
    }
    show()
    expect(state.opening).toEqual({
      event: 'e1',
      occurrence: noon,
      given: '20260925T120000',
      governing: { override: noon - 7 * 86400, start: noon + 3600 },
      timezone: expect.any(String),
    })
  })

  it('names the occurrence by where it is listed when the listing gives no other', () => {
    stored()
    show()
    expect(state.opening).toEqual({
      event: 'e1',
      occurrence: noon,
      timezone: expect.any(String),
    })
  })

  it('opens on the form the server reads, its colour named as the event names it', async () => {
    stored(false, form({ colour: 'Turquoise', location: 'Surgery' }))
    show()
    expect(
      await screen.findByRole('textbox', { name: 'Colour value' })
    ).toHaveValue('Turquoise')
    expect(screen.getByLabelText('Location')).toHaveValue('Surgery')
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
    stored()
    show()
    fireEvent.change(title(), { target: { value: 'Dentist, moved' } })
    expect(router.block!(away)).toBe(false)
  })
})

describe('EventEditor saving a one-time event', () => {
  it('opens titled with the event, Copy and Delete in its header', async () => {
    stored()
    show()
    expect(screen.getByRole('heading', { name: 'Dentist' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Create' })).toBeNull()
  })

  it('saves the form once typing rests for a second, against the etag it read', async () => {
    vi.useFakeTimers()
    stored()
    show()
    fireEvent.change(title(), { target: { value: 'Dentist, moved' } })
    act(() => vi.advanceTimersByTime(900))
    expect(state.save).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(100))
    expect(state.save).toHaveBeenCalledTimes(1)
    expect(sent()).toEqual({
      event: 'e1',
      etag: 'v1',
      calendar: 'c1',
      draft: { ...form(), title: 'Dentist, moved' },
      scope: 'all',
      occurrence: noon,
      timezone: expect.any(String),
    })
  })

  it('saves a field when it is left for another place in the panel', async () => {
    stored()
    show()
    fireEvent.change(title(), { target: { value: 'Dentist, moved' } })
    leave(title())
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
  })

  it("does not save when focus goes into a field's picker outside the panel", async () => {
    stored()
    show()
    const outside = document.createElement('button')
    document.body.appendChild(outside)
    fireEvent.change(title(), { target: { value: 'Dentist, moved' } })
    fireEvent.focusOut(title(), { relatedTarget: outside })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(state.save).not.toHaveBeenCalled()
    outside.remove()
  })

  it('saves the next change against the etag the last save came back with', async () => {
    stored()
    show()
    fireEvent.change(title(), { target: { value: 'Dentist, moved' } })
    leave(title())
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
    fireEvent.change(title(), { target: { value: 'Dentist, moved again' } })
    leave(title())
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(2))
    expect(sent()).toMatchObject({ etag: 'v2' })
  })

  it('saves into the calendar the form names', async () => {
    stored(false, form({ calendar: 'c2' }))
    show()
    fireEvent.change(title(), { target: { value: 'Dentist, moved' } })
    leave(title())
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
    expect(sent().calendar).toBe('c2')
  })

  it('saves what was typed on closing, then closes', async () => {
    stored()
    show()
    fireEvent.change(title(), { target: { value: 'Dentist, moved' } })
    close()
    await waitFor(() => expect(setEditing).toHaveBeenCalledWith(null))
    expect(state.save).toHaveBeenCalledTimes(1)
  })

  it('writes nothing more over an event changed elsewhere until it is read again', async () => {
    stored()
    state.save = vi.fn().mockRejectedValue(refused(412))
    show()
    fireEvent.change(title(), { target: { value: 'Dentist, moved' } })
    leave(title())
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
    expect(toasts.error).toHaveBeenCalledWith(
      'This event changed somewhere else.',
      expect.objectContaining({ action: expect.anything() })
    )
    fireEvent.change(title(), { target: { value: 'Dentist, moved again' } })
    leave(title())
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(state.save).toHaveBeenCalledTimes(1)
  })

  it('says why any other save failed', async () => {
    stored()
    state.save = vi.fn().mockRejectedValue(new Error('offline'))
    show()
    fireEvent.change(title(), { target: { value: 'Dentist, moved' } })
    leave(title())
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith('offline'))
    expect(setEditing).not.toHaveBeenCalled()
  })

  it('closes untouched without saving', async () => {
    stored()
    show()
    close()
    expect(setEditing).toHaveBeenCalledWith(null)
    expect(state.save).not.toHaveBeenCalled()
  })

  it('saves nothing without a title, says so, and asks before closing drops it', async () => {
    stored()
    show()
    fireEvent.change(title(), { target: { value: ' ' } })
    leave(title())
    expect(screen.getByTestId('untitled')).toBeInTheDocument()
    close()
    expect(screen.getByText('Discard draft?')).toBeInTheDocument()
    expect(state.save).not.toHaveBeenCalled()
  })

  it('goes on at the occurrence where the save puts it', async () => {
    stored()
    const later = noon + 86400
    state.save = vi.fn().mockResolvedValue({
      event: { ...(state.opened as { event: object }).event, etag: 'v2' },
      start: later,
      occurrence: later,
    })
    show()
    const start = document.getElementById('event-start') as HTMLInputElement
    fireEvent.focus(start)
    fireEvent.change(start, { target: { value: '2026-09-26' } })
    fireEvent.blur(start)
    leave(title())
    await waitFor(() =>
      expect(setEditing).toHaveBeenCalledWith({
        mode: 'edit',
        event: 'e1',
        start: later,
        occurrence: later,
      })
    )
  })
})

describe('EventEditor following a save', () => {
  it('takes nothing from the answer standing in while the occurrence a save moved it to is read', async () => {
    stored()
    const later = noon + 86400
    state.save = vi.fn().mockResolvedValue({
      event: { ...(state.opened as { event: object }).event, etag: 'v2' },
      start: later,
      occurrence: later,
    })
    const view = show()
    const start = () => document.getElementById('event-start') as HTMLInputElement
    fireEvent.focus(start())
    fireEvent.change(start(), { target: { value: '2026-09-26' } })
    fireEvent.blur(start())
    leave(title())
    await waitFor(() => expect(setEditing).toHaveBeenCalled())
    // The answer from before the save stands in for the new occurrence's.
    state.placeholder = true
    reopen(view)
    expect(start().value).toBe('2026-09-26')
    fireEvent.change(title(), { target: { value: 'Dentist, moved' } })
    leave(title())
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(2))
    expect(sent()).toMatchObject({ etag: 'v2' })
    expect(sent().draft.start).toBe('2026-09-26')
  })

  it('takes nothing from an answer held from before the save while the event is read again', async () => {
    stored()
    const later = noon + 86400
    state.save = vi.fn().mockResolvedValue({
      event: { ...(state.opened as { event: object }).event, etag: 'v2' },
      start: later,
      occurrence: later,
    })
    const view = show()
    const start = () => document.getElementById('event-start') as HTMLInputElement
    fireEvent.focus(start())
    fireEvent.change(start(), { target: { value: '2026-09-26' } })
    fireEvent.blur(start())
    leave(title())
    await waitFor(() => expect(setEditing).toHaveBeenCalled())
    // The occurrence's own answer from before the save, held while the event
    // is read again.
    state.fetching = true
    reopen(view)
    expect(start().value).toBe('2026-09-26')
    fireEvent.change(title(), { target: { value: 'Dentist, moved' } })
    leave(title())
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(2))
    expect(sent()).toMatchObject({ etag: 'v2' })
  })
})

describe('EventEditor turning all day off', () => {
  it('starts on another day at the working hours, for the default length', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-15T14:37:00Z'))
    whole('2026-09-21', '2026-09-21')
    show()
    expect(await untimed()).toEqual([
      false,
      '2026-09-21',
      8 * 60,
      '2026-09-21',
      9 * 60,
    ])
  })

  it('starts today at the next whole hour, as a new event does', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-21T14:37:00Z'))
    whole('2026-09-21', '2026-09-21')
    show()
    expect(await untimed()).toEqual([
      false,
      '2026-09-21',
      15 * 60,
      '2026-09-21',
      16 * 60,
    ])
  })

  it('keeps the days of an event across several, ending the default length after the start on the last', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-15T14:37:00Z'))
    whole('2026-09-21', '2026-09-23')
    show()
    expect(await untimed()).toEqual([
      false,
      '2026-09-21',
      8 * 60,
      '2026-09-23',
      9 * 60,
    ])
  })

  it('reads the working hours and the default length from the preferences', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-15T14:37:00Z'))
    state.preferences = { hours: { start: 9, finish: 17 }, duration: 30 }
    whole('2026-09-21', '2026-09-21')
    show()
    expect(await untimed()).toEqual([
      false,
      '2026-09-21',
      9 * 60,
      '2026-09-21',
      9 * 60 + 30,
    ])
  })

  it('gives back the times and zones a timed event had when all day goes on and off again', async () => {
    stored(false, form({ zone: { start: 'Asia/Tokyo', finish: 'Asia/Tokyo' } }))
    show()
    await screen.findByLabelText('Title')
    fireEvent.click(screen.getByLabelText('All day'))
    leave(title())
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByLabelText('All day'))
    leave(title())
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(2))
    expect(sent().draft).toMatchObject({
      allday: false,
      start: '2026-09-25',
      startTime: 12 * 60,
      finishTime: 13 * 60,
      zone: { start: 'Asia/Tokyo', finish: 'Asia/Tokyo' },
    })
  })
})

describe('EventEditor saving a series', () => {
  it('saves nothing as it is typed, and asks which occurrences when the field is left', async () => {
    vi.useFakeTimers()
    stored(true)
    show()
    fireEvent.change(title(), { target: { value: 'Standup' } })
    act(() => vi.advanceTimersByTime(2000))
    expect(screen.queryByRole('button', { name: 'All events' })).toBeNull()
    vi.useRealTimers()
    leave(title())
    fireEvent.click(await screen.findByRole('button', { name: 'All events' }))
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
    expect(sent()).toMatchObject({ scope: 'all', occurrence: noon })
    expect(setEditing).not.toHaveBeenCalled()
  })

  it.each([
    ['This event', 'one'],
    ['This and following', 'following'],
  ])('sends the scope "%s" chose', async (name, scope) => {
    stored(true)
    show()
    fireEvent.change(title(), { target: { value: 'Standup' } })
    leave(title())
    fireEvent.click(await screen.findByRole('button', { name }))
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
    expect(sent().scope).toBe(scope)
  })

  it('sends the occurrence open as the listing names it, with the reading it gives and the override governing it', async () => {
    stored(true)
    state.editing = {
      mode: 'edit',
      event: 'e1',
      start: noon + 3600,
      occurrence: noon,
      reading: '20260925T120000',
      override: noon - 7 * 86400,
    }
    show()
    fireEvent.change(await screen.findByLabelText('Title'), {
      target: { value: 'Standup' },
    })
    leave(title())
    fireEvent.click(await screen.findByRole('button', { name: 'All events' }))
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
    expect(sent()).toMatchObject({
      occurrence: noon,
      given: '20260925T120000',
      governing: { override: noon - 7 * 86400, start: noon + 3600 },
    })
  })

  it('asks on closing, saves, and then closes', async () => {
    stored(true)
    show()
    fireEvent.change(title(), { target: { value: 'Standup' } })
    close()
    fireEvent.click(await screen.findByRole('button', { name: 'All events' }))
    await waitFor(() => expect(setEditing).toHaveBeenCalledWith(null))
    expect(state.save).toHaveBeenCalledTimes(1)
  })

  it('stays open with the change when the question is dismissed', async () => {
    stored(true)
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

  it('goes on at the occurrence the save puts it, as the occurrence of its series it is there, under the override governing it', async () => {
    const event = stored(true)
    const later = noon + 3600
    state.save = vi.fn().mockResolvedValue({
      event: { ...event, etag: 'v2' },
      start: later,
      occurrence: noon,
      override: noon - 7 * 86400,
    })
    show()
    fireEvent.change(title(), { target: { value: 'Standup' } })
    leave(title())
    fireEvent.click(await screen.findByRole('button', { name: 'All events' }))
    await waitFor(() =>
      expect(setEditing).toHaveBeenCalledWith({
        mode: 'edit',
        event: 'e1',
        start: later,
        occurrence: noon,
        override: noon - 7 * 86400,
      })
    )
  })

  it('stays on the occurrence when the save leaves it where it is listed', async () => {
    const event = stored(true)
    state.save = vi.fn().mockResolvedValue({
      event: { ...event, etag: 'v2' },
      start: noon,
      occurrence: noon,
    })
    show()
    fireEvent.change(title(), { target: { value: 'Standup' } })
    leave(title())
    fireEvent.click(await screen.findByRole('button', { name: 'All events' }))
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
    await act(async () => {})
    expect(setEditing).not.toHaveBeenCalled()
  })

  it('goes on with the form the save answers, keeping what is typed while the save is made', async () => {
    // The second Tuesday from 9 June 2026, July's set to Wednesday the 15th:
    // the series goes to the third Wednesday, and its rule with it.
    const event = stored(
      true,
      form({
        start: '2026-07-14',
        finish: '2026-07-14',
        repeat: {
          ...weekly,
          frequency: 'monthly',
          rule: 'FREQ=MONTHLY;BYDAY=2TU',
        },
      })
    )
    let answer = () => {}
    state.save = vi.fn().mockImplementation(
      (request: { draft: EventDraft }) =>
        new Promise((resolve) => {
          answer = () =>
            resolve({
              event: { ...event, etag: 'v2' },
              draft: {
                ...request.draft,
                repeat: {
                  ...request.draft.repeat,
                  rule: 'FREQ=MONTHLY;BYDAY=3WE',
                },
              },
            })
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
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
    fireEvent.change(title(), { target: { value: 'Standup' } })
    await act(async () => answer())
    expect(start).toHaveValue('2026-07-15')
    expect(title()).toHaveValue('Standup')
    expect(screen.getByTestId('kept-rule')).toHaveTextContent(
      'Every month, on the third Wednesday'
    )
    // The form as answered is what the next save is told apart from.
    leave(title())
    fireEvent.click(await screen.findByRole('button', { name: 'All events' }))
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(2))
    expect(sent().draft).toMatchObject({
      title: 'Standup',
      repeat: { rule: 'FREQ=MONTHLY;BYDAY=3WE' },
    })
  })

  it('goes on as the new series a change to this and the following occurrences makes', async () => {
    const event = stored(true)
    const week = noon + 7 * 86400
    state.editing = { mode: 'edit', event: 'e1', start: week }
    state.save = vi.fn().mockResolvedValue({
      event: { ...event, etag: 'v2' },
      following: { ...event, id: 'e7', etag: 'n1' },
      start: week,
    })
    show()
    fireEvent.change(title(), { target: { value: 'Standup' } })
    leave(title())
    fireEvent.click(await screen.findByRole('button', { name: /following/i }))
    await waitFor(() =>
      expect(setEditing).toHaveBeenCalledWith({
        mode: 'edit',
        event: 'e7',
        start: week,
        occurrence: week,
      })
    )
  })

  it('saves the new series at once over its own etag, with the form the save read it into', async () => {
    const event = stored(true)
    const week = noon + 7 * 86400
    state.editing = { mode: 'edit', event: 'e1', start: week }
    state.save = vi.fn().mockResolvedValue({
      event: { ...event, etag: 'v2' },
      following: { ...event, id: 'e7', etag: 'n1' },
      start: week,
      occurrence: week,
      draft: form({ repeat: { ...weekly, ending: 'count', count: 3 } }),
    })
    const view = show()
    fireEvent.change(title(), { target: { value: 'Standup' } })
    leave(title())
    fireEvent.click(await screen.findByRole('button', { name: /following/i }))
    await waitFor(() => expect(setEditing).toHaveBeenCalled())
    // The new series has not been read yet.
    state.opened = undefined
    reopen(view)
    fireEvent.change(title(), { target: { value: 'Standup, moved' } })
    leave(title())
    fireEvent.click(await screen.findByRole('button', { name: 'All events' }))
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(2))
    expect(sent()).toMatchObject({ event: 'e7', etag: 'n1' })
    expect(sent().draft).toMatchObject({
      title: 'Standup, moved',
      repeat: { ending: 'count', count: 3 },
    })
  })

  it('saves nothing as the new series is typed into before its form is read, as a series', async () => {
    const event = stored(true)
    const week = noon + 7 * 86400
    state.editing = { mode: 'edit', event: 'e1', start: week }
    state.save = vi.fn().mockResolvedValue({
      event: { ...event, etag: 'v2' },
      following: { ...event, id: 'e7', etag: 'n1' },
      start: week,
      occurrence: week,
      draft: form({ repeat: weekly }),
    })
    const view = show()
    fireEvent.change(title(), { target: { value: 'Standup' } })
    leave(title())
    fireEvent.click(await screen.findByRole('button', { name: /following/i }))
    await waitFor(() => expect(setEditing).toHaveBeenCalled())
    state.opened = undefined
    reopen(view)
    fireEvent.change(title(), { target: { value: 'Standup, moved' } })
    await new Promise((resolve) => setTimeout(resolve, 1300))
    expect(state.save).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'All events' })).toBeNull()
  })

  it('goes on as the event of its own an occurrence taken to another calendar becomes', async () => {
    const event = stored(true)
    state.save = vi.fn().mockResolvedValue({
      event: { ...event, id: 'e8', calendar: 'c2', etag: 'n1' },
      start: noon,
    })
    show()
    fireEvent.change(title(), { target: { value: 'Standup' } })
    leave(title())
    fireEvent.click(await screen.findByRole('button', { name: 'This event' }))
    await waitFor(() =>
      expect(setEditing).toHaveBeenCalledWith({
        mode: 'edit',
        event: 'e8',
        start: noon,
        occurrence: noon,
      })
    )
  })

  describe('moved where its rule cannot carry it', () => {
    beforeEach(() => {
      stored(true)
      state.save = vi
        .fn()
        .mockRejectedValue(refused(400, 'errors.event_unmovable'))
    })

    async function moved() {
      show()
      await screen.findByLabelText('Title')
      const start = document.getElementById('event-start') as HTMLInputElement
      fireEvent.focus(start)
      fireEvent.change(start, { target: { value: '2026-09-29' } })
      fireEvent.blur(start)
      return start
    }

    it.each([['All events'], [/following/i]])(
      'says so for %s and stays open with the move',
      async (scope) => {
        const start = await moved()
        leave(title())
        fireEvent.click(await screen.findByRole('button', { name: scope }))
        await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(refusal))
        expect(setEditing).not.toHaveBeenCalled()
        expect(start).toHaveValue('2026-09-29')
      }
    )

    it('says so on closing, and offers to discard the move, staying open', async () => {
      await moved()
      close()
      fireEvent.click(await screen.findByRole('button', { name: 'All events' }))
      await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(refusal))
      expect(await screen.findByText('Discard draft?')).toBeInTheDocument()
      expect(setEditing).not.toHaveBeenCalledWith(null)
    })
  })
})

describe('EventEditor copying', () => {
  // The form the server reads a copy into: of the occurrence alone, with no
  // repeat, or of the whole series; or what the editor's unsaved form copies
  // as, alone with no repeat or as it is.
  function copies() {
    api.open.mockImplementation(
      async (request: { copy: string; form?: EventDraft }) => ({
        event: (state.opened as { event: object }).event,
        draft: request.form
          ? request.copy === 'one'
            ? { ...request.form, repeat: form().repeat }
            : request.form
          : request.copy === 'one'
            ? form({ title: 'Dentist, copied' })
            : form({ title: 'Dentist, copied', repeat: weekly }),
      })
    )
  }

  it('opens the copy as a new event on the form the server reads, making nothing until Create', async () => {
    stored()
    copies()
    const view = show()
    await screen.findByLabelText('Title')
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    await waitFor(() =>
      expect(setEditing).toHaveBeenCalledWith({
        mode: 'create',
        draft: expect.objectContaining({ title: 'Dentist, copied' }),
        base: expect.objectContaining({ title: 'Dentist, copied' }),
      })
    )
    expect(api.open).toHaveBeenCalledWith({
      event: 'e1',
      occurrence: noon,
      copy: 'one',
      timezone: expect.any(String),
    })
    expect(state.save).not.toHaveBeenCalled()
    reopen(view)
    expect(
      screen.getByRole('heading', { name: 'New event' })
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
    expect(sent().event).toBeUndefined()
    expect(sent().draft.title).toBe('Dentist, copied')
    await waitFor(() => expect(setEditing).toHaveBeenLastCalledWith(null))
  })

  it('copies an occurrence an override for this and future occurrences governs from that override', async () => {
    stored(true)
    const week = noon + 7 * 86400
    state.editing = {
      mode: 'edit',
      event: 'e1',
      start: week,
      occurrence: week,
      override: noon,
    }
    copies()
    show()
    await screen.findByLabelText('Title')
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    fireEvent.click(await screen.findByRole('button', { name: 'This event' }))
    await waitFor(() => expect(api.open).toHaveBeenCalled())
    expect(api.open).toHaveBeenCalledWith(
      expect.objectContaining({
        copy: 'one',
        governing: { override: noon, start: week },
      })
    )
  })

  it('holds beneath a copied all-day event the times turning all day off gives', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-15T14:37:00Z'))
    whole('2026-09-21', '2026-09-23')
    api.open.mockResolvedValue({
      event: (state.opened as { event: object }).event,
      draft: form({ allday: true, start: '2026-09-21', finish: '2026-09-23' }),
    })
    show()
    await screen.findByLabelText('Title')
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    await waitFor(() =>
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
    )
  })

  it('closes an untouched copy without asking, leaving nothing made', async () => {
    stored()
    copies()
    const view = show()
    await screen.findByLabelText('Title')
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    await waitFor(() => expect(setEditing).toHaveBeenCalled())
    reopen(view)
    close()
    expect(screen.queryByText('Discard draft?')).toBeNull()
    expect(setEditing).toHaveBeenLastCalledWith(null)
    expect(state.save).not.toHaveBeenCalled()
  })

  it('carries a change not yet saved into the copy, as the server copies the form, and asks before closing drops it', async () => {
    stored()
    copies()
    const view = show()
    fireEvent.change(title(), { target: { value: 'Dentist, moved' } })
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    await waitFor(() =>
      expect(setEditing).toHaveBeenCalledWith({
        mode: 'create',
        draft: expect.objectContaining({ title: 'Dentist, moved' }),
        base: expect.objectContaining({ title: 'Dentist, copied' }),
      })
    )
    expect(api.open.mock.calls.map((call) => call[0])).toEqual([
      {
        event: 'e1',
        occurrence: noon,
        copy: 'one',
        timezone: expect.any(String),
      },
      {
        event: 'e1',
        occurrence: noon,
        copy: 'one',
        timezone: expect.any(String),
        form: { ...form(), title: 'Dentist, moved' },
      },
    ])
    reopen(view)
    expect(title()).toHaveValue('Dentist, moved')
    close()
    expect(screen.getByText('Discard draft?')).toBeInTheDocument()
    expect(state.save).not.toHaveBeenCalled()
  })

  it('asks a series which of it to copy, and copies one occurrence with its unsaved change and no repeat', async () => {
    stored(true)
    copies()
    show()
    fireEvent.change(title(), { target: { value: 'Standup' } })
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    fireEvent.click(await screen.findByRole('button', { name: 'This event' }))
    await waitFor(() =>
      expect(setEditing).toHaveBeenCalledWith({
        mode: 'create',
        draft: expect.objectContaining({
          title: 'Standup',
          repeat: expect.objectContaining({ frequency: 'never' }),
        }),
        base: expect.objectContaining({ title: 'Dentist, copied' }),
      })
    )
    expect(api.open).toHaveBeenCalledTimes(2)
    expect(api.open).toHaveBeenLastCalledWith(
      expect.objectContaining({
        copy: 'one',
        occurrence: noon,
        form: expect.objectContaining({ title: 'Standup' }),
      })
    )
  })

  it('copies a whole series with its unsaved change as the server writes the series the change would save', async () => {
    stored(true)
    copies()
    api.open.mockImplementationOnce(async () => ({
      event: (state.opened as { event: object }).event,
      draft: form({ title: 'Dentist, copied', repeat: weekly }),
    }))
    api.open.mockImplementationOnce(async () => ({
      event: (state.opened as { event: object }).event,
      draft: form({
        title: 'Standup',
        start: '2026-09-18',
        finish: '2026-09-18',
        repeat: weekly,
      }),
    }))
    show()
    fireEvent.change(title(), { target: { value: 'Standup' } })
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    fireEvent.click(await screen.findByRole('button', { name: 'All events' }))
    await waitFor(() =>
      expect(setEditing).toHaveBeenCalledWith({
        mode: 'create',
        draft: expect.objectContaining({
          title: 'Standup',
          start: '2026-09-18',
        }),
        base: expect.objectContaining({ title: 'Dentist, copied' }),
      })
    )
    expect(api.open.mock.calls.map((call) => call[0])).toEqual([
      {
        event: 'e1',
        occurrence: noon,
        copy: 'all',
        timezone: expect.any(String),
      },
      {
        event: 'e1',
        occurrence: noon,
        copy: 'all',
        timezone: expect.any(String),
        form: expect.objectContaining({ title: 'Standup' }),
      },
    ])
  })

  it('says a copy of a series moved where its rule cannot carry it is not made, and opens none', async () => {
    stored(true)
    copies()
    api.open.mockImplementationOnce(async () => ({
      event: (state.opened as { event: object }).event,
      draft: form({ repeat: weekly }),
    }))
    api.open.mockImplementationOnce(async () => {
      throw refused(400, 'errors.event_unmovable')
    })
    show()
    fireEvent.change(title(), { target: { value: 'Standup' } })
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    fireEvent.click(await screen.findByRole('button', { name: 'All events' }))
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(refusal))
    expect(setEditing).not.toHaveBeenCalled()
  })

  it('says why a copy could not be opened', async () => {
    stored()
    api.open.mockRejectedValue(new Error('offline'))
    show()
    await screen.findByLabelText('Title')
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith('offline'))
    expect(setEditing).not.toHaveBeenCalled()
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
