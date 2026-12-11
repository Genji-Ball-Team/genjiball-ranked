import { env, SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { defaults } from "../src/config";
import { handleSite } from "../src/site/handler";
import { nextTier, standing } from "../src/site/standing";
import { sha256 } from "../src/bytes";
import { get, matchId, matchLog, playerId } from "./helpers";
import { required } from "../src/defined";

const db = () => env.DB;
const token = "trusted-token";
const players = ["Alpha", "Bravo", "Charlie", "Delta"];

beforeEach(async () => {
  // Storage is isolated per test file, not per test.
  const tables = [
    "events",
    "round_players",
    "rounds",
    "match_players",
    "rating_history",
    "ratings",
    "matches",
    "uploads",
    "aliases",
    "players",
    "hosts",
  ];
  await db().batch([
    ...tables.map((t) => db().prepare(`DELETE FROM ${t}`)),
    db().prepare(
      "UPDATE rating_state SET version = 0, stale_played_at = NULL, stale_match_id = NULL, stale_since = NULL, recomputed_at = NULL, board_players = 0",
    ),
    db()
      .prepare(
        "INSERT INTO hosts (id, name, token_hash, trust, region) VALUES (1, 'trusted', ?, 'trusted', 'eu')",
      )
      .bind(await sha256(token)),
  ]);
});

let played = 0;
beforeEach(() => {
  played = 0;
});

/**
 * Uploads `count` complete matches (2 rated rounds each), keys 000000000001 on, an hour apart and
 * ending recently, so no one is inactive. Rated on upload.
 */
async function playMatches(count: number) {
  for (let i = 0; i < count; i++) {
    played += 1;
    const key = String(played).padStart(12, "0");
    const startedAt = new Date(Date.now() - (24 - played) * 60 * 60 * 1000).toISOString();
    const res = await SELF.fetch("https://example.com/api/upload", {
      method: "POST",
      body: matchLog({ key }),
      headers: { Authorization: `Bearer ${token}`, "X-Log-Started-At": startedAt },
    });
    expect(res.status).toBe(200);
  }
}

/** Matches it takes to reach minRankedRounds: each has 2 rated rounds. */
const matchesToRank = Math.ceil(defaults.minRankedRounds / 2);

interface Board {
  page: number;
  hasMore: boolean;
  players: {
    rank: number;
    id: number;
    name: string;
    rating: number;
    rounds: number;
    wins: number;
    inactiveSince: string | null;
  }[];
}

interface Filtered extends Board {
  filter: {
    tiers: string[];
    played: number | null;
    rounds: number | null;
    min: number | null;
    max: number | null;
  };
  matched: number | null;
  total: number | null;
}

describe("standing", () => {
  const now = new Date("2026-10-03T00:00:00Z");
  const config = { ...defaults, minRankedRounds: 10, inactiveAfterDays: 30 };

  it("gives the tier only from minRankedRounds rated rounds", () => {
    expect(standing({ display: 1700, rounds: 9, lastPlayedAt: null }, config, now).tier).toBeNull();
    expect(standing({ display: 1700, rounds: 10, lastPlayedAt: null }, config, now).tier).toEqual({
      label: "Master",
      color: [232, 211, 79],
      threshold: 1600,
    });
    // Rookie is the site's only: the game's tier (`tier`, which the host tool colours the top 10 by) stays null.
    expect(standing({ display: 1299, rounds: 10, lastPlayedAt: null }, config, now)).toMatchObject({
      tier: null,
      siteTier: { label: "Rookie", color: [143, 211, 202], threshold: 1000 },
    });
    expect(
      standing({ display: 1300, rounds: 10, lastPlayedAt: null }, config, now).siteTier?.label,
    ).toBe("Apprentice");
    expect(
      standing({ display: 999, rounds: 10, lastPlayedAt: null }, config, now).siteTier,
    ).toBeNull();
  });

  it("gives the next tier up, none at the top", () => {
    expect(nextTier(0, config.tiers)).toEqual({
      label: "Rookie",
      color: [143, 211, 202],
      threshold: 1000,
    });
    expect(nextTier(1000, config.tiers)).toEqual({
      label: "Apprentice",
      color: [207, 131, 88],
      threshold: 1300,
    });
    expect(nextTier(1600, config.tiers)?.label).toBe("Grandmaster");
    expect(nextTier(1599, config.tiers)?.label).toBe("Master");
    expect(nextTier(2800, config.tiers)).toBeNull();
  });

  it("marks a player inactive after inactiveAfterDays, since their last match", () => {
    const at = (lastPlayedAt: string) =>
      standing({ display: 1000, rounds: 10, lastPlayedAt }, config, now).inactiveSince;
    expect(at("2026-09-03T00:00:00Z")).toBeNull();
    expect(at("2026-09-02T23:59:59Z")).toBe("2026-09-02T23:59:59Z");
  });
});

describe("leaderboard", () => {
  it("lists players once they have minRankedRounds rated rounds, best first", async () => {
    await playMatches(matchesToRank - 1);
    expect((await get<Board>("leaderboard")).players).toEqual([]);

    await playMatches(1);
    const res = await SELF.fetch("https://example.com/api/leaderboard");
    expect(res.headers.get("Cache-Control")).toBe(`public, max-age=${defaults.publicCacheSeconds}`);
    const board = await res.json<Board>();
    expect(board.page).toBe(1);
    expect(board.hasMore).toBe(false);
    expect(board.players.map((p) => p.rank)).toEqual([1, 2, 3, 4]);
    expect(board.players.map((p) => p.name).sort()).toEqual([...players].sort());
    const ratings = board.players.map((p) => p.rating);
    expect(ratings).toEqual([...ratings].sort((a, b) => b - a));
    expect(
      board.players.every((p) => p.rounds === 2 * matchesToRank && p.inactiveSince === null),
    ).toBe(true);
  });

  it("keeps inactive players on the board, marked", async () => {
    await playMatches(matchesToRank);
    const alpha = await playerId("Alpha");
    await db()
      .prepare("UPDATE ratings SET last_played_at = '2020-01-01T00:00:00Z' WHERE player_id = ?")
      .bind(alpha)
      .run();
    const board = await get<Board>("leaderboard");
    expect(board.players).toHaveLength(4);
    expect(required(board.players.find((p) => p.id === alpha)).inactiveSince).toBe(
      "2020-01-01T00:00:00Z",
    );
  });

  it("with ?active=1 (played=inactiveAfterDays), leaves out inactive players, who still count in the places", async () => {
    await playMatches(matchesToRank);
    const before = (await get<Board>("leaderboard")).players;
    const top = required(before[0]);
    await db()
      .prepare("UPDATE ratings SET last_played_at = '2020-01-01T00:00:00Z' WHERE player_id = ?")
      .bind(top.id)
      .run();
    const board = await get<Filtered>("leaderboard?active=1");
    expect(board.filter.played).toBe(defaults.inactiveAfterDays);
    expect(board.players.map((p) => p.id)).toEqual(before.slice(1).map((p) => p.id));
    expect(board.players.map((p) => p.rank)).toEqual([2, 3, 4]);
    expect(board.matched).toBe(3);
    const open = await get<Filtered>("leaderboard");
    expect(open.filter).toEqual({ tiers: [], played: null, rounds: null, min: null, max: null });
    expect(open.matched).toBeNull();
  });

  describe("filter", () => {
    /** Four players at 2000, 1650, 1300 and 900 display, best first. */
    async function spread() {
      await playMatches(matchesToRank);
      const ids = (await get<Board>("leaderboard")).players.map((p) => p.id);
      const displays = [2000, 1650, 1300, 900];
      await db().batch(
        ids.map((id, i) =>
          db().prepare("UPDATE ratings SET display = ? WHERE player_id = ?").bind(displays[i], id),
        ),
      );
      return ids;
    }
    const ranks = async (query: string) =>
      (await get<Filtered>(`leaderboard?${query}`)).players.map((p) => [p.rank, p.rating]);

    it("picks tiers, none for below the first, each player at their place on the whole board", async () => {
      await spread();
      expect(await ranks("tier=master")).toEqual([[2, 1650]]);
      expect(await ranks("tier=Grandmaster,none")).toEqual([
        [1, 2000],
        [4, 900],
      ]);
      // A tier runs up to the next one's threshold, not into it.
      expect(await ranks("tier=apprentice")).toEqual([[3, 1300]]);
      expect(await ranks("tier=sovereign")).toEqual([]);
    });

    it("takes a rating from and to, both included", async () => {
      await spread();
      expect(await ranks("min=1300&max=1650")).toEqual([
        [2, 1650],
        [3, 1300],
      ]);
      expect(await ranks("max=1299")).toEqual([[4, 900]]);
    });

    it("takes a minimum of rated rounds, and the last played", async () => {
      const [first, second] = await spread();
      await db().prepare("UPDATE ratings SET rounds = 500 WHERE player_id = ?").bind(second).run();
      expect(await ranks("rounds=100")).toEqual([[2, 1650]]);
      await db()
        .prepare("UPDATE ratings SET last_played_at = ? WHERE player_id = ?")
        .bind(new Date(Date.now() - 10 * 86_400_000).toISOString(), first)
        .run();
      expect((await ranks("played=7")).map(([rank]) => rank)).toEqual([2, 3, 4]);
      expect((await ranks("played=30")).map(([rank]) => rank)).toEqual([1, 2, 3, 4]);
    });

    it("pages the matches and counts them all, with every filter at once", async () => {
      await spread();
      const config = { ...defaults, leaderboardPageSize: 1 };
      const page = async (n: number) => {
        const res = await handleSite(
          new Request(
            `https://example.com/api/leaderboard?tier=grandmaster,master,none&min=1000&page=${n}`,
          ),
          db(),
          config,
        );
        return await required(res).json<Filtered>();
      };
      const first = await page(1);
      expect(first).toMatchObject({
        matched: 2,
        hasMore: true,
        filter: { tiers: ["none", "master", "grandmaster"], min: 1000 },
      });
      expect(first.players.map((p) => p.rank)).toEqual([1]);
      const second = await page(2);
      expect(second).toMatchObject({ matched: 2, hasMore: false });
      expect(second.players.map((p) => p.rank)).toEqual([2]);
    });

    it("leaves alts out of the matches and the places", async () => {
      const [first] = await spread();
      await db().prepare("UPDATE players SET alt = 1 WHERE id = ?").bind(first).run();
      expect(await ranks("tier=master")).toEqual([[1, 1650]]);
    });

    it.each([
      ["tier=diamond", /tier/],
      ["played=0", /played/],
      [`played=${defaults.leaderboardFilterMaxDays + 1}`, /played/],
      ["rounds=-3", /rounds/],
      ["min=high", /min/],
      ["max=1.5", /max/],
    ])("answers 400 for %s", async (query, message) => {
      const res = await SELF.fetch(`https://example.com/api/leaderboard?${query}`);
      expect(res.status).toBe(400);
      const body = await res.json<{ error: string; message: string }>();
      expect(body.error).toBe("bad_request");
      expect(body.message).toMatch(message);
    });
  });

  it("gives each row its rating change over leaderboardChangeDays, null for a player who had no rating before", async () => {
    await playMatches(matchesToRank);
    type Changed = { id: number; rating: number; change: number | null };
    // Every match is from the last day: no one had a rating a week ago.
    expect(
      (await get<{ players: Changed[] }>("leaderboard")).players.every((p) => p.change === null),
    ).toBe(true);
    const alpha = await playerId("Alpha");
    await db()
      .prepare(
        "INSERT INTO rating_history (board, player_id, match_id, mu, sigma, display, played_at) VALUES ('eu', ?1, ?2, 25, 8, 900, '2020-01-01T00:00:00Z')",
      )
      .bind(alpha, await matchId("000000000001"))
      .run();
    const row = required(
      (await get<{ players: Changed[] }>("leaderboard")).players.find((p) => p.id === alpha),
    );
    expect(row.change).toBe(Math.round(row.rating - 900));
  });

  it("gives Rookie as the site tier only: the game's tier, which the host tool colours the top 10 by, stays null", async () => {
    await playMatches(matchesToRank);
    const [alpha, bravo] = [await playerId("Alpha"), await playerId("Bravo")];
    await db().prepare("UPDATE ratings SET display = 1200 WHERE player_id = ?").bind(alpha).run();
    await db().prepare("UPDATE ratings SET display = 1300 WHERE player_id = ?").bind(bravo).run();
    type Tiered = {
      id: number;
      tier: { label: string } | null;
      siteTier: { label: string } | null;
    };
    const board = (await get<{ players: Tiered[] }>("leaderboard")).players;
    expect(board.find((p) => p.id === alpha)).toMatchObject({
      tier: null,
      siteTier: { label: "Rookie" },
    });
    expect(board.find((p) => p.id === bravo)).toMatchObject({
      tier: { label: "Apprentice" },
      siteTier: { label: "Apprentice" },
    });
  });

  it("pages, and ranks across pages", async () => {
    await playMatches(matchesToRank);
    const config = { ...defaults, leaderboardPageSize: 3 };
    const page = async (n: string | null) => {
      const res = await handleSite(
        new Request(`https://example.com/api/leaderboard${n ? `?page=${n}` : ""}`),
        db(),
        config,
      );
      return await required(res).json<Board>();
    };
    const first = await page(null);
    expect(first.players.map((p) => p.rank)).toEqual([1, 2, 3]);
    expect(first.hasMore).toBe(true);
    const second = await page("2");
    expect(second.players.map((p) => p.rank)).toEqual([4]);
    expect(second.hasMore).toBe(false);
    expect((await page("nonsense")).page).toBe(1);
  });

  it("leaves out alt accounts, and doesn't count them in the places", async () => {
    await playMatches(matchesToRank);
    const before = (await get<Board>("leaderboard")).players;
    const [first, second] = before;
    await db().prepare("UPDATE players SET alt = 1 WHERE id = ?").bind(required(first).id).run();
    const board = (await get<Board>("leaderboard")).players;
    expect(board.map((p) => p.id)).toEqual(before.slice(1).map((p) => p.id));
    expect(board.map((p) => p.rank)).toEqual([1, 2, 3]);
    // Still rated: the alt's rating is untouched, and the others' places move up one.
    expect(
      required(
        await db()
          .prepare("SELECT display FROM ratings WHERE player_id = ?")
          .bind(required(first).id)
          .first<{ display: number }>(),
      ).display,
    ).toBe(required(first).rating);
    const { player } = await get<{ player: { rating: { rank: number | null } } }>(
      `players/${required(second).id}`,
    );
    expect(player.rating.rank).toBe(1);
  });

  it("gives the board's player count in total, kept by the rating writes, on every page and filter", async () => {
    await playMatches(matchesToRank - 1);
    expect((await get<Filtered>("leaderboard")).total).toBe(0);
    await playMatches(1);
    const config = { ...defaults, leaderboardPageSize: 3 };
    const page = async (query: string) => {
      const res = await handleSite(
        new Request(`https://example.com/api/leaderboard?${query}`),
        db(),
        config,
      );
      return await required(res).json<Filtered>();
    };
    expect(await page("page=2")).toMatchObject({ total: 4, matched: null, hasMore: false });
    expect(await page("tier=none")).toMatchObject({ total: 4 });
    // A region whose count was never stored answers null.
    await db().prepare("UPDATE rating_state SET board_players = NULL WHERE board = 'eu'").run();
    expect((await get<Filtered>("leaderboard")).total).toBeNull();
  });

  it("only answers GET", async () => {
    const res = await SELF.fetch("https://example.com/api/leaderboard", { method: "POST" });
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("GET, HEAD");
  });
});

describe("player", () => {
  it("has the rating, rank, aliases and recent matches with the rating change", async () => {
    await playMatches(matchesToRank);
    const alpha = await playerId("Alpha");
    const { player, matches } = await get<{
      player: {
        id: number;
        name: string;
        aliases: string[];
        rating: {
          rank: number;
          rating: number;
          rounds: number;
          wins: number;
          nextTier: { label: string } | null;
        };
      };
      matches: {
        id: number;
        ratingBefore: number | null;
        ratingAfter: number | null;
        void: boolean;
        legacy: boolean;
      }[];
    }>(`players/${alpha}`);

    expect(player).toMatchObject({ id: alpha, name: "Alpha", aliases: ["Alpha"] });
    expect(player.rating).toMatchObject({ rounds: 2 * matchesToRank, wins: matchesToRank });
    const board = await get<Board>("leaderboard");
    expect(player.rating.rank).toBe(required(board.players.find((p) => p.id === alpha)).rank);
    expect(player.rating.nextTier).toEqual(nextTier(player.rating.rating, defaults.tiers));

    expect(matches).toHaveLength(matchesToRank);
    expect(required(matches[0]).id).toBeGreaterThan(required(matches[1]).id);
    expect(required(matches.at(-1)).ratingBefore).toBeNull();
    expect(required(matches[0]).ratingBefore).toBe(required(matches[1]).ratingAfter);
    expect(required(matches[0]).ratingAfter).toBe(player.rating.rating);
  });

  it("has their place and rounds won in each match, as the match page has them", async () => {
    await playMatches(1);
    const alpha = await playerId("Alpha");
    const { matches } = await get<{
      matches: { id: number; place: number | null; roundWins: number }[];
    }>(`players/${alpha}`);
    const { match } = await get<{
      match: { players: { id: number; place: number; roundWins: number }[] };
    }>(`matches/${required(matches[0]).id}`);
    const there = required(match.players.find((p) => p.id === alpha));
    expect(matches[0]).toMatchObject({ place: there.place, roundWins: 1 });
    expect(there.roundWins).toBe(1);
  });

  it("pages through older matches with before", async () => {
    await playMatches(3);
    const alpha = await playerId("Alpha");
    type Page = { matches: { id: number }[]; moreMatches?: boolean; hasMore?: boolean };
    const config = { ...defaults, playerRecentMatches: 2 };
    const read = async (path: string) =>
      await required(
        await handleSite(new Request(`https://example.com/api/${path}`), db(), config),
      ).json<Page>();
    const first = await read(`players/${alpha}`);
    expect(first.matches).toHaveLength(2);
    expect(first.moreMatches).toBe(true);
    const rest = await read(`players/${alpha}/matches?before=${required(first.matches[1]).id}`);
    expect(rest).toMatchObject({ hasMore: false });
    expect(rest.matches.map((m) => m.id)).toEqual([await matchId("000000000001")]);
    expect(
      required(
        await handleSite(
          new Request(`https://example.com/api/players/${alpha}/matches?before=x`),
          db(),
          config,
        ),
      ).status,
    ).toBe(400);
  });

  it("marks an alt account, rated but with no rank", async () => {
    await playMatches(matchesToRank);
    const alpha = await playerId("Alpha");
    type Alt = { player: { alt: boolean; rating: { rank: number | null; rounds: number } } };
    expect((await get<Alt>(`players/${alpha}`)).player.alt).toBe(false);
    await db().prepare("UPDATE players SET alt = 1 WHERE id = ?").bind(alpha).run();
    const { player } = await get<Alt>(`players/${alpha}`);
    expect(player).toMatchObject({ alt: true, rating: { rank: null, rounds: 2 * matchesToRank } });
  });

  it("has no rank below minRankedRounds", async () => {
    await playMatches(1);
    const { player } = await get<{ player: { rating: { rank: number | null; rounds: number } } }>(
      `players/${await playerId("Alpha")}`,
    );
    expect(player.rating).toMatchObject({ rank: null, rounds: 2 });
  });

  it("leaves out matches that aren't public", async () => {
    await playMatches(1);
    await db().prepare("UPDATE matches SET status = 'review'").run();
    const { matches } = await get<{ matches: unknown[] }>(`players/${await playerId("Alpha")}`);
    expect(matches).toEqual([]);
  });

  it("is a 404 for an unknown or malformed id", async () => {
    expect((await SELF.fetch("https://example.com/api/players/999")).status).toBe(404);
    expect((await SELF.fetch("https://example.com/api/players/abc")).status).toBe(404);
  });
});

describe("player search", () => {
  type Search = {
    players: {
      id: number;
      name: string;
      rating: number | null;
      tier: { label: string } | null;
      matchedAlias: string | null;
    }[];
  };

  /** Players straight into D1: each with its current name, old names (seen earlier) and rating. */
  async function seed(
    list: { id: number; name: string; old?: string[]; display?: number; rounds?: number }[],
  ) {
    await db().batch(
      list.flatMap(({ id, name, old = [], display, rounds = 10 }) => [
        db().prepare("INSERT INTO players (id, name) VALUES (?, ?)").bind(id, name),
        ...[name, ...old].map((alias, i) =>
          db()
            .prepare(
              "INSERT INTO aliases (player_id, name, name_key, first_seen_at, last_seen_at) VALUES (?1, ?2, ?3, ?4, ?4)",
            )
            .bind(
              id,
              alias,
              alias.toLowerCase(),
              `2026-09-${String(20 - i).padStart(2, "0")}T00:00:00Z`,
            ),
        ),
        ...(display === undefined
          ? []
          : [
              db()
                .prepare(
                  "INSERT INTO ratings (board, player_id, mu, sigma, display, rounds, wins, last_played_at) VALUES ('eu', ?, 25, 8, ?, ?, 0, ?)",
                )
                .bind(id, display, rounds, new Date().toISOString()),
            ]),
      ]),
    );
  }

  const search = (text: string) => get<Search>(`players?search=${encodeURIComponent(text)}`);

  it("puts exact names first, then names starting with the text, then the rest, each by rating", async () => {
    await seed([
      { id: 1, name: "Kenzo", display: 1200 },
      { id: 2, name: "Kenzo2", display: 1700 },
      { id: 3, name: "kenzoni", display: 1400 },
      { id: 4, name: "BigKenzo", display: 1900 },
      { id: 5, name: "Unrated Kenzo" },
      { id: 6, name: "Alpha", display: 2000 },
    ]);
    const { players: found } = await search("KENZO");
    expect(found.map((p) => p.id)).toEqual([1, 2, 3, 4, 5]);
    expect(found[0]).toEqual({
      id: 1,
      name: "Kenzo",
      rating: 1200,
      tier: null,
      siteTier: { label: "Rookie", color: [143, 211, 202], threshold: 1000 },
      matchedAlias: null,
    });
    expect(required(found[1]).tier?.label).toBe("Master");
    expect(found[4]).toMatchObject({ rating: null, tier: null });
  });

  it("finds a player by an old name, saying which, and lists them once", async () => {
    await seed([
      { id: 1, name: "Newname", old: ["Kenzo", "Kenzo old"], display: 1500 },
      { id: 2, name: "Kenzo fan", old: ["kenzo fan 2"], display: 1300 },
    ]);
    const { players: found } = await search("kenzo");
    expect(found.map((p) => [p.id, p.name, p.matchedAlias])).toEqual([
      [1, "Newname", "Kenzo"],
      [2, "Kenzo fan", null],
    ]);
  });

  it("gives no tier below minRankedRounds", async () => {
    await seed([{ id: 1, name: "Rookie", display: 1700, rounds: defaults.minRankedRounds - 1 }]);
    expect((await search("rook")).players[0]).toMatchObject({ rating: 1700, tier: null });
  });

  it("answers at most playerSearchLimit players", async () => {
    await seed([1, 2, 3, 4].map((id) => ({ id, name: `Player ${id}`, display: 1000 + id })));
    const res = await handleSite(
      new Request("https://example.com/api/players?search=player"),
      db(),
      { ...defaults, playerSearchLimit: 3 },
    );
    expect((await required(res).json<Search>()).players.map((p) => p.id)).toEqual([4, 3, 2]);
  });

  it("needs playerSearchMinLength characters", async () => {
    await seed([{ id: 1, name: "K" }]);
    for (const path of ["players", "players?search=", "players?search=%20k%20"]) {
      const res = await SELF.fetch(`https://example.com/api/${path}`);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: "bad_request" });
    }
    expect((await search("zz")).players).toEqual([]);
  });

  it("only answers GET", async () => {
    expect(
      (await SELF.fetch("https://example.com/api/players?search=ab", { method: "POST" })).status,
    ).toBe(405);
  });
});

