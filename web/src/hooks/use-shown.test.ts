// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { act, renderHook, waitFor } from '@testing-library/react'
import { shellStorage } from '@mochi/web'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Calendar } from '@/api/types/calendars'
import { useShownCalendars } from './use-shown'

const calendars = [{ id: 'standard' }, { id: 'work' }] as Calendar[]

describe('useShownCalendars', () => {
  it('shows a hidden calendar again when an event is saved into it, and leaves a shown one be', () => {
    const { result } = renderHook(() => useShownCalendars(calendars))
    act(() => result.current.toggle('work'))
    expect(result.current.shown('work')).toBe(false)
    act(() => result.current.reveal('work'))
    expect(result.current.shown('work')).toBe(true)
    act(() => result.current.reveal('standard'))
    expect(result.current.shown('standard')).toBe(true)
    expect(result.current.visible.map((calendar) => calendar.id)).toEqual([
      'standard',
      'work',
    ])
  })

  // The page as core serves it: storage outside the shell keys on the app id
  // the page names, and keeps nothing without one.
  beforeEach(() => {
    const meta = document.createElement('meta')
    meta.name = 'mochi:app:identifier'
    meta.content = '1calendars'
    document.head.append(meta)
  })
  afterEach(() => {
    shellStorage.removeItem('calendars:hidden')
    document.head.querySelector('meta[name="mochi:app:identifier"]')?.remove()
  })

  it('adds a calendar hidden before the stored set is read to the ones already hidden', async () => {
    shellStorage.setItem('calendars:hidden', JSON.stringify(['standard']))
    const { result } = renderHook(() => useShownCalendars(calendars))
    // The stored set is read asynchronously: this toggle lands before it.
    expect(result.current.known).toBe(false)
    act(() => result.current.toggle('work'))
    await waitFor(() => expect(result.current.known).toBe(true))
    expect(result.current.hidden).toEqual(['standard', 'work'])
    expect(
      JSON.parse((await shellStorage.getItem('calendars:hidden')) ?? '[]')
    ).toEqual(['standard', 'work'])
  })

  it('keeps a calendar hidden that was clicked hidden before the read showed it already was', async () => {
    shellStorage.setItem('calendars:hidden', JSON.stringify(['work']))
    const { result } = renderHook(() => useShownCalendars(calendars))
    // The screen still shows it, so the click asks for it hidden.
    expect(result.current.shown('work')).toBe(true)
    act(() => result.current.toggle('work'))
    await waitFor(() => expect(result.current.known).toBe(true))
    expect(result.current.shown('work')).toBe(false)
    expect(
      JSON.parse((await shellStorage.getItem('calendars:hidden')) ?? '[]')
    ).toEqual(['work'])
  })

  it('hands out the hidden set the event queries name, once it has been read', async () => {
    const { result } = renderHook(() => useShownCalendars(calendars))
    await waitFor(() => expect(result.current.known).toBe(true))
    act(() => result.current.toggle('work'))
    expect(result.current.hidden).toEqual(['work'])
  })
})
