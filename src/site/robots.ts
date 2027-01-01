// robots.txt, sitemap.xml and X-Robots-Tag, for search engines. The test server stays out of them, so
// its fake ratings never show up in a search; the real site lists its pages and every player on a
// leaderboard.
import type { Config } from "../config";
import { listForSitemap } from "./store";

/** The pages that show one region's data, as the site links them: the home page first. */
const regionPages = ["/", "/matches", "/records", "/duels", "/live", "/tourneys"];
/** The pages that say the same in every region. */
const sharedPages = ["/ranked", "/host", "/data"];

/** Kept a day at the edge and in the browser: a search engine doesn't come back sooner. */
const headers = (type: string) => ({
  "Content-Type": type,
  "Cache-Control": "public, max-age=86400",
});

/**
 * The test server lets them open its pages: only then do they see `noindex` (`withRobotsHeader`), and
 * a page they may not open can still be listed by its address. They don't need its API.
 */
export function robotsTxt(config: Pick<Config, "testServer">, origin: string): Response {
  const body = config.testServer
    ? "User-agent: *\nDisallow: /api/\n"
    : `User-agent: *\nDisallow: /admin\n\nSitemap: ${origin}/sitemap.xml\n`;
  return new Response(body, { headers: headers("text/plain; charset=utf-8") });
}

/** Keeps the API's answers out of search engines, and on the test server everything. */
export function withRobotsHeader(
  response: Response,
  pathname: string,
  config: Pick<Config, "testServer">,
): Response {
  if (config.testServer || pathname.startsWith("/api/"))
    response.headers.set("X-Robots-Tag", "noindex");
  return response;
}

/**
 * Every page's canonical address (site/lib/canonical.ts): the site's pages, the players on each
 * leaderboard with when they last played, and the tourneys. None on the test server. Reads each
 * leaderboard whole, so it's kept a day (docs/database.md, "Rows read").
 */
export async function sitemapXml(
  config: Pick<Config, "testServer" | "regions" | "minRankedRounds">,
  db: D1Database,
  origin: string,
): Promise<Response> {
  if (config.testServer) return new Response(null, { status: 404 });
  const regions = config.regions.map((region) => region.id);
  const { players, tourneys } = await listForSitemap(db, regions, config.minRankedRounds);
  const urls = [
    "/",
    ...regions.flatMap((region) => regionPages.map((page) => `${page}?region=${region}`)),
    ...sharedPages,
    ...tourneys.map((id) => `/tourney?id=${id}`),
  ].map((path) => `  <url><loc>${origin}${path}</loc></url>`);
  const playerUrls = players.map(
    ({ id, region, lastPlayedAt }) =>
      `  <url><loc>${origin}/player?id=${id}&amp;region=${region}</loc>${lastPlayedAt ? `<lastmod>${lastPlayedAt}</lastmod>` : ""}</url>`,
  );
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[...urls, ...playerUrls].join("\n")}\n</urlset>\n`;
  return new Response(body, { headers: headers("application/xml; charset=utf-8") });
}