describe("how ranked works", () => {
  it("answers the tiers and numbers from the config", async () => {
    const body = await get<{
      tiers: { label: string; threshold: number; siteOnly: boolean }[];
      minRankedRounds: number;
      tournament: { maxLoss: { below: number | null }[] };
    }>("rules");
    expect(body.tiers.map((t) => [t.label, t.threshold, t.siteOnly])).toEqual(
      defaults.tiers.map((t) => [t.label, t.threshold, t.siteOnly === true]),
    );
    expect(body.minRankedRounds).toBe(defaults.minRankedRounds);
    expect(required(body.tournament.maxLoss.at(-1)).below).toBeNull();
  });
});

describe("recent matches", () => {
  type Recent = {
    region: string;
    hasMore: boolean;
    matches: {
      id: number;
      void: boolean;
      players: {
        id: number;
        name: string;
        place: number;
        roundWins: number;
        ratingBefore: number | null;
        ratingAfter: number | null;
      }[];
    }[];
  };

  it("lists the region's public matches, newest first, with each player's place as on the match page", async () => {
    await playMatches(3);
    const ids = [
      await matchId("000000000003"),
      await matchId("000000000002"),
      await matchId("000000000001"),
    ];
    await db().prepare("UPDATE matches SET status = 'void' WHERE id = ?").bind(ids[1]).run();
    await db().prepare("UPDATE matches SET status = 'review' WHERE id = ?").bind(ids[2]).run();
    const body = await get<Recent>("recent?region=eu");
    expect(body).toMatchObject({ region: "eu", hasMore: false });
    expect(body.matches.map((m) => [m.id, m.void])).toEqual([
      [ids[0], false],
      [ids[1], true],
    ]);

    const { match } = await get<{
      match: { players: { id: number; place: number; roundWins: number }[] };
    }>(`matches/${ids[0]}`);
    const shown = required(body.matches[0]).players;
    expect(shown.map((p) => p.place)).toEqual([...shown.map((p) => p.place)].sort((a, b) => a - b));
    expect(shown).toHaveLength(match.players.length);
    for (const p of shown)
      expect(p).toMatchObject({
        place: required(match.players.find((o) => o.id === p.id)).place,
        roundWins: required(match.players.find((o) => o.id === p.id)).roundWins,
      });
    expect(required(shown.find((p) => p.name === "Alpha")).ratingAfter).toEqual(expect.any(Number));
    expect((await get<Recent>("recent?region=na")).matches).toEqual([]);
  });

  it("pages with before", async () => {
    await playMatches(3);
    const config = { ...defaults, recentMatchesPageSize: 2 };
    const read = async (path: string) =>
      await required(
        await handleSite(new Request(`https://example.com/api/${path}`), db(), config),
      ).json<Recent>();
    const first = await read("recent");
    expect(first.matches).toHaveLength(2);
    expect(first.hasMore).toBe(true);
    const rest = await read(`recent?before=${required(first.matches[1]).id}`);
    expect(rest).toMatchObject({ hasMore: false });
    expect(rest.matches.map((m) => m.id)).toEqual([await matchId("000000000001")]);
    expect(
      required(
        await handleSite(new Request("https://example.com/api/recent?before=x"), db(), config),
      ).status,
    ).toBe(400);
  });

  it("asks for fewer with limit, never more than a page", async () => {
    await playMatches(3);
    const config = { ...defaults, recentMatchesPageSize: 2 };
    const read = async (path: string) =>
      await required(
        await handleSite(new Request(`https://example.com/api/${path}`), db(), config),
      ).json<Recent>();
    expect(await read("recent?limit=1")).toMatchObject({
      hasMore: true,
      matches: [{ id: await matchId("000000000003") }],
    });
    expect((await read("recent?limit=50")).matches).toHaveLength(2);
    expect(
      required(
        await handleSite(new Request("https://example.com/api/recent?limit=0"), db(), config),
      ).status,
    ).toBe(400);
  });

  it("lists one player's matches with player, paging with before, in that player's region", async () => {
    await playMatches(2);
    const res = await SELF.fetch("https://example.com/api/upload", {
      method: "POST",
      body: matchLog({ key: "000000000900", players: ["Echo", "Bravo", "Charlie", "Delta"] }),
      headers: {
        Authorization: `Bearer ${token}`,
        "X-Log-Started-At": new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      },
    });
    expect(res.status).toBe(200);
    const [alpha, echo] = [await playerId("Alpha"), await playerId("Echo")];
    const alphaMatches = (
      await db()
        .prepare(
          "SELECT DISTINCT match_id AS id FROM match_players WHERE player_id = ? ORDER BY match_id DESC",
        )
        .bind(alpha)
        .all<{ id: number }>()
    ).results.map((r) => r.id);
    expect(alphaMatches).toHaveLength(2);

    const config = { ...defaults, recentMatchesPageSize: 1 };
    const read = async (path: string) =>
      await required(
        await handleSite(new Request(`https://example.com/api/${path}`), db(), config),
      ).json<Recent & { player: { id: number; name: string } }>();
    const first = await read(`recent?player=${alpha}`);
    expect(first).toMatchObject({
      region: "eu",
      player: { id: alpha, name: "Alpha" },
      hasMore: true,
    });
    expect(first.matches.map((m) => m.id)).toEqual([alphaMatches[0]]);
    expect(
      required(first.matches[0])
        .players.map((p) => p.name)
        .sort(),
    ).toEqual(["Alpha", "Bravo", "Charlie", "Delta"]);
    const rest = await read(`recent?player=${alpha}&before=${required(first.matches[0]).id}`);
    expect(rest).toMatchObject({ hasMore: false });
    expect(rest.matches.map((m) => m.id)).toEqual([alphaMatches[1]]);

    expect((await get<Recent>(`recent?player=${echo}`)).matches.map((m) => m.id)).toEqual([
      await matchId("000000000900"),
    ]);
    // Without a player the answer has none.
    expect(await get<Recent>("recent")).not.toHaveProperty("player");
    expect(
      await get<Recent & { player: unknown }>(`recent?region=na&player=${alpha}`),
    ).toMatchObject({ region: "na", player: { id: alpha }, matches: [] });
    expect((await SELF.fetch("https://example.com/api/recent?player=x")).status).toBe(400);
    expect((await SELF.fetch("https://example.com/api/recent?player=999999")).status).toBe(404);
  });
});

