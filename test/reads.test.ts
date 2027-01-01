import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { listPlayerDuelsBetween } from "../src/duels/store";
import { defaults } from "../src/config";
import {
  readHistory,
  readNoLongerAccepted,
  readRatingsBefore,
  readUnrated,
} from "../src/rating/store";
import { readRecordsInput } from "../src/records/store";
import {
  listFormRounds,
  listForSitemap,
  listMatchTotals,
  listPlayerMatches,
  listRanked,
  listRatedRegions,
  listRivals,
  rankOf,
} from "../src/site/store";
import { required } from "../src/defined";

/**
 * The free plan reads 5 million rows a day (docs/database.md), so a query that should seek a few rows
 * must not walk a table. Each test fills a table with filler for other players and checks how many
 * rows the query read (`meta.rows_read`), as the pair totals test does.
 */
const db = () => env.DB;

/** `env.DB` that adds up the rows each `.all()` read. */
function counting() {
  const counter = { rows: 0 };
  const wrapped = {
    prepare: (sql: string) => {
      const statement = db().prepare(sql);
      return {
        bind: (...values: unknown[]) => {
          const bound = statement.bind(...values);
          return {
            all: async () => {
              const result = await bound.all();
              counter.rows += result.meta.rows_read;
              return result;
            },
          };
        },
      };
    },
  } as unknown as D1Database;
  return { db: wrapped, counter };
}

/** `env.DB` that adds up the rows every statement read, alone (`.all()`) or in a batch. */
function countingAll() {
  const counter = { rows: 0 };
  const count = <T extends { meta: { rows_read: number } }>(result: T): T => {
    counter.rows += result.meta.rows_read;
    return result;
  };
  const wrapped = {
    prepare: (sql: string) => ({
      bind: (...values: unknown[]) => {
        const bound = db()
          .prepare(sql)
          .bind(...values);
        const all = bound.all.bind(bound);
        return Object.assign(bound, { all: async () => count(await all()) });
      },
    }),
    batch: async (statements: D1PreparedStatement[]) => (await db().batch(statements)).map(count),
  } as unknown as D1Database;
  return { db: wrapped, counter };
}

beforeEach(async () => {
  await db().batch(
    [
      "pair_stats",
      "rating_history",
      "ratings",
      "round_players",
      "rounds",
      "match_players",
      "matches",
      "uploads",
      "players",
    ].map((t) => db().prepare(`DELETE FROM ${t}`)),
  );
  await db().batch([
    // Players 1 to 3000, each rated on both boards and with a history row in a match they all share.
    db().prepare(
      `INSERT INTO players (id, name) WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000) SELECT i, 'P' || i FROM n`,
    ),
    db().prepare(
      `INSERT INTO ratings (board, player_id, mu, sigma, display, rounds, wins)
       WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000) SELECT 'eu', i, 25, 8, 1000, 5, 1 FROM n`,
    ),
    db().prepare(
      `INSERT INTO ratings (board, player_id, mu, sigma, display, rounds, wins)
       WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000) SELECT 'na', i, 25, 8, 1000, 5, 1 FROM n`,
    ),
  ]);
});

