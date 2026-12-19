// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { useRef } from 'react'
import { useLingui } from '@lingui/react/macro'
import { GeneralError, getErrorMessage, toast, useFormat } from '@mochi/web'
import { Trash2 } from 'lucide-react'
import type { Scope } from '@/lib/ical'
import {
  useCreateEventMutation,
  useDeleteEventMutation,
  useEventQuery,
  useUpdateEventMutation,
} from '@/hooks/use-events'
import { ScopeDialog } from '@/features/calendar/components/scope-dialog'

interface Props {
  /** The stored event to delete, or null when nothing is being deleted. */
  event: string | null
  /**
   * The occurrence of its series that was opened, in unix seconds, as the
   * listing gives a start: an override's is the one it replaces.
   */
  start: number
  /**
   * What the listing gives the occurrence: the reading its zone skips, or
   * an all-day one's date, which names it (Instance.reading, Instance.date).
   */
  given?: string
  onClose: () => void
  onDeleted?: () => void
}

/**
 * Deletes an event, asking first whether one occurrence, it and the ones
 * after it, or the whole series is meant. The server removes the occurrences
 * from the series, which it answers as written, or deletes the event where
 * nothing of it is left.
 */
export function DeleteEventDialog({
  event,
  start,
  given,
  onClose,
  onDeleted,
}: Props) {
  const { t } = useLingui()
  const format = useFormat()
  const { data, isError, error, refetch } = useEventQuery(event)
  const stored = data?.event
  const createMutation = useCreateEventMutation()
  const deleteMutation = useDeleteEventMutation()
  const updateMutation = useUpdateEventMutation()
  // A second click lands before the mutation says it is pending, so the
  // dialog keeps its own note of a delete under way.
  const running = useRef(false)
  const pending = deleteMutation.isPending || updateMutation.isPending

  // What Undo puts back, as a move's does. A whole event comes back as a new
  // one, with a new UID, so a CalDAV device sees it as added rather than
  // restored; a deleted occurrence is an edit of its series, undone by
  // writing the series back as it was.
  const deleted = (undo: () => Promise<unknown>) =>
    toast.success(t`Event deleted`, {
      action: {
        label: t`Undo`,
        onClick: () => {
          undo().catch((error: unknown) => {
            toast.error(getErrorMessage(error, t`Failed to undo`))
          })
        },
      },
    })

  const remove = async (scope: Scope) => {
    if (!stored || running.current) return
    running.current = true
    try {
      const { event: changed } = await deleteMutation.mutateAsync({
        event: stored.id,
        etag: stored.etag,
        ...(stored.recurring && scope !== 'all'
          ? {
              scope: {
                scope,
                occurrence: start,
                ...(given ? { given } : {}),
                timezone: format.timezone,
              },
            }
          : {}),
      })
      deleted(() =>
        changed
          ? updateMutation.mutateAsync({
              event: changed.id,
              etag: changed.etag,
              components: stored.components,
            })
          : createMutation.mutateAsync({
              calendar: stored.calendar,
              components: stored.components,
            })
      )
      onClose()
      onDeleted?.()
    } catch (failure) {
      if ((failure as { status?: number })?.status === 412) {
        toast.error(t`This event changed somewhere else.`, {
          action: { label: t`Reload`, onClick: () => void refetch() },
        })
        return
      }
      toast.error(getErrorMessage(failure, t`Failed to delete the event`))
    } finally {
      running.current = false
    }
  }

  return (
    <ScopeDialog
      open={event !== null}
      title={t`Delete this event`}
      recurring={Boolean(stored?.recurring)}
      destructive
      icon={<Trash2 className='size-4' />}
      disabled={!stored}
      pending={pending}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      onChoose={(scope) => void remove(scope)}
    >
      {isError && !stored && (
        <GeneralError
          mode='inline'
          error={error}
          reset={() => void refetch()}
        />
      )}
    </ScopeDialog>
  )
}
