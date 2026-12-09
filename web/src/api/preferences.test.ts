// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { STALL } from '@mochi/web'
import { describe, expect, it, vi } from 'vitest'
import { preferencesApi } from './preferences'

const { post } = vi.hoisted(() => ({ post: vi.fn() }))

vi.mock('@mochi/web', async (importOriginal) => {
  const original = await importOriginal<typeof import('@mochi/web')>()
  return {
    ...original,
    requestHelpers: { ...original.requestHelpers, post },
  }
})

// The Preferences dialog holds itself open until a save settles, so a save
// whose connection was lost without word must give up rather than hold it.
describe('preferencesApi.set', () => {
  it('gives up on a connection gone silent', async () => {
    post.mockResolvedValue({ preferences: {} })
    await preferencesApi.set({ zones: true })
    expect(post.mock.calls[0][2]).toMatchObject({ timeout: STALL })
  })
})
