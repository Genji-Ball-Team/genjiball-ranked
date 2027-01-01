// The page's canonical address (<link rel="canonical">), set by the head script (head.ts). EU and NA
// are separate boards, so a region view's canonical names its region: the one the page shows, which
// without `?region=` is the visitor's last or guessed one, so the static HTML can't say it. That is
// also how sitemap.xml lists them (`/?region=eu`). The home page without a region is its own, or the
// site would have no address of its own for Google to name. Pages that say the same in every region
// have one canonical, which is in their HTML too. A match or tourney shows its own region, so its
// canonical is its id alone. Filters, search and the like are views of the same page and are left out.
// For a link preview crawler, which runs no script, the Worker writes the same into the player, match
// and compare pages (src/site/preview.ts).

import { comparedIds } from "./early";

type Key = "region" | "id" | "ids" | "page";

/** What each page's canonical keeps, in this order. A page not listed (admin, 404) has none. */
const kept: Record<string, readonly Key[]> = {
  "/": ["page", "region"],
  "/matches": ["region"],
  "/duels": ["region"],
  "/live": ["region"],
  "/records": ["region"],
  "/tourneys": ["page", "region"],
  "/ranked": [],
  "/host": [],
  "/data": [],
  "/player": ["id", "region"],
  "/compare": ["ids", "region"],
  "/match": ["id"],
  "/tourney": ["id"],
};

const pagePath = (pathname: string): string =>
  pathname.replace(/\.html$/, "").replace(/^\/index$/, "/");

/** Whether the page at `pathname` is shown in a region, so its address names the region: all but a match or tourney. */
export const regionPage = (pathname: string): boolean => {
  const keys = kept[pagePath(pathname)];
  return keys !== undefined && (!keys.length || keys.includes("region"));
};

/** `/player?id=12&region=eu`: the page's canonical path and query, or null when it has none. */
export function canonicalPath(pathname: string, search: string, region: string): string | null {
  const path = pagePath(pathname);
  const keys = kept[path];
  if (!keys) return null;
  const query = new URLSearchParams(search);
  const parts: string[] = [];
  for (const key of keys) {
    if (key === "region") parts.push(`region=${encodeURIComponent(region)}`);
    else if (key === "page") {
      const page = Number(query.get("page"));
      if (Number.isInteger(page) && page > 1) parts.push(`page=${page}`);
    } else if (key === "id") {
      const id = query.get("id")?.trim() ?? "";
      if (!/^[1-9]\d{0,15}$/.test(id)) return null;
      parts.push(`id=${id}`);
    } else {
      const ids = comparedIds(search);
      if (!ids.length) return null;
      parts.push(`ids=${ids.join(",")}`);
    }
  }
  if (path === "/" && parts.length === 1 && !query.get("region")) return path;
  return parts.length ? `${path}?${parts.join("&")}` : path;
}

/** Puts the canonical in <head>, unless the HTML has one: the Worker knows who a merged player is now. */
export function setCanonical(path: string | null): void {
  if (!path || document.head.querySelector('link[rel="canonical"]')) return;
  const link = document.createElement("link");
  link.rel = "canonical";
  // Always https: a page opened over http is the same page.
  link.href = new URL(path, location.origin).href.replace(/^http:/, "https:");
  document.head.append(link);
}

/** Keeps this page out of search engines: there's nothing on it to find. */
export function hideFromSearch(): void {
  const robots = document.createElement("meta");
  robots.name = "robots";
  robots.content = "noindex";
  document.head.append(robots);
}