describe("match", () => {
  type MatchBody = {
    match: {
      id: number;
      void: boolean;
      complete: boolean;
      players: {
        id: number;
        name: string;
        rounds: number;
        wins: number;
        ratingBefore: number | null;
        ratingAfter: number | null;
      }[];
      rounds: {
        number: number;
        result: string;
        rated: boolean;
        winner: number | null;
        placements: { playerId: number; name: string; position: number | null; left: boolean }[];
      }[];
    };
  };

  it("has the players, the rounds and their finishing order, in player ids", async () => {
    await playMatches(1);
    const id = await matchId("000000000001");
    const ids = Object.fromEntries(
      await Promise.all(players.map(async (n) => [n, await playerId(n)] as const)),
    );
    const { match } = await get<MatchBody>(`matches/${id}`);

    expect(match).toMatchObject({ id, void: false, complete: true });
    expect(match.rounds.map((r) => [r.number, r.result, r.rated, r.winner])).toEqual([
      [1, "WIN", true, ids.Alpha],
      [2, "WIN", true, ids.Bravo],
    ]);
    // matchLog: the first one out finishes last.
    expect(required(match.rounds[0]).placements.map((p) => p.name)).toEqual([
      "Alpha",
      "Delta",
      "Charlie",
      "Bravo",
    ]);
    expect(required(match.rounds[1]).placements.map((p) => p.name)).toEqual([
      "Bravo",
      "Delta",
      "Charlie",
      "Alpha",
    ]);
    expect(required(match.rounds[1]).placements.map((p) => p.position)).toEqual([1, 2, 3, 4]);

    const alpha = required(match.players.find((p) => p.name === "Alpha"));
    expect(alpha).toMatchObject({ id: ids.Alpha, rounds: 2, wins: 1, ratingBefore: null });
    expect(alpha.ratingAfter).toEqual(expect.any(Number));
  });

  type Changes = {
    match: {
      ratingChanges: boolean;
      players: {
        id: number;
        ratingBefore: number | null;
        ratingAfter: number | null;
        ratingAfterRounds: number | null;
      }[];
      rounds: {
        rated: boolean;
        placements: { playerId: number; position: number | null; ratingChange: number | null }[];
      }[];
    };
  };

  it("gives each rated round's rating change, adding up with the rest to the match's change", async () => {
    await playMatches(2);
    const { match } = await get<Changes>(`matches/${await matchId("000000000002")}`);
    expect(match.ratingChanges).toBe(true);
    for (const p of match.players) {
      const rounds = match.rounds
        .flatMap((r) => r.placements.filter((x) => x.playerId === p.id))
        .map((x) => x.ratingChange ?? 0);
      expect(rounds.reduce((a, b) => a + b, 0) + required(p.ratingAfterRounds)).toBe(
        required(p.ratingAfter) - required(p.ratingBefore),
      );
    }
    // The round winner gains.
    expect(required(required(match.rounds[0]).placements[0]).ratingChange).toBeGreaterThan(0);
  });

  it("gives no round changes past roundChangesMaxRatedRounds, or when the replay doesn't land on the stored ratings", async () => {
    await playMatches(1);
    const id = await matchId("000000000001");
    const read = async (config = defaults) =>
      (
        await required(
          await handleSite(new Request(`https://example.com/api/matches/${id}`), db(), config),
        ).json<Changes>()
      ).match;
    expect((await read()).ratingChanges).toBe(true);
    const capped = await read({ ...defaults, roundChangesMaxRatedRounds: 1 });
    expect(capped.ratingChanges).toBe(false);
    expect(required(required(capped.rounds[0]).placements[0]).ratingChange).toBeNull();
    expect(required(capped.players[0]).ratingAfterRounds).toBeNull();
    await db()
      .prepare("UPDATE rating_history SET display = display + 1 WHERE match_id = ?")
      .bind(id)
      .run();
    expect((await read()).ratingChanges).toBe(false);
  });

  it("marks a void match, and hides one in review", async () => {
    await playMatches(2);
    const [first, second] = [await matchId("000000000001"), await matchId("000000000002")];
    await db().prepare("UPDATE matches SET status = 'void' WHERE id = ?").bind(first).run();
    await db().prepare("UPDATE matches SET status = 'review' WHERE id = ?").bind(second).run();
    expect((await get<MatchBody>(`matches/${first}`)).match.void).toBe(true);
    expect((await SELF.fetch(`https://example.com/api/matches/${second}`)).status).toBe(404);
  });
});

