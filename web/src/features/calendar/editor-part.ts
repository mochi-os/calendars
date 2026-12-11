// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { lazyPart } from '@mochi/web'

// The event editor's code, which loads when its panel first opens, or once
// the page has settled, not with every page: it brings the timezone picker
// (cmdk) and Radix select.
export const editor = lazyPart(() => import('./editor'))
