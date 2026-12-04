// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.

// How long an answer a route's loader asked for counts as fresh, in
// milliseconds. The loader starts a page's queries beside the route's code,
// and the page's hooks, mounting once that code arrives, take the answer
// while it is this fresh rather than ask again. Only that long, so a page
// opened later reads its data afresh, as it did before the loaders. Writes
// refetch whatever they change however fresh it is.
export const LOADED_FRESH = 3_000