describe("pages", () => {
  it.each([
    ["/", /src="\/build\/chunks\/leaderboard-[A-Z0-9]{8}\.js"/],
    ["/player?id=1", /src="\/build\/chunks\/player-[A-Z0-9]{8}\.js"/],
    ["/match?id=1", /src="\/build\/chunks\/match-[A-Z0-9]{8}\.js"/],
  ])("serves %s", async (path, marker) => {
    const res = await SELF.fetch(`https://example.com${path}`);
    expect(res.status).toBe(200);
    expect(await res.text()).toMatch(marker);
  });
});

describe("server", () => {
  it("says whether this is the test server", async () => {
    expect(await (await SELF.fetch("https://example.com/api/server")).json()).toEqual({
      testServer: false,
      regions: defaults.regions,
      ratingsUpdating: [],
    });
    const res = await handleSite(new Request("https://example.com/api/server"), db(), {
      ...defaults,
      testServer: true,
    });
    expect(await required(res).json()).toMatchObject({ testServer: true });
  });

  it("lists the regions whose ratings are being recomputed", async () => {
    await db().prepare("INSERT OR IGNORE INTO rating_state (board) VALUES ('eu'), ('na')").run();
    await db()
      .prepare(
        "UPDATE rating_state SET stale_played_at = '', stale_match_id = 0 WHERE board = 'na'",
      )
      .run();
    const res = await handleSite(new Request("https://example.com/api/server"), db(), defaults);
    expect(await required(res).json()).toMatchObject({ ratingsUpdating: ["na"] });
  });
});
