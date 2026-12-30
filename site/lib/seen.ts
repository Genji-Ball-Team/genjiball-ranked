// What the player "This is me" names had when this browser last showed them their rating, so the site
// can show what changed since: the rating counts up, and a new tier gets the full-screen rank-up once.
import { tiers, type Tier as TierName } from "@genji-ball-team/ui/tiers.js";
import { tierName } from "./format";
import type { PlayerRating } from "./types";

/** The rating and tier last shown. */
export interface Seen {
  id: number;
  rating: number;
  tier: TierName | null;
}

// Each region has its own ratings, so each has its own key.
const key = (region: string): string => `seen:${region}`;

/** What `id` had in `region` the last time, or null when it was never shown to them. */
export function lastSeen(region: string, id: number): Seen | null {
  try {
    const seen = JSON.parse(localStorage.getItem(key(region)) ?? "null") as Partial<Seen> | null;
    if (seen?.id !== id || typeof seen.rating !== "number") return null;
    return { id, rating: seen.rating, tier: tiers.find((t) => t === seen.tier) ?? null };
  } catch {
    return null;
  }
}

/** Remembers what `id` has in `region` now. */
export function markSeen(region: string, id: number, r: PlayerRating): void {
  const seen: Seen = { id, rating: r.rating, tier: tierName(r.siteTier) ?? null };
  try {
    localStorage.setItem(key(region), JSON.stringify(seen));
  } catch {
    // Storage off: nothing to compare with next time.
  }
}

/** The tier `r` reached since `seen`, when it's a higher one. */
export function newTier(seen: Seen | null, r: PlayerRating): TierName | undefined {
  const now = tierName(r.siteTier);
  if (!seen || !now) return undefined;
  const before = seen.tier ? tiers.indexOf(seen.tier) : -1;
  return tiers.indexOf(now) > before ? now : undefined;
}

/** A tier as the rank-up names it: "Grandmaster". */
const named = (tier: TierName) => ({ tier, label: tier.charAt(0).toUpperCase() + tier.slice(1) });

/** The full-screen rank-up for a tier reached since `seen`, once; resolves when it's closed. */
export async function celebrate(region: string, seen: Seen | null, r: PlayerRating): Promise<void> {
  const to = newTier(seen, r);
  if (!seen || !to) return;
  // Before it plays: a page closed halfway through has still shown it.
  markSeen(region, seen.id, r);
  // Loaded only now: hardly any visit needs it.
  const { rankUp } = await import("@genji-ball-team/ui/rank-up.js");
  await rankUp({
    ...(seen.tier && { from: named(seen.tier) }),
    to: named(to),
    ...(seen.rating > 0 && { rating: { from: seen.rating, to: r.rating } }),
  });
}
