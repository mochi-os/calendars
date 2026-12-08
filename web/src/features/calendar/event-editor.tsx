// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { useCallback, useRef } from 'react'
import { useLingui } from '@lingui/react/macro'
import {
  SidePanel,
  SidePanelBody,
  SidePanelHeader,
  SidePanelTitle,
  connectionErrorMessage,
  toast,
  useLazyPart,
  usePreloadWhenIdle,
} from '@mochi/web'
import { Loader2 } from 'lucide-react'
import { useCalendarContext } from '@/context/calendar-context'
import { editor } from './editor-part'

// The panel an event is made or edited in. One panel from the first press:
// its title shows at once, and the editor takes the spinner's place when its
// code arrives, so the panel does not open a second time.
export function EventEditor() {
  const { t } = useLingui()
  const { editing, setEditing } = useCalendarContext()

  usePreloadWhenIdle(editor)

  // The panel cannot work without its editor. It closes and says why, and
  // the next open asks for it again.
  const loadFailed = useCallback(() => {
    setEditing(null)
    toast.error(connectionErrorMessage())
  }, [setEditing])
  const loaded = useLazyPart(editor, editing !== null, loadFailed)

  // X, Escape and a click outside ask the editor, which may save on the way
  // out or ask before dropping a new event. Before it has arrived there is
  // nothing to lose.
  const requestCloseRef = useRef<(() => void) | null>(null)
  const setRequestClose = useCallback((requestClose: (() => void) | null) => {
    requestCloseRef.current = requestClose
  }, [])

  return (
    <SidePanel
      open={editing !== null}
      onOpenChange={(next) => {
        if (next) return
        if (requestCloseRef.current) requestCloseRef.current()
        else setEditing(null)
      }}
      size='xl'
      dismissOnOutsideClick
      // Not Radix's first control: the title takes the focus itself as the
      // editor's fields show.
      onOpenAutoFocus={(focus) => focus.preventDefault()}
    >
      {loaded ? (
        <loaded.EditorContent setRequestClose={setRequestClose} />
      ) : (
        <>
          <SidePanelHeader>
            <SidePanelTitle>
              {editing?.mode === 'create' ? t`New event` : t`Edit event`}
            </SidePanelTitle>
          </SidePanelHeader>
          <SidePanelBody>
            <div className='flex justify-center py-8' aria-busy>
              <Loader2 className='text-muted-foreground size-6 animate-spin' />
            </div>
          </SidePanelBody>
        </>
      )}
    </SidePanel>
  )
}
