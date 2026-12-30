// What's news to this browser: what it was shown the last time, so a page can play what changed since
// (the UI library's docs/brand.md, Motion, "Your news"), once.
import { motionAllowed, whenSeen } from "@genji-ball-team/ui/motion.js";

/** How long something stays news: a full screen for a win from last month is no news. */
const newsDays = 7;

export const isNews = (iso: string): boolean =>
  Date.now() - Date.parse(iso) < newsDays * 24 * 60 * 60 * 1000;

/**
 * What `key` was the last time, remembering `now` for the next. Null the first time, and when the
 * browser won't keep it: the same news would play on every visit.
 */
export function lastShown<T>(key: string, now: T): T | null {
  try {
    const last = localStorage.getItem(key);
    localStorage.setItem(key, JSON.stringify(now));
    return last === null ? null : (JSON.parse(last) as T);
  } catch {
    return null;
  }
}

// A moment on the page before it moves, so the eye is there.
const beforeMs = 700;

/** Plays `play` once, when any of `elements` is on screen; straight away where nothing moves. */
export function playNews(elements: Element[], play: () => void): void {
  if (!motionAllowed()) {
    play();
    return;
  }
  let played = false;
  const stops: (() => void)[] = [];
  for (const element of elements) {
    const stop = whenSeen(element, () => {
      if (!played) setTimeout(play, beforeMs);
      played = true;
      for (const each of stops) each();
    });
    stops.push(stop);
  }
}
