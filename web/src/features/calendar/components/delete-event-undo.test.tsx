// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { i18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DeleteEventDialog } from './delete-event-dialog'

const {
  stored,
  create,
  remove,
  update,
  success,
  pending,
  loaded,
  failure,
  failed,
  fetching,
} = vi.hoisted(() => ({
  stored: {
    id: 'e1',
    calendar: 'c1',
    etag: 'v1',
    recurring: false,
    components: [{ name: 'VEVENT', properties: [], components: [] }],
  },
  create: vi.fn(),
  remove: vi.fn(),
  update: vi.fn(),
  success: vi.fn(),
  pending: { value: false },
  loaded: { value: true },
  failure: { value: null as Error | null },
  failed: vi.fn(),
  fetching: { value: false },
}))

vi.mock('@/hooks/use-events', () => ({
  useEventQuery: () => ({
    data: loaded.value ? { event: stored } : undefined,
    error: failure.value,
    isFetching: fetching.value,
    refetch: vi.fn(),
  }),
  useCreateEventMutation: () => ({ mutateAsync: create, isPending: false }),
  useDeleteEventMutation: () => ({
    mutateAsync: remove,
    isPending: pending.value,
  }),
  useUpdateEventMutation: () => ({ mutateAsync: update, isPending: false }),
}))

vi.mock('@mochi/web', async (importOriginal) => {
  const original = await importOriginal<typeof import('@mochi/web')>()
  return {
    ...original,
    toast: { ...original.toast, success, error: failed },
  }
})

function show() {
  render(
    <I18nProvider i18n={i18n}>
      <DeleteEventDialog event='e1' start={0} onClose={vi.fn()} />
    </I18nProvider>
  )
}

describe('DeleteEventDialog undo', () => {
  beforeEach(() => {
    create.mockReset().mockResolvedValue({})
    remove.mockReset().mockResolvedValue({})
    update.mockReset().mockResolvedValue({})
    success.mockReset()
    pending.value = false
    loaded.value = true
    failure.value = null
    fetching.value = false
    failed.mockReset()
  })

  it('offers Undo, which puts the deleted event back', async () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(success).toHaveBeenCalled())
    expect(remove).toHaveBeenCalledWith({ event: 'e1', etag: 'v1' })
    expect(update).not.toHaveBeenCalled()

    const { action } = success.mock.calls[0][1] as {
      action: { label: string; onClick: () => void }
    }
    expect(action.label).toBe('Undo')
    act(action.onClick)
    expect(create).toHaveBeenCalledWith({
      calendar: 'c1',
      components: stored.components,
    })
  })

  it('offers Undo for one occurrence deleted, which writes its series back as it was', async () => {
    stored.recurring = true
    try {
      remove.mockResolvedValue({ event: { id: 'e1', etag: 'v2' } })
      update.mockReset().mockResolvedValue({})
      show()
      fireEvent.click(screen.getByRole('button', { name: 'This event' }))
      await waitFor(() => expect(success).toHaveBeenCalled())
      const { action } = success.mock.calls[0][1] as {
        action: { onClick: () => void }
      }
      act(action.onClick)
      expect(update).toHaveBeenCalledWith({
        event: 'e1',
        etag: 'v2',
        components: stored.components,
      })
      expect(create).not.toHaveBeenCalled()
    } finally {
      stored.recurring = false
    }
  })

  it('cannot be chosen again while the delete runs', () => {
    pending.value = true
    show()
    const button = screen.getByRole('button', { name: 'Delete' })
    expect(button).toBeDisabled()
    fireEvent.click(button)
    expect(remove).not.toHaveBeenCalled()
  })
})
