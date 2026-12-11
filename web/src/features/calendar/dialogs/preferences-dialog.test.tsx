// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { useState } from 'react'
import { i18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Preferences } from '@/api/types/preferences'
import { DEFAULTS } from '@/hooks/use-preferences'
import { PreferencesDialog } from './preferences-dialog'

// The preferences as saved, and what a Save sends.
const state = vi.hoisted(() => ({
  preferences: {} as Preferences,
  save: vi.fn(),
}))

beforeEach(() => {
  state.preferences = { ...DEFAULTS }
  state.save.mockReset().mockResolvedValue({ preferences: state.preferences })
})

vi.mock('@/hooks/use-preferences', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/hooks/use-preferences')>()
  return {
    ...original,
    usePreferencesQuery: () => ({
      data: { preferences: state.preferences },
      isLoading: false,
      isError: false,
      error: null,
    }),
    // Pending while its save is under way, as the real mutation is.
    useSetPreferencesMutation: () => {
      const [isPending, setPending] = useState(false)
      return {
        isPending,
        mutateAsync: async (values: Preferences) => {
          setPending(true)
          try {
            return await state.save(values)
          } finally {
            setPending(false)
          }
        },
      }
    },
  }
})
vi.mock('@/context/calendar-context', () => ({
  useCalendarContext: () => ({
    ordered: [
      { id: 'c1', name: 'Home', colour: '#000', default: true, readonly: false },
      { id: 's1', name: 'Holidays', colour: '#000', readonly: true },
    ],
  }),
}))
vi.mock('@mochi/web', async (importOriginal) => {
  const original = await importOriginal<typeof import('@mochi/web')>()
  return { ...original, toastAction: (promise: Promise<unknown>) => promise }
})

function show(open: boolean, onOpenChange = vi.fn()) {
  return (
    <I18nProvider i18n={i18n}>
      <PreferencesDialog open={open} onOpenChange={onOpenChange} />
    </I18nProvider>
  )
}

const zones = () =>
  screen.getByRole('switch', { name: 'Show events in their own time zone' })
// The fields load apart from the dialog, and are there once this answers.
const arrived = () =>
  screen.findByRole('switch', { name: 'Show events in their own time zone' })
const saveButton = () => screen.getByRole('button', { name: 'Save' })

describe('PreferencesDialog', () => {
  it('saves the calendar the picker shows once the chosen one has gone, so the save is not refused', async () => {
    state.preferences = { ...DEFAULTS, calendar: 'gone' }
    render(show(true))
    fireEvent.click(await arrived())
    fireEvent.click(saveButton())
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
    expect(state.save.mock.calls[0][0]).toMatchObject({
      zones: true,
      calendar: 'c1',
    })
  })

  it('keeps a chosen calendar that is still there', async () => {
    state.preferences = { ...DEFAULTS, calendar: 'c1' }
    render(show(true))
    fireEvent.click(await arrived())
    fireEvent.click(saveButton())
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
    expect(state.save.mock.calls[0][0].calendar).toBe('c1')
  })

  it('starts with week numbers off and saves them on once the switch is turned', async () => {
    render(show(true))
    await arrived()
    const numbers = screen.getByRole('switch', { name: 'Show week numbers' })
    expect(numbers).not.toBeChecked()
    fireEvent.click(numbers)
    fireEvent.click(saveButton())
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
    expect(state.save.mock.calls[0][0].week).toEqual({ numbers: true })
  })

  it('reopens on what is saved, not on edits a Cancel discarded', async () => {
    const { rerender } = render(show(true))
    fireEvent.click(await arrived())
    expect(saveButton()).toBeEnabled()
    rerender(show(false))
    rerender(show(true))
    expect(zones()).not.toBeChecked()
    expect(saveButton()).toBeDisabled()
  })

  it('stays open on Escape while a save is under way', async () => {
    state.save.mockReturnValue(new Promise(() => {}))
    const onOpenChange = vi.fn()
    render(show(true, onOpenChange))
    fireEvent.click(await arrived())
    fireEvent.click(saveButton())
    // CONTROL: the save is under way.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    )

    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: 'Escape',
    })

    // THE POINT: a save cannot settle into a later opening and close it.
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('closes on Escape when nothing is being saved', async () => {
    const onOpenChange = vi.fn()
    render(show(true, onOpenChange))
    await arrived()
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: 'Escape',
    })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})

// The dialog is a drawer on a narrow screen, and a phone turned on its side
// swaps one for the other, remounting the fields. The values being edited are
// kept above it, so the swap loses none of them.
describe('PreferencesDialog turned on its side', () => {
  const wide = window.innerWidth
  const width = (value: number) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value })
    window.dispatchEvent(new Event('resize'))
  }

  afterEach(() => {
    act(() => width(wide))
  })

  it('keeps the edits when the dialog becomes a drawer', async () => {
    render(show(true))
    fireEvent.click(await arrived())
    expect(zones()).toBeChecked()
    expect(document.querySelector('[data-vaul-drawer]')).toBeNull()

    act(() => width(400))

    // CONTROL: the dialog did become a drawer, remounting the fields.
    await vi.waitFor(() =>
      expect(document.querySelector('[data-vaul-drawer]')).not.toBeNull()
    )
    // THE POINT: with the edit in them.
    expect(await arrived()).toBeChecked()
    expect(saveButton()).toBeEnabled()
  })

  it('keeps a save under way when the dialog becomes a drawer', async () => {
    state.save.mockReturnValue(new Promise(() => {}))
    render(show(true))
    fireEvent.click(await arrived())
    fireEvent.click(saveButton())
    const cancel = () => screen.getByRole('button', { name: 'Cancel' })
    // CONTROL: the save is under way.
    await waitFor(() => expect(cancel()).toBeDisabled())

    act(() => width(400))

    await vi.waitFor(() =>
      expect(document.querySelector('[data-vaul-drawer]')).not.toBeNull()
    )
    await arrived()
    // THE POINT: still under way, so neither a second save nor a Cancel.
    expect(cancel()).toBeDisabled()
  })
})
