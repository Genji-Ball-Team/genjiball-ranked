// A player's own page, opened by the player themselves ("This is me"): what changed about their rating
// since they last looked.
import "@genji-ball-team/ui/count.js";
import "@genji-ball-team/ui/delta.js";
import "@genji-ball-team/ui/slash.js";
import type { GbCount } from "@genji-ball-team/ui/count.js";
import { byId, html, render } from "./lib/html";
import { celebrate, lastSeen, markSeen, newTier } from "./lib/seen";
import { site } from "./lib/site";
import type { History, PlayerRating } from "./lib/types";

// The count doesn't wait longer than this to know whether it's a best: it's green then.
const bestWaitMs = 1000;

/** Whether `r` is the best rating they've had, a new one since they had `before`. */
export const newBest = (before: number, r: PlayerRating, h: History | null): boolean =>
  r.rating > before && h?.peak != null && r.rating >= h.peak.rating;

/**
 * The rating counts from what it was the last time they looked, with the slash; in gold, and named,
 * when it's their best. With a new tier the rank-up counts it, so here it's there at once.
 */
export async function sinceLast(
  id: number,
  r: PlayerRating,
  history: Promise<History | null>,
): Promise<void> {
  const seen = lastSeen(site.region, id);
  // Also with the same rating: the first tier takes a number of rounds, not only a rating.
  const up = newTier(seen, r) !== undefined;
  // A rank-up is remembered once it plays.
  if (up) celebrate(site.region, seen, r).catch(() => undefined);
  else markSeen(site.region, id, r);
  if (!seen || seen.rating <= 0 || r.rating <= 0 || seen.rating === r.rating) return;
  const box = byId("stats").querySelector("dd");
  if (!box) return;
  render(
    box,
    html`<gb-slash><gb-count plain value="${up ? r.rating : seen.rating}"></gb-count><span class="since"><gb-delta value="${r.rating - seen.rating}" title="Since you last looked"></gb-delta></span></gb-slash>`,
  );
  const waited = new Promise<null>((resolve) => setTimeout(() => resolve(null), bestWaitMs));
  if (newBest(seen.rating, r, await Promise.race([history, waited]))) {
    box.querySelector("gb-slash")?.classList.add("best");
    box.querySelector(".since")?.insertAdjacentHTML("beforeend", "<small>New best</small>");
  }
  const number = box.querySelector<GbCount>("gb-count");
  if (number) number.value = r.rating;
}
