// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Trans } from '@lingui/react/macro'
import {
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
  reportPartFailure,
  lazyPart,
  useFocusOnArrival,
  useLazyPart,
  usePreloadWhenIdle,
} from '@mochi/web'
import { Loader2 } from 'lucide-react'
import type { Preferences } from '@/api/types/preferences'
import {
  DEFAULTS,
  usePreferencesQuery,
  useSetPreferencesMutation,
} from '@/hooks/use-preferences'

// The fields load when the dialog first opens, or once the page has settled,
// not with every page.
const preferencesForm = lazyPart(() => import('./preferences-form'))

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function PreferencesDialog({ open, onOpenChange }: Props) {
  usePreloadWhenIdle(preferencesForm)

  const { data } = usePreferencesQuery()
  // The values being edited live here, above the dialog: ResponsiveDialog
  // swaps its root between a dialog and a drawer as the width crosses its
  // breakpoint, which remounts the fields, and the edits must survive that.
  const [values, setValues] = useState<Preferences>(DEFAULTS)
  // The save lives here too: its pending state disables Save and Cancel.
  const setPreferences = useSetPreferencesMutation()

  // Each opening starts from what is saved, so edits a Cancel discarded do
  // not come back.
  useEffect(() => {
    if (open && data?.preferences) setValues(data.preferences)
  }, [open, data?.preferences])

  // The dialog cannot work without its fields. It closes and says why, and
  // the next open asks for them again.
  const loadFailed = useCallback(
    (error: unknown) => {
      onOpenChange(false)
      void reportPartFailure(error)
    },
    [onOpenChange]
  )
  const loaded = useLazyPart(preferencesForm, open, loadFailed)
  const content = useRef<HTMLDivElement>(null)
  useFocusOnArrival(content, loaded)

  // Escape, the close button and a click outside wait for a save under way,
  // as Cancel does: a save settling after its dialog had closed would close
  // the next opening, and reset what that opening was editing.
  const request = (next: boolean) => {
    if (!next && setPreferences.isPending) return
    onOpenChange(next)
  }

  // One dialog from the first press: its title shows at once, and the fields
  // take the spinner's place when their code arrives, so the dialog does not
  // open a second time.
  return (
    <ResponsiveDialog open={open} onOpenChange={request}>
      <ResponsiveDialogContent ref={content} className='sm:max-w-[520px]'>
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>
            <Trans>Preferences</Trans>
          </ResponsiveDialogTitle>
        </ResponsiveDialogHeader>
        {loaded ? (
          <loaded.PreferencesForm
            onOpenChange={onOpenChange}
            values={values}
            setValues={setValues}
            setPreferences={setPreferences}
          />
        ) : (
          <div className='flex justify-center py-8' aria-busy>
            <Loader2 className='text-muted-foreground size-6 animate-spin' />
          </div>
        )}
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  )
}