describe("reads stay small", () => {
  it("reads a leaderboard once for the sitemap: each rating and its player", async () => {
    const { db: counted, counter } = countingAll();
    const { players } = await listForSitemap(counted, ["eu"], 3);
    expect(players).toHaveLength(3000);
    expect(counter.rows).toBeLessThan(6100);
  });

  it("finds a player's regions by seeks, not by a scan of ratings", async () => {
    await db().prepare("DELETE FROM ratings WHERE board = 'na' AND player_id = 7").run();
    const { db: counted, counter } = counting();
    expect(await listRatedRegions(counted, 7, ["eu", "na"])).toEqual(["eu"]);
    expect(counter.rows).toBeLessThan(50);
  });

  it("reads the rating before a match from the asked players' own history", async () => {
    // 3,000 players with a history row each in 40 matches: a walk of the board's history reads 120,000.
    await db().batch([
      db().prepare(
        "INSERT OR IGNORE INTO hosts (id, name, token_hash, trust, region) VALUES (1, 'host', 'abc', 'trusted', 'eu')",
      ),
      db().prepare(
        "INSERT OR IGNORE INTO uploads (id, host_id, content_hash, raw_log, raw_size, status) VALUES (1, 1, 'h', x'010203', 3, 'parsed')",
      ),
      db().prepare(
        `INSERT INTO matches (id, upload_id, host_id, match_key, line_count, format, game_version, status, region, played_at, complete)
         WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 40)
         SELECT i, 1, 1, 'k' || i, 1, 1, '1.3.3R', 'accepted', 'eu', '2026-01-' || printf('%02d', i) || 'T00:00:00.000Z', 1 FROM n`,
      ),
      db().prepare(
        `INSERT INTO rating_history (board, player_id, match_id, played_at, mu, sigma, display, rounds, wins)
         WITH RECURSIVE p(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM p WHERE i < 3000), m(j) AS (SELECT 1 UNION ALL SELECT j + 1 FROM m WHERE j < 40)
         SELECT 'eu', i, j, '2026-01-' || printf('%02d', j) || 'T00:00:00.000Z', 25, 8, 1000 + j, j, 0 FROM p, m`,
      ),
    ]);
    const { db: counted, counter } = counting();
    const before = await readRatingsBefore(counted, "eu", [1, 2, 3], {
      id: 21,
      playedAt: "2026-01-21T00:00:00.000Z",
    });
    expect(before.size).toBe(3);
    expect(before.get(1)?.rounds).toBe(20);
    expect(counter.rows).toBeLessThan(200);
  });

  it("reads a few matches' history through the match, not the whole board", async () => {
    // 300 players with a history row each in 40 matches: a walk of the board's history reads 12,000.
    await db().batch([
      db().prepare(
        "INSERT OR IGNORE INTO hosts (id, name, token_hash, trust, region) VALUES (1, 'host', 'abc', 'trusted', 'eu')",
      ),
      db().prepare(
        "INSERT OR IGNORE INTO uploads (id, host_id, content_hash, raw_log, raw_size, status) VALUES (1, 1, 'h', x'010203', 3, 'parsed')",
      ),
      db().prepare(
        `INSERT INTO matches (id, upload_id, host_id, match_key, line_count, format, game_version, status, region, played_at, complete)
         WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 40)
         SELECT i, 1, 1, 'k' || i, 1, 1, '1.3.3R', 'accepted', 'eu', '2026-01-' || printf('%02d', i) || 'T00:00:00.000Z', 1 FROM n`,
      ),
      db().prepare(
        `INSERT INTO rating_history (board, player_id, match_id, played_at, mu, sigma, display, rounds, wins)
         WITH RECURSIVE p(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM p WHERE i < 300), m(j) AS (SELECT 1 UNION ALL SELECT j + 1 FROM m WHERE j < 40)
         SELECT 'eu', i, j, '2026-01-' || printf('%02d', j) || 'T00:00:00.000Z', 25, 8, 1000 + (i * 7 + j) % 50, j, 0 FROM p, m`,
      ),
    ]);
    const { db: counted, counter } = counting();
    const history = await readHistory(counted, "eu", [21, 22]);
    // The primary key's order: by player, then when.
    expect(history.map((h) => [h.playerId, h.matchId])).toEqual(
      Array.from({ length: 300 }, (_, i) => [
        [i + 1, 21],
        [i + 1, 22],
      ]).flat(),
    );
    expect(counter.rows).toBeLessThan(1500);
  });

  it("ranks a player's rivals from one read of their pairs, as the window functions did", async () => {
    // Player 1 against 400 opponents, with ties, zeros and opponents only killed or only killing.
    await db()
      .prepare(
        `INSERT INTO pair_stats (region, player_id, opponent_id, rounds, ahead, kills, deaths)
       WITH RECURSIVE n(i) AS (SELECT 2 UNION ALL SELECT i + 1 FROM n WHERE i < 401)
       SELECT 'eu', 1, i, i % 9, 0, (i * 7) % 13, (i * 5) % 11 FROM n`,
      )
      .run();
    // The query it replaces, for the expected answer.
    const { results } = await db()
      .prepare(
        `SELECT s.opponent_id AS id, p.name, s.kills, s.deaths, s.rounds, s.byKills, s.byDeaths, s.totalKills, s.totalDeaths
         FROM (
           SELECT opponent_id, kills, deaths, rounds,
             ROW_NUMBER() OVER (ORDER BY kills DESC, opponent_id) AS byKills,
             ROW_NUMBER() OVER (ORDER BY deaths DESC, opponent_id) AS byDeaths,
             sum(kills) OVER () AS totalKills, sum(deaths) OVER () AS totalDeaths
           FROM pair_stats WHERE region = ?1 AND player_id = ?2 AND (kills > 0 OR deaths > 0)
         ) s JOIN players p ON p.id = s.opponent_id
         WHERE (s.byKills <= ?3 AND s.kills > 0) OR (s.byDeaths <= ?3 AND s.deaths > 0)`,
      )
      .bind("eu", 1, 5)
      .all<{
        id: number;
        name: string;
        kills: number;
        deaths: number;
        rounds: number;
        byKills: number;
        byDeaths: number;
        totalKills: number;
        totalDeaths: number;
      }>();
    const pick = (count: "kills" | "deaths", rank: "byKills" | "byDeaths") =>
      results
        .filter((r) => r[count] > 0 && r[rank] <= 5)
        .sort((a, b) => a[rank] - b[rank])
        .map((r) => ({ id: r.id, name: r.name, kills: r[count], rounds: r.rounds }));
    const { db: counted, counter } = counting();
    const rivals = await listRivals(counted, "eu", 1, 5);
    expect(rivals).toEqual({
      mostEliminated: pick("kills", "byKills"),
      mostEliminatedBy: pick("deaths", "byDeaths"),
      eliminations: { kills: results[0]?.totalKills, deaths: results[0]?.totalDeaths },
    });
    expect(rivals.mostEliminated).toHaveLength(5);
    // About 400 pairs and the shown names: the window functions read each pair about 4 times.
    expect(counter.rows).toBeLessThan(450);
    expect(await listRivals(db(), "eu", 2, 5)).toEqual({
      mostEliminated: [],
      mostEliminatedBy: [],
      eliminations: { kills: 0, deaths: 0 },
    });
  });

  it("ranks the career records from one read of the board's ratings, as the sorts did", async () => {
    // 3,000 rated players: ties, zeros, and a different order for each column.
    await db()
      .prepare(
        "UPDATE ratings SET best_streak = (player_id * 7) % 23, rounds = (player_id * 11) % 997, wins = (player_id * 3) % 101 WHERE board = 'eu'",
      )
      .run();
    const top = defaults.recordsTop;
    // The queries it replaces, for the expected answer.
    const career = async (column: string) =>
      (
        await db()
          .prepare(
            `SELECT r.${column} AS value, r.player_id AS id, p.name FROM ratings r JOIN players p ON p.id = r.player_id
             WHERE r.board = 'eu' AND r.${column} > 0 ORDER BY r.${column} DESC, r.player_id LIMIT ?1`,
          )
          .bind(top)
          .all<{ value: number; id: number; name: string }>()
      ).results.map(({ value, id, name }) => ({ value, player: { id, name } }));
    const { db: counted, counter } = countingAll();
    const input = await readRecordsInput(
      counted,
      "eu",
      "2026-01-01",
      new Date("2026-02-01T00:00:00Z"),
      defaults,
    );
    expect(input.records.winStreak).toEqual(await career("best_streak"));
    expect(input.records.mostRounds).toEqual(await career("rounds"));
    expect(input.records.mostWins).toEqual(await career("wins"));
    expect(input.records.mostRounds).toHaveLength(top);
    // The board once, and the holders' names: a sort per column read it about 5 times.
    expect(counter.rows).toBeLessThan(4000);
  });

  it("adds up each player's log ids in a match without a sort, as GROUP BY did", async () => {
    // 30 matches of 8 log ids; a player rejoins under a second log id in every third match.
    await db().batch([
      db().prepare(
        "INSERT OR IGNORE INTO hosts (id, name, token_hash, trust, region) VALUES (1, 'host', 'abc', 'trusted', 'eu')",
      ),
      db().prepare(
        "INSERT OR IGNORE INTO uploads (id, host_id, content_hash, raw_log, raw_size, status) VALUES (1, 1, 'h', x'010203', 3, 'parsed')",
      ),
      db().prepare(
        `INSERT INTO matches (id, upload_id, host_id, match_key, line_count, format, game_version, status, region, played_at, complete)
         WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 30)
         SELECT i, 1, 1, 'k' || i, 1, 1, '1.3.3R', 'accepted', 'eu', '2026-01-01T00:00:00.000Z', 1 FROM n`,
      ),
      db().prepare(
        `INSERT INTO match_players (match_id, log_id, player_id, name, join_time, round_wins, kills)
         WITH RECURSIVE m(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM m WHERE i < 30), l(j) AS (SELECT 1 UNION ALL SELECT j + 1 FROM l WHERE j < 8)
         SELECT i, j, CASE WHEN j = 8 AND i % 3 = 0 THEN 190 + i % 4 ELSE 200 - j * 10 + i % 4 END, 'P', 0, (i + j) % 5, (i * j) % 7 FROM m, l`,
      ),
    ]);
    const ids = [29, 3, 12, 7, 30, 18];
    const { results: expected } = await db()
      .prepare(
        `SELECT match_id AS matchId, player_id AS playerId, SUM(round_wins) AS roundWins, SUM(kills) AS kills
         FROM match_players WHERE match_id IN (SELECT value FROM json_each(?1)) GROUP BY match_id, player_id`,
      )
      .bind(JSON.stringify(ids))
      .all();
    const { db: counted, counter } = counting();
    expect(await listMatchTotals(counted, ids)).toEqual(expected);
    expect(expected.length).toBeLessThan(ids.length * 8);
    // The rows once, and a seek a match: with the sort, about twice that.
    expect(counter.rows).toBeLessThan(ids.length * 8 * 1.5);
  });

  it("finds the unrated matches through their own index, not every accepted match", async () => {
    // 400 accepted matches, all rated but 3.
    await db().batch([
      db().prepare(
        "INSERT OR IGNORE INTO hosts (id, name, token_hash, trust, region) VALUES (1, 'host', 'abc', 'trusted', 'eu')",
      ),
      db().prepare(
        "INSERT OR IGNORE INTO uploads (id, host_id, content_hash, raw_log, raw_size, status) VALUES (1, 1, 'h', x'010203', 3, 'parsed')",
      ),
      db().prepare(
        `INSERT INTO matches (id, upload_id, host_id, match_key, line_count, format, game_version, status, region, played_at, complete, rated_at)
         WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 400)
         SELECT i, 1, 1, 'k' || i, 1, 1, '1.3.3R', 'accepted', 'eu', '2026-01-01T00:00:' || printf('%02d', i % 7) || '.000Z', 1,
           CASE WHEN i IN (48, 120, 300) THEN NULL ELSE '2026-01-02T00:00:00Z' END FROM n`,
      ),
    ]);
    const { db: counted, counter } = counting();
    expect((await readUnrated(counted, "eu")).map((m) => m.id)).toEqual([120, 48, 300]);
    expect(counter.rows).toBeLessThan(20);
  });

  it("counts a player's place with one row per player above, the alts taken off from their own rows", async () => {
    // 3,000 players on the board, every 3rd short of minRankedRounds, ties on display, and alts above and below.
    await db().batch([
      db().prepare(
        "UPDATE ratings SET display = 1000 + (player_id * 37) % 1500, rounds = CASE WHEN player_id % 3 = 0 THEN 2 ELSE 50 END WHERE board = 'eu'",
      ),
      db().prepare("UPDATE players SET alt = 1 WHERE id IN (2, 5, 7, 11, 13, 999, 2999)"),
    ]);
    const rating = await db()
      .prepare(
        "SELECT player_id AS playerId, display, rounds FROM ratings WHERE board = 'eu' AND player_id = 1000",
      )
      .first<{ playerId: number; display: number; rounds: number }>();
    // The query it replaces, for the expected answer.
    const expected = await db()
      .prepare(
        `SELECT COUNT(*) + 1 AS rank FROM ratings WHERE board = 'eu' AND rounds >= 3 AND (display > ?1 OR (display = ?1 AND player_id < ?2))
           AND player_id NOT IN (SELECT id FROM players WHERE alt = 1)`,
      )
      .bind(required(rating).display, required(rating).playerId)
      .first<{ rank: number }>();
    const { db: counted, counter } = countingAll();
    expect(await rankOf(counted, "eu", rating as never, 3)).toBe(required(expected).rank);
    // Each player above once (the NOT IN read them twice), and the alts.
    const passed = required(
      await db()
        .prepare("SELECT COUNT(*) AS n FROM ratings WHERE board = 'eu' AND display >= ?1")
        .bind(required(rating).display)
        .first<{ n: number }>(),
    ).n;
    expect(counter.rows).toBeLessThan(passed * 1.2 + 20);
    counter.rows = 0;
    const ranked = await listRanked(counted, "eu", [1000, 2, 4, 1001], 3);
    expect(
      ranked.map((r) => [r.playerId, r.rank]).sort((a, b) => required(a[0]) - required(b[0])),
    ).toEqual(
      await Promise.all(
        [4, 1000, 1001].map(async (id) => [
          id,
          await rankOf(
            db(),
            "eu",
            (await db()
              .prepare(
                "SELECT player_id AS playerId, display FROM ratings WHERE board = 'eu' AND player_id = ?1",
              )
              .bind(id)
              .first()) as never,
            3,
          ),
        ]),
      ),
    );
    expect(ranked.find((r) => r.playerId === 1000)?.rank).toBe(required(expected).rank);
  });

  it("finds a player's duels among a page of their matches from that id range only", async () => {
    // Player 1 in 400 matches, none a duel: the page's range is the last 20.
    await db().batch([
      db().prepare(
        "INSERT OR IGNORE INTO hosts (id, name, token_hash, trust, region) VALUES (1, 'host', 'abc', 'trusted', 'eu')",
      ),
      db().prepare(
        "INSERT OR IGNORE INTO uploads (id, host_id, content_hash, raw_log, raw_size, status) VALUES (1, 1, 'h', x'010203', 3, 'parsed')",
      ),
      db().prepare(
        `INSERT INTO matches (id, upload_id, host_id, match_key, line_count, format, game_version, status, region, played_at, complete)
         WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 400)
         SELECT i, 1, 1, 'k' || i, 1, 1, '1.3.3R', 'accepted', 'eu', '2026-01-01T00:00:00.000Z', 1 FROM n`,
      ),
      db().prepare(
        `INSERT INTO match_players (match_id, log_id, player_id, name, join_time)
         WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 400) SELECT i, 1, 1, 'P1', 0 FROM n`,
      ),
    ]);
    const { db: counted, counter } = counting();
    expect(await listPlayerDuelsBetween(counted, "eu", 1, null, 380, 21)).toEqual([]);
    expect(counter.rows).toBeLessThan(60);
  });

  it("reads only the asked range or page, not every match", async () => {
    // Player 1 in 400 matches, every 40th voided.
    const at = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString();
    await db().batch([
      db().prepare(
        "INSERT OR IGNORE INTO hosts (id, name, token_hash, trust, region) VALUES (1, 'host', 'abc', 'trusted', 'eu')",
      ),
      db().prepare(
        "INSERT OR IGNORE INTO uploads (id, host_id, content_hash, raw_log, raw_size, status) VALUES (1, 1, 'h', x'010203', 3, 'parsed')",
      ),
      db()
        .prepare(
          `INSERT INTO matches (id, upload_id, host_id, match_key, line_count, format, game_version, status, region, played_at, complete, rated_at)
           SELECT value ->> 0, 1, 1, 'k' || (value ->> 0), 1, 1, '1.3.3R', iif((value ->> 0) % 40 = 0, 'void', 'accepted'), 'eu', value ->> 1, 1, '2026-02-01T00:00:00Z'
           FROM json_each(?)`,
        )
        .bind(JSON.stringify(Array.from({ length: 400 }, (_, i) => [i + 1, at(i + 1)]))),
      db().prepare(
        "INSERT INTO match_players (match_id, log_id, player_id, name, join_time) SELECT id, 1, 1, 'P1', 0 FROM matches",
      ),
    ]);
    const { db: counted, counter } = counting();
    const ref = (id: number) => ({ id, playedAt: at(id) });
    expect(await readNoLongerAccepted(counted, "eu", ref(30), ref(60))).toEqual([40]);
    expect(counter.rows).toBeLessThan(80);
    expect(await readNoLongerAccepted(counted, "eu", ref(350), null)).toEqual([360, 400]);

    counter.rows = 0;
    const page = await listPlayerMatches(counted, "eu", 1, 10);
    expect(page.map((m) => m.id)).toEqual([400, 399, 398, 397, 396, 395, 394, 393, 392, 391]);
    expect((await listPlayerMatches(db(), "eu", 1, 2, 391)).map((m) => m.id)).toEqual([390, 389]);
    expect(counter.rows).toBeLessThan(120);
  });

  it("is empty for a player with no history in the region", async () => {
    expect(await listFormRounds(db(), "eu", 1, 20)).toEqual([]);
  });
});
