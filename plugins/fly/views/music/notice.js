// Ported to plain JavaScript from Infinitary (MIT, Copyright (c) 2026 Infinitary Labs, Inc.):
// https://github.com/infinitary-labs/infinitary-apps src/renderer/src/character/notice.ts @ a42462f2b825eeea3d06fa476a94444758d12c65
// Only the curve the player's waiting chime follows. See ../../THIRD_PARTY.md.

/** How long one pulse runs, in ms. */
export const NOTICE_DURATION_MS = 1400;

const NONE = { strength: 0, spread: 0 };

/**
 * The pulse at `elapsedMs` since it was requested: a quick rise (first
 * 18%), then a long eased fade while the ring keeps drifting outward.
 */
export function noticeFrame(elapsedMs) {
  if (!(elapsedMs >= 0) || elapsedMs >= NOTICE_DURATION_MS) return NONE;
  const t = elapsedMs / NOTICE_DURATION_MS;
  const rise = 0.18;
  const strength = t < rise ? t / rise : (1 - (t - rise) / (1 - rise)) ** 2;
  const spread = 1 - (1 - t) ** 3;
  return { strength, spread };
}
