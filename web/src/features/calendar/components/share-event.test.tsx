// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
//
// An event's Share hands lib/web's menu the event's words and its own link,
// read from the draft as an entry is chosen.
import type { ReactNode } from 'react'
import { i18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EventDraft } from '@/lib/ical'
import { ShareEvent } from './share-event'

const shared = vi.hoisted(() => ({ props: {} as Record<string, unknown> }))

vi.mock('@mochi/web', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@mochi/web')>()),
  ShareMenu: (props: { children: ReactNode }) => {
    shared.props = props
    return <>{props.children}</>
  },
}))

const draft: EventDraft = {
  title: 'Launch party',
  calendar: 'c1',
  allday: false,
  start: '2026-09-25',
  startTime: 18 * 60,
  finish: '2026-09-25',
  finishTime: 21 * 60,
  zone: { start: 'Europe/London', finish: 'Europe/London' },
  location: 'The Old Library',
  url: 'https://example.org/launch',
  description: 'Bring a friend.',
  original: 'Bring a friend.',
  repeat: {
    frequency: 'never',
    interval: 1,
    weekdays: [],
    ending: 'never',
    until: '',
    count: 1,
    rule: '',
  },
  reminders: [],
}

function show(current: EventDraft | null) {
  render(
    <I18nProvider i18n={i18n}>
      <ShareEvent draft={() => current} />
    </I18nProvider>
  )
  return shared.props as {
    share: () => { text: string; url?: string }
    labels: Record<string, string>
    link?: unknown
  }
}

describe('Share an event', () => {
  beforeEach(() => {
    i18n.load('en', {})
    i18n.activate('en')
    shared.props = {}
  })

  it('is a Share button opening the menu', () => {
    show(draft)
    expect(screen.getByRole('button', { name: 'Share' })).toBeTruthy()
  })

  it("shares the event's words and its own link", () => {
    const props = show(draft)
    const share = props.share()
    expect(share.url).toBe('https://example.org/launch')
    expect(share.text.split('\n')[0]).toBe('Launch party')
    expect(share.text).toContain('The Old Library')
    expect(share.text.endsWith('\n\nBring a friend.')).toBe(true)
    expect(props.link).toBeUndefined()
    expect(props.labels).toEqual({
      feed: 'Post to a feed',
      chat: 'Send in a chat',
      copy: 'Copy link',
    })
  })

  it('has no link for an event without an address of its own', () => {
    const props = show({ ...draft, url: '' })
    expect(props.share().url).toBeUndefined()
  })
})
