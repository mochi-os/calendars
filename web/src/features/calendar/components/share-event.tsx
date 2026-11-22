// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
//
// Sharing one event of the user's own calendars: a post of it in one of
// their feeds, a message of it in one of their chats, or its own link copied.
// The post and the message are copies of the event as it reads now.
import { useLingui } from '@lingui/react/macro'
import {
  Button,
  ShareMenu,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useFormat,
} from '@mochi/web'
import { Share2 } from 'lucide-react'
import { eventAddress, eventWords } from '@/lib/event-words'
import type { EventDraft } from '@/lib/ical'
import { useShareLabels } from '@/lib/share-labels'

export function ShareEvent({ draft }: { draft: () => EventDraft | null }) {
  const { t } = useLingui()
  const format = useFormat()
  const labels = useShareLabels()

  // Read as an entry is chosen, so a share holds the event as it is edited.
  const share = () => {
    const current = draft()
    if (!current) return { text: '' }
    return { text: eventWords(current, format), url: eventAddress(current) }
  }

  return (
    <Tooltip>
      <ShareMenu share={share} labels={labels}>
        <TooltipTrigger asChild>
          <Button
            variant='ghost'
            size='icon'
            className='size-8'
            aria-label={t`Share`}
          >
            <Share2 className='size-4' />
          </Button>
        </TooltipTrigger>
      </ShareMenu>
      <TooltipContent>{t`Share`}</TooltipContent>
    </Tooltip>
  )
}
