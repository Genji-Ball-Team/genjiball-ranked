import { findRegion, type Config } from "../config";
import { defined } from "../defined";
import { positiveId } from "../http";
import { withPreview, type Preview } from "./preview";
import { standing, type StandingConfig } from "./standing";
import { findCanonicalIds, findCanonicalPlayer, findRating, listRatedRegions } from "./store";

/**
 * Player pages for search engines, so that a search for a player's name finds their page. Google runs
 * the page's script, other engines may not: `searchAgents` get what the script would show first in the
 * HTML itself. It costs a few rows read, as the place on the leaderboard isn't in it (`rankOf`).
 * Match and compare pages say `noindex` in their own HTML.
 */

export type SearchConfig = StandingConfig & Pick<Config, "regions" | "searchAgents">;

/** Whether the request comes from a search engine (`searchAgents`). */
export function isSearchAgent(
  request: Request,
  config: Pick<SearchConfig, "searchAgents">,
): boolean {
  const agent = (request.headers.get("User-Agent") ?? "").toLowerCase();
  return config.searchAgents.some((name) => agent.includes(name.toLowerCase()));
}

/**
 * Where a player link without a region goes on to: the one region they're rated in, or null to leave
 * it to the page, which shows the visitor's region. Old links have none, and a European player's then
 * showed an American, and Google, an empty page. With `pick`, a player rated in more goes to the first.
 */
export async function regionRedirect(
  db: D1Database,
  config: Pick<SearchConfig, "regions">,
  url: URL,
  pick: boolean,
): Promise<string | null> {
  const id = positiveId(url.searchParams.get("id"));
  if (url.pathname !== "/player" || id === null || url.searchParams.get("region")) return null;
  const player = (await findCanonicalIds(db, [id])).get(id);
  if (player === undefined) return null;
  const regions = config.regions.map((region) => region.id);
  const rated = await listRatedRegions(db, player, regions);
  if (!rated.length || (rated.length > 1 && !pick)) return null;
  const query = new URLSearchParams(url.search);
  query.set("region", defined(regions.find((region) => rated.includes(region))));
  return `${url.pathname}?${query.toString()}`;
}

export interface SearchPage extends Preview {
  name: string;
  /** The region's leaderboard: its path. */
  board: string;
  /** On the region's leaderboard. Anyone else's page has next to nothing on it: not for a search. */
  listed: boolean;
}

/** What a search engine reads about the player in the address, or null when there's no such player. */
export async function searchPage(
  db: D1Database,
  config: SearchConfig,
  url: URL,
  now: Date,
): Promise<SearchPage | null> {
  const id = positiveId(url.searchParams.get("id"));
  const player = id === null ? null : await findCanonicalPlayer(db, id);
  if (!player) return null;
  const region =
    findRegion(config.regions, url.searchParams.get("region")) ?? defined(config.regions[0]);
  const rating = await findRating(db, region.id, player.id);
  const facts = rating && [
    standing(rating, config, now).siteTier?.label,
    rating.display > 0 && `rating ${rating.display}`,
    `${rating.rounds} rated ${rating.rounds === 1 ? "round" : "rounds"}`,
    rating.rounds > 0 && `${Math.round((100 * rating.wins) / rating.rounds)}% won`,
  ];
  return {
    name: player.name,
    board: `/?region=${region.id}`,
    // As the page's script names it.
    title: `${player.name} (${region.id.toUpperCase()})`,
    description: `${player.name} in Genji Ball ranked, ${region.label}: ${facts ? facts.filter(Boolean).join(", ") : "no rated rounds yet"}.`,
    canonical: `/player?id=${player.id}&region=${region.id}`,
    listed: rating !== null && rating.rounds >= config.minRankedRounds && !player.alt,
  };
}

/** The player page with `found` in it; without, a 404, so that no search engine keeps it. */
export function withSearchPage(page: Response, found: SearchPage | null, url: URL): Response {
  const filled = withPreview(page, found, url);
  if (!found) return new Response(filled.body, { status: 404, headers: filled.headers });
  const crumbs = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      {
        "@type": "ListItem",
        position: 1,
        name: "Leaderboard",
        item: new URL(found.board, url).href,
      },
      { "@type": "ListItem", position: 2, name: found.name },
    ],
  };
  // A name can hold anything: `<` is the only character that could end the script.
  const data = JSON.stringify(crumbs).replaceAll("<", "\\u003c");
  return new HTMLRewriter()
    .on("#name", { element: (el) => void el.setInnerContent(found.name) })
    .on("head", {
      element(el) {
        if (!found.listed) el.append('<meta name="robots" content="noindex">', { html: true });
        el.append(`<script type="application/ld+json">${data}</script>`, { html: true });
      },
    })
    .transform(filled);
}
