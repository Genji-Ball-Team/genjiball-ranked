import { env, SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";

const db = () => env.DB;
const google =
  "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
const browser = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36";

/** Anna is rated in Europe, Ben in both regions, Cleo in Europe with one round, and Dora went into Anna. */
beforeEach(async () => {
  const rate = (board: string, id: number, rounds: number) =>
    db()
      .prepare(
        "INSERT INTO ratings (board, player_id, mu, sigma, display, rounds, wins, last_played_at) VALUES (?, ?, 25, 8, 1500, ?, 1, '2026-12-05T20:07:27Z')",
      )
      .bind(board, id, rounds);
  await db().batch([
    db().prepare("DELETE FROM ratings"),
    db().prepare("DELETE FROM players"),
    db().prepare("DELETE FROM tourneys"),
    db().prepare(
      "INSERT INTO players (id, name) VALUES (1, 'Anna</script>'), (2, 'Ben'), (3, 'Cleo')",
    ),
    db().prepare("INSERT INTO players (id, name, merged_into) VALUES (4, 'Dora', 1)"),
    db().prepare(
      "INSERT INTO tourneys (id, name, region, starts_at, status) VALUES (7, 'Cup', 'eu', '2026-12-05T20:00:00Z', 'done'), (8, 'Off', 'eu', '2026-12-06T20:00:00Z', 'cancelled')",
    ),
    rate("eu", 1, 10),
    rate("eu", 2, 10),
    rate("na", 2, 10),
    rate("eu", 3, 1),
  ]);
});

const get = (path: string, agent: string) =>
  SELF.fetch(`https://example.com${path}`, {
    headers: { "User-Agent": agent },
    redirect: "manual",
  });

describe("a player page for a search engine", () => {
  it("has the player's name, description and place on the site in the HTML", async () => {
    const res = await get("/player?id=2&region=na", google);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<title>Ben (NA) – Genji Ball Ranked</title>");
    expect(html).toContain('<h1 id="name">Ben</h1>');
    expect(html).toMatch(
      /<meta name="description" content="Ben in Genji Ball ranked, North America: .*rating 1500, 10 rated rounds, 10% won\.">/,
    );
    expect(html).toContain(
      '<link rel="canonical" href="https://example.com/player?id=2&amp;region=na">',
    );
    expect(html).not.toContain("noindex");
    const data = /<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)?.[1] ?? "";
    expect(JSON.parse(data)).toMatchObject({
      "@type": "BreadcrumbList",
      itemListElement: [{ item: "https://example.com/?region=na" }, { name: "Ben" }],
    });
  });

  it("keeps a name from ending the data's script, and names who a merged player is now", async () => {
    const html = await (await get("/player?id=4&region=eu", google)).text();
    const data = /<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)?.[1] ?? "";
    expect(JSON.parse(data)).toMatchObject({ itemListElement: [{}, { name: "Anna</script>" }] });
    expect(html).toContain("/player?id=1&amp;region=eu");
  });

  it("says noindex for a player who isn't on the region's leaderboard", async () => {
    for (const path of ["/player?id=3&region=eu", "/player?id=1&region=na"])
      expect(await (await get(path, google)).text(), path).toContain(
        '<meta name="robots" content="noindex">',
      );
  });

  it("is a 404 for a player who isn't there, and a page for a visitor", async () => {
    expect((await get("/player?id=999&region=eu", google)).status).toBe(404);
    expect((await get("/player?id=999&region=eu", browser)).status).toBe(200);
  });
});

describe("a player link without a region", () => {
  const goesTo = async (path: string, agent: string) => {
    const res = await get(path, agent);
    await res.arrayBuffer();
    return [res.status, res.headers.get("Location")];
  };

  it("goes on to the only region they're rated in, for everyone", async () => {
    for (const agent of [browser, google])
      expect(await goesTo("/player?id=1", agent)).toEqual([302, "/player?id=1&region=eu"]);
    expect(await goesTo("/player?id=4", browser)).toEqual([302, "/player?id=4&region=eu"]);
  });

  it("with two regions, leaves a visitor theirs and gives a search engine the first", async () => {
    expect(await goesTo("/player?id=2", browser)).toEqual([200, null]);
    expect(await goesTo("/player?id=2", google)).toEqual([302, "/player?id=2&region=eu"]);
  });

  it("stays for a link with one, and for no such player", async () => {
    expect(await goesTo("/player?id=1&region=na", browser)).toEqual([200, null]);
    expect(await goesTo("/player?id=999", browser)).toEqual([200, null]);
    expect(await goesTo("/player", browser)).toEqual([200, null]);
  });
});

describe("match and compare pages", () => {
  it("say noindex in their HTML", async () => {
    for (const path of ["/match?id=1", "/compare?ids=1,2&region=eu"])
      expect(await (await get(path, google)).text(), path).toContain(
        '<meta name="robots" content="noindex">',
      );
  });
});

describe("the sitemap", () => {
  it("names https addresses over http too, as a player page does", async () => {
    for (const path of ["/sitemap.xml", "/robots.txt", "/player?id=2&region=na"]) {
      const res = await SELF.fetch(`http://example.com${path}`, {
        headers: { "User-Agent": google },
      });
      const body = await res.text();
      expect(body, path).toContain("https://example.com/");
      expect(body, path).not.toContain("http://example.com/");
    }
  });

  it("lists the players on each leaderboard and the tourneys that weren't cancelled", async () => {
    const res = await get("/sitemap.xml", google);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=86400");
    const body = await res.text();
    const listed = [...body.matchAll(/<loc>https:\/\/example\.com(\/(?:player|tourney)\?[^<]+)/g)];
    expect(listed.map((m) => m[1]).sort()).toEqual([
      "/player?id=1&amp;region=eu",
      "/player?id=2&amp;region=eu",
      "/player?id=2&amp;region=na",
      "/tourney?id=7",
    ]);
    expect(body).toContain("<lastmod>2026-12-05T20:07:27Z</lastmod>");
  });
});
