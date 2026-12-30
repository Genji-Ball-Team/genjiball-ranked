// The API reads a page shows first, asked by the head script (head.ts) while the page's module is
// still loading, rather than once it runs. `api()` (lib/api.ts) takes the answer for the same path;
// a path no page asks for (the region changed once /api/server answered) is only a wasted read.

import { boardQuery } from "./board-filter";

/** At most this many players: the chart tells three lines apart by stroke, and a fourth would be one too many. */
export const compareMax = 3;

/** The players a compare page's `?ids=` names: valid ids, each once, `compareMax` at most. */
export function comparedIds(search: string): number[] {
  const ids = (new URLSearchParams(search).get("ids") ?? "")
    .split(",")
    .filter((s) => /^[1-9]\d{0,15}$/.test(s));
  return [...new Set(ids)].slice(0, compareMax).map(Number);
}

/** A player id as a link writes it. */
const validId = (id: string | null): boolean => /^[1-9]\d{0,15}$/.test(id ?? "");

/**
 * Marks on `<html>` that the address asks for one player's matches (`data-player`), so site.css keeps
 * the room of its "All matches" line from the first paint.
 */
export function markAddress(root: HTMLElement, search: string): void {
  const query = new URLSearchParams(search);
  if (validId(query.get("player"))) root.dataset["player"] = "";
}

/**
 * What a compare page asks for each player, and for a pair how they did against each other: the
 * page's own order, so the paths are the same.
 */
function comparePaths(ids: number[], r: string): string[] {
  const each = ids.flatMap((id) => [
    `players/${id}?${r}`,
    `players/${id}/history?${r}`,
    `players/${id}/stats?${r}`,
  ]);
  const [a, b] = ids;
  return ids.length === 2
    ? [...each, `head-to-head?a=${a}&b=${b}&${r}`, `players/${a}/duels?vs=${b}&${r}`]
    : each;
}

/** The paths, as the page's `api()` calls write them, that this page asks for first. */
export function earlyPaths(pathname: string, search: string, region: string): string[] {
  const query = new URLSearchParams(search);
  const r = `region=${encodeURIComponent(region)}`;
  const id = encodeURIComponent(query.get("id") ?? "");
  const page = Math.max(1, Number(query.get("page")) || 1);
  const name = pathname.replace(/\.html$/, "").replace(/^\/(index)?$/, "/leaderboard");
  const lobbies = `lobbies?${r}`;
  switch (name) {
    case "/leaderboard":
      return [`leaderboard?${r}&page=${page}${boardQuery(query)}`, `titles?${r}`, lobbies];
    case "/player":
      return id
        ? [
            `players/${id}?${r}`,
            `players/${id}/history?${r}`,
            `players/${id}/duels?${r}`,
            `titles?${r}`,
            lobbies,
          ]
        : [lobbies];
    case "/match":
      return id ? [`matches/${id}`, lobbies] : [lobbies];
    case "/matches": {
      const player = query.get("player") ?? "";
      return [validId(player) ? `recent?${r}&player=${player}` : `recent?${r}`, lobbies];
    }
    case "/duels": {
      const player = query.get("player");
      return [player ? `players/${encodeURIComponent(player)}/duels?${r}` : `duels?${r}`, lobbies];
    }
    case "/records":
      return [`records?${r}`, lobbies];
    case "/tourneys":
      return [`tourneys?${r}&page=${page}`, lobbies];
    case "/tourney":
      return id ? [`tourneys/${id}`, lobbies] : [lobbies];
    case "/ranked":
      return ["rules", lobbies];
    case "/compare":
      return [...comparePaths(comparedIds(search), r), lobbies];
    case "/live":
      return [lobbies];
    default:
      return [lobbies];
  }
}

/** Asks for each path now; each answer is there for `api()` to take once. */
export function askEarly(paths: string[]): Map<string, Promise<Response>> {
  return new Map(paths.map((path) => [path, fetch(`/api/${path}`)]));
}
