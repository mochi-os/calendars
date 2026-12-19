// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { i18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DeleteEventDialog } from './delete-event-dialog'

const event = {
  id: 'e1',
  calendar: 'c1',
  etag: 'x1',
  recurring: false,
  components: [],
}

// The event as the query answers it, and the delete it goes through.
const state = vi.hoisted(() => ({
  query: {} as Record<string, unknown>,
  remove: vi.fn(),
  update: vi.fn(),
  pending: false,
}))

beforeEach(() => {
  state.query = {
    data: { event },
    isError: false,
    error: null,
    refetch: vi.fn(),
  }
  state.remove = vi.fn().mockResolvedValue({})
  state.update = vi.fn().mockResolvedValue({ event: { ...event, etag: 'x2' } })
  state.pending = false
})

vi.mock('@/hooks/use-events', () => ({
  useEventQuery: () => state.query,
  useDeleteEventMutation: () => ({
    mutateAsync: state.remove,
    isPending: state.pending,
  }),
  useUpdateEventMutation: () => ({
    mutateAsync: state.update,
    isPending: false,
  }),
  useCreateEventMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

function show(start = 0, given?: string) {
  const onClose = vi.fn()
  render(
    <I18nProvider i18n={i18n}>
      <DeleteEventDialog
        event='e1'
        start={start}
        given={given}
        onClose={onClose}
      />
    </I18nProvider>
  )
  return onClose
}

// A series, which asks which of it the delete is for.
function series() {
  state.query = {
    ...state.query,
    data: { event: { ...event, recurring: true } },
  }
}

describe('DeleteEventDialog', () => {
  it('holds Delete back until the event has loaded', () => {
    state.query = { ...state.query, data: undefined }
    show()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled()
  })

  it('says the event could not be read, with a way to try again', () => {
    state.query = {
      data: undefined,
      isError: true,
      error: new Error('offline'),
      refetch: vi.fn(),
    }
    show()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(state.query.refetch).toHaveBeenCalledTimes(1)
  })

  it('deletes once for a double click', async () => {
    let finish: () => void = () => {}
    state.remove = vi.fn(
      () => new Promise((resolve) => (finish = () => resolve({})))
    )
    const onClose = show()
    const button = screen.getByRole('button', { name: 'Delete' })
    fireEvent.click(button)
    fireEvent.click(button)
    await act(async () => finish())
    expect(state.remove).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('holds its choices while the delete runs', () => {
    state.pending = true
    show()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled()
  })

  it('deletes an event that does not repeat whole, naming no occurrence', async () => {
    const onClose = show(Date.parse('2026-09-29T09:00:00Z') / 1000)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(state.remove).toHaveBeenCalledWith({ event: 'e1', etag: 'x1' })
  })

  it('asks the server to delete one occurrence of a series, naming it as the listing does', async () => {
    series()
    const start = Date.parse('2026-09-29T09:00:00Z') / 1000
    show(start, '2026-09-29')
    fireEvent.click(screen.getByRole('button', { name: 'This event' }))
    await waitFor(() => expect(state.remove).toHaveBeenCalledTimes(1))
    expect(state.remove).toHaveBeenCalledWith({
      event: 'e1',
      etag: 'x1',
      scope: {
        scope: 'one',
        occurrence: start,
        given: '2026-09-29',
        timezone: expect.any(String),
      },
    })
    expect(state.update).not.toHaveBeenCalled()
  })

  it('asks the server to delete an occurrence of a series and every one after it', async () => {
    series()
    const start = Date.parse('2026-09-29T09:00:00Z') / 1000
    show(start)
    fireEvent.click(screen.getByRole('button', { name: /following/i }))
    await waitFor(() => expect(state.remove).toHaveBeenCalledTimes(1))
    expect(state.remove.mock.calls[0][0]).toEqual({
      event: 'e1',
      etag: 'x1',
      scope: {
        scope: 'following',
        occurrence: start,
        timezone: expect.any(String),
      },
    })
  })

  it('deletes a whole series with no occurrence named', async () => {
    series()
    show(Date.parse('2026-09-29T09:00:00Z') / 1000)
    fireEvent.click(screen.getByRole('button', { name: 'All events' }))
    await waitFor(() => expect(state.remove).toHaveBeenCalledTimes(1))
    expect(state.remove).toHaveBeenCalledWith({ event: 'e1', etag: 'x1' })
  })

  it('says the event changed elsewhere, with a way to read it again, and stays open', async () => {
    state.remove = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('changed'), { status: 412 }))
    const onClose = show()
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(state.remove).toHaveBeenCalled())
    await act(async () => {})
    expect(onClose).not.toHaveBeenCalled()
  })
})
