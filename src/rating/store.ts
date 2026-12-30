import type { Duel, HistoryEntry, PlayerRating, RatingMatch } from "./engine";
import type { RatingWrites, StoredRating } from "./plan";
import { defined, required } from "../defined";

/**
 * The ratings' D1 queries. Every rating write is one `db.batch` that starts with `lockStatement`:
 * if another write landed since the caller read `rating_state.version`, the whole batch fails and
 * nothing is written (`isConflict`).
 */

/**
 * Each region is a leaderboard of its own (#47): the `board` of `ratings`, `rating_history` and
 * `rating_state` is the region id, and a region's ratings only read its own matches. Tourney matches
 * are on their region's board, marked `tournament` (docs/rating.md).
 */

/** A match's place in play order. */
export interface MatchRef {
  id: number;
  playedAt: string;
}

/** Recompute everything: before every match. */
export const fromStart: MatchRef = { id: 0, playedAt: "" };

export interface RatingState {
  version: number;
  /** Re-rate from this match on. `null`: the ratings are up to date. */
  staleFrom: MatchRef | null;
}

export interface CandidateMatch extends MatchRef {
  complete: boolean;
  rated: boolean;
  /** An admin marked it as a tournament: its standings are rated too, with its own caps (docs/rating.md). */
  tournament: boolean;
  /** A duel (`matches.duel`): its result, by player id. */
  duel?: Duel | null;
}

export function compareRefs(a: MatchRef, b: MatchRef): number {
  if (a.playedAt !== b.playedAt) return a.playedAt < b.playedAt ? -1 : 1;
  return a.id - b.id;
}

/** The region's rating state. A region added to the config gets its row here, the first time. */
export async function readState(db: D1Database, board: string): Promise<RatingState> {
  const read = () =>
    db
      .prepare(
        "SELECT version, stale_played_at AS playedAt, stale_match_id AS id FROM rating_state WHERE board = ?",
      )
      .bind(board)
      .first<{ version: number; playedAt: string | null; id: number | null }>();
  let row = await read();
  if (!row) {
    await stateRowStatement(db, board).run();
    row = required(await read());
  }
  return {
    version: row.version,
    staleFrom: row.playedAt === null ? null : { playedAt: row.playedAt, id: row.id ?? 0 },
  };
}

/** Adds the region's `rating_state` row, if it has none yet. */
export function stateRowStatement(db: D1Database, board: string): D1PreparedStatement {
  return db.prepare("INSERT OR IGNORE INTO rating_state (board) VALUES (?)").bind(board);
}

/** Whether any region's ratings are stale. */
export async function anyStale(db: D1Database): Promise<boolean> {
  return (
    (await db
      .prepare("SELECT 1 FROM rating_state WHERE stale_played_at IS NOT NULL LIMIT 1")
      .first()) !== null
  );
}

/** The regions whose ratings are stale: a recompute is under way there (`/api/server`). */
export async function staleRegions(db: D1Database): Promise<string[]> {
  const { results } = await db
    .prepare("SELECT board FROM rating_state WHERE stale_played_at IS NOT NULL ORDER BY board")
    .all<{ board: string }>();
  return results.map((row) => row.board);
}

/**
 * The region's accepted matches that aren't rated, in play order.
 *
 * INDEXED BY: left to itself SQLite reads `matches_region_status_played` (region, status) and checks
 * `rated_at` on every accepted match of the region (1,165 rows on prod to find none); the partial
 * index `matches_unrated` holds only the unrated ones, already in (played_at, id) order.
 */
export async function readUnrated(db: D1Database, board: string): Promise<CandidateMatch[]> {
  const { results } = await db
    .prepare(
      `SELECT ${candidateColumns} FROM matches INDEXED BY matches_unrated
       WHERE region = ? AND status = 'accepted' AND rated_at IS NULL ORDER BY played_at, id`,
    )
    .bind(board)
    .all<CandidateRow>();
  return results.map(toCandidate);
}

/** The region's newest rated match (index `matches_rated`). */
export async function readNewestRated(db: D1Database, board: string): Promise<MatchRef | null> {
  return db
    .prepare(
      "SELECT id, played_at AS playedAt FROM matches WHERE region = ? AND rated_at IS NOT NULL ORDER BY played_at DESC, id DESC LIMIT 1",
    )
    .bind(board)
    .first<MatchRef>();
}

/**
 * The columns of a `CandidateMatch` (read with `toCandidate`): the recompute and the dry-run
 * recompute script (`src/rating/dry-run.ts`) read matches the same way.
 */
export const candidateColumns = `id, played_at AS playedAt, complete, rated_at IS NOT NULL AS rated, tournament,
  CASE WHEN duel = 1 THEN (SELECT json_object('winnerScore', d.winner_score, 'loserScore', d.loser_score, 'rated', d.rated,
    'winner', (SELECT player_id FROM match_players WHERE match_id = d.match_id AND log_id = 1),
    'loser', (SELECT player_id FROM match_players WHERE match_id = d.match_id AND log_id = 2))
    FROM duels d WHERE d.match_id = matches.id) END AS duel`;

export interface CandidateRow {
  id: number;
  playedAt: string;
  complete: number;
  rated: number;
  tournament: number;
  /** JSON, for a duel. */
  duel: string | null;
}

export function toCandidate(m: CandidateRow): CandidateMatch {
  return {
    id: m.id,
    playedAt: m.playedAt,
    complete: m.complete === 1,
    rated: m.rated === 1,
    tournament: m.tournament === 1,
    duel: parseDuel(m.duel),
  };
}

/** A duel's JSON from `candidateColumns`; null for a match that isn't one, or one missing its rows. */
function parseDuel(json: string | null): Duel | null {
  if (json === null) return null;
  const d = JSON.parse(json) as {
    winner: number | null;
    loser: number | null;
    winnerScore: number;
    loserScore: number;
    rated: number;
  };
  if (d.winner === null || d.loser === null) return null;
  return {
    winner: d.winner,
    loser: d.loser,
    winnerScore: d.winnerScore,
    loserScore: d.loserScore,
    rated: d.rated === 1,
  };
}

/** The players of these matches' duels: they have no rounds to find them by. */
export function duelPlayers(matches: readonly CandidateMatch[]): number[] {
  return matches.flatMap((m) => (m.duel ? [m.duel.winner, m.duel.loser] : []));
}

/** The region's accepted matches from `from` on, in play order, at most `limit` (index `matches_region_status_played`). */
export async function readAcceptedFrom(
  db: D1Database,
  board: string,
  from: MatchRef,
  limit: number,
): Promise<CandidateMatch[]> {
  const { results } = await db
    .prepare(
      `SELECT ${candidateColumns} FROM matches
       WHERE region = ?4 AND status = 'accepted' AND (played_at, id) >= (?1, ?2) ORDER BY played_at, id LIMIT ?3`,
    )
    .bind(from.playedAt, from.id, limit, board)
    .all<CandidateRow>();
  return results.map(toCandidate);
}

/** The region's rated matches that aren't accepted any more (voided, or replaced by a copy that isn't), from `from` up to `until`. */
export async function readNoLongerAccepted(
  db: D1Database,
  board: string,
  from: MatchRef,
  until: MatchRef | null,
): Promise<number[]> {
  // `until` only when there is one: `?4 IS NULL OR ...` hides the range from SQLite, which then reads
  // every rated match after `from` on each step of a recompute.
  const { results } = await db
    .prepare(
      `SELECT id FROM matches WHERE region = ?1 AND rated_at IS NOT NULL AND status != 'accepted' AND (played_at, id) >= (?2, ?3)
       ${until ? "AND (played_at, id) < (?4, ?5)" : ""}`,
    )
    .bind(board, from.playedAt, from.id, ...(until ? [until.playedAt, until.id] : []))
    .all<{ id: number }>();
  return results.map((m) => m.id);
}

/**
 * The query for the rated finishing orders of the matches `ids` selects (a subquery yielding match
 * ids), one row per placed player, for `groupRounds`. Shared with the dry-run recompute script.
 */
export function roundsSql(ids: string): string {
  return `SELECT r.match_id AS matchId, r.number, rp.player_id AS playerId
       FROM rounds r JOIN round_players rp ON rp.round_id = r.id
       WHERE r.match_id IN (${ids}) AND r.rated = 1 AND rp.position IS NOT NULL
       ORDER BY r.match_id, r.number, rp.position`;
}

export interface RoundRow {
  matchId: number;
  number: number;
  playerId: number;
}

/** `roundsSql`'s rows as each match's finishing orders, in round order. Every match in `matchIds` gets an entry. */
export function groupRounds(
  matchIds: readonly number[],
  rows: readonly RoundRow[],
): Map<number, number[][]> {
  const byMatch = new Map<number, number[][]>(matchIds.map((id) => [id, []]));
  let last: RoundRow | null = null;
  for (const row of rows) {
    const rounds = byMatch.get(row.matchId);
    if (!rounds) continue;
    if (last?.matchId !== row.matchId || last.number !== row.number) rounds.push([]);
    defined(rounds[rounds.length - 1]).push(row.playerId);
    last = row;
  }
  return byMatch;
}

/** The finishing order of each rated round of these matches, by player id, in round order. */
export async function readRounds(
  db: D1Database,
  matchIds: readonly number[],
): Promise<Map<number, number[][]>> {
  if (!matchIds.length) return groupRounds(matchIds, []);
  const { results } = await db
    .prepare(roundsSql("SELECT value FROM json_each(?1)"))
    .bind(JSON.stringify(matchIds))
    .all<RoundRow>();
  return groupRounds(matchIds, results);
}

/**
 * The query for the kills of the matches `ids` selects (a subquery yielding match ids), by player:
 * `KILL`s with an attacker, not of themselves, as the tourney standings count them. For a
 * tournament's standings (`groupKills`). Shared with the dry-run recompute script.
 */
export function killsSql(ids: string): string {
  return `SELECT e.match_id AS matchId, mp.player_id AS playerId, COUNT(*) AS kills
       FROM events e JOIN match_players mp ON mp.match_id = e.match_id AND mp.log_id = e.actor_id
       WHERE e.match_id IN (${ids}) AND e.type = 'KILL' AND e.actor_id IS NOT NULL AND e.actor_id IS NOT e.target_id
       GROUP BY e.match_id, mp.player_id`;
}

export interface KillRow {
  matchId: number;
  playerId: number;
  kills: number;
}

/** `killsSql`'s rows as each match's kills by player. */
export function groupKills(rows: readonly KillRow[]): Map<number, Map<number, number>> {
  const byMatch = new Map<number, Map<number, number>>();
  for (const row of rows) {
    const kills = byMatch.get(row.matchId) ?? new Map<number, number>();
    kills.set(row.playerId, (kills.get(row.playerId) ?? 0) + row.kills);
    byMatch.set(row.matchId, kills);
  }
  return byMatch;
}

/** The kills by player of these matches' tournaments (other matches don't need them: no query when there are none). */
export async function readKills(
  db: D1Database,
  matches: readonly CandidateMatch[],
): Promise<Map<number, Map<number, number>>> {
  const ids = matches.filter((m) => m.tournament && !m.duel).map((m) => m.id);
  if (!ids.length) return new Map();
  const { results } = await db
    .prepare(killsSql("SELECT value FROM json_each(?1)"))
    .bind(JSON.stringify(ids))
    .all<KillRow>();
  return groupKills(results);
}

/** The matches as the engine rates them: tournament flag, rounds and (for a tournament) kills included. */
export function ratingMatches(
  matches: readonly CandidateMatch[],
  rounds: ReadonlyMap<number, number[][]>,
  kills: ReadonlyMap<number, ReadonlyMap<number, number>> = new Map(),
): RatingMatch[] {
  return matches.map((m) => ({
    id: m.id,
    playedAt: m.playedAt,
    rounds: rounds.get(m.id) ?? [],
    tournament: m.tournament,
    ...(m.tournament ? { kills: kills.get(m.id) ?? new Map() } : {}),
    ...(m.duel ? { duel: m.duel } : {}),
  }));
}

export async function readRatings(
  db: D1Database,
  board: string,
  playerIds: readonly number[],
): Promise<Map<number, StoredRating>> {
  if (!playerIds.length) return new Map();
  const { results } = await db
    .prepare(
      `SELECT player_id AS playerId, mu, sigma, display, rounds, wins, streak, best_streak AS bestStreak, last_played_at AS lastPlayedAt,
         scale_base_mu AS scaleBaseMu
       FROM ratings WHERE board = ?1 AND player_id IN (SELECT value FROM json_each(?2))`,
    )
    .bind(board, JSON.stringify(playerIds))
    .all<StoredRating & { playerId: number }>();
  return new Map(results.map(({ playerId, ...rating }) => [playerId, rating]));
}

/**
 * The stored history of these matches.
 *
 * `+board` keeps SQLite off the primary key (board, ...): with `board = ?1` it walked the whole
 * board's history for every call (about 11,800 rows read on prod for 11 matches, 1.6 million a day)
 * instead of seeking each match through `rating_history_match` (42 rows). The ORDER BY is the
 * primary key's order, the order the walk gave.
 */
export async function readHistory(
  db: D1Database,
  board: string,
  matchIds: readonly number[],
): Promise<HistoryEntry[]> {
  if (!matchIds.length) return [];
  const { results } = await db
    .prepare(
      `SELECT player_id AS playerId, match_id AS matchId, played_at AS playedAt, mu, sigma, display, rounds, wins,
         streak, best_streak AS bestStreak, scale_base_mu AS scaleBaseMu
       FROM rating_history WHERE +board = ?1 AND match_id IN (SELECT value FROM json_each(?2))
       ORDER BY player_id, played_at, match_id`,
    )
    .bind(board, JSON.stringify(matchIds))
    .all<HistoryEntry>();
  return results;
}

/**
 * Each player's rating just before `from`: their last history row before it.
 *
 * CROSS JOIN forces `json_each` (the players) to be the outer loop. With a plain JOIN SQLite picks
 * `rating_history` (board = ?) as the outer loop and walks the whole board's history for every call
 * (about 80,000 rows read on prod for 12 players); this way each player is a primary-key seek.
 */
export async function readRatingsBefore(
  db: D1Database,
  board: string,
  playerIds: readonly number[],
  from: MatchRef,
): Promise<Map<number, PlayerRating>> {
  if (!playerIds.length) return new Map();
  const { results } = await db
    .prepare(
      `SELECT h.player_id AS playerId, h.mu, h.sigma, h.rounds, h.wins, h.streak, h.best_streak AS bestStreak, h.played_at AS lastPlayedAt,
         h.scale_base_mu AS scaleBaseMu
       FROM json_each(?2) p CROSS JOIN rating_history h ON h.board = ?1 AND h.player_id = p.value
         AND (h.played_at, h.match_id) = (
           SELECT played_at, match_id FROM rating_history
           WHERE board = ?1 AND player_id = p.value AND (played_at, match_id) < (?3, ?4)
           ORDER BY played_at DESC, match_id DESC LIMIT 1)`,
    )
    .bind(board, JSON.stringify(playerIds), from.playedAt, from.id)
    .all<PlayerRating & { playerId: number }>();
  return new Map(results.map(({ playerId, ...rating }) => [playerId, rating]));
}

/**
 * Fails the batch it's in (NOT NULL on `version`) unless the version is still `version`, and
 * moves it on otherwise. Put it first in every batch that writes ratings.
 */
export function lockStatement(db: D1Database, board: string, version: number): D1PreparedStatement {
  return db
    .prepare(
      "UPDATE rating_state SET version = CASE WHEN version = ?2 THEN version + 1 END WHERE board = ?1",
    )
    .bind(board, version);
}

/**
 * Moves every region's version on, so a rating run that read before this batch fails
 * (`lockStatement`) instead of writing what it read: for a change it can't see in the stale point,
 * like a tournament flag on a match not yet rated or a player merge.
 */
export function ratingVersionStatement(db: D1Database): D1PreparedStatement {
  return db.prepare("UPDATE rating_state SET version = version + 1");
}

/**
 * Counts the players on the region's leaderboard (`rating_state.board_players`, what its page count
 * comes from): at least `minRounds` rated rounds, alts left out, as `listLeaderboard` lists them. Every
 * region's with `board` null. Reads the region's `ratings` once: put it in the batches that change
 * who is on the board (rating writes, an alt marked), not in reads.
 */
export function boardPlayersStatement(
  db: D1Database,
  board: string | null,
  minRounds: number,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE rating_state SET board_players = (
         SELECT COUNT(*) FROM ratings r
         WHERE r.board = rating_state.board AND r.rounds >= ?2 AND r.player_id NOT IN (SELECT id FROM players WHERE alt = 1))
       WHERE ?1 IS NULL OR board = ?1`,
    )
    .bind(board, minRounds);
}

/** The error a batch fails with when `lockStatement` found a newer version. */
export function isConflict(error: unknown): boolean {
  return String(error).includes("NOT NULL constraint failed: rating_state.version");
}

/**
 * Marks each region's ratings stale from the earliest of these matches in it, unless they're stale
 * from earlier already. With `onlyRated`, only matches that are rated count: for a batch that's
 * changing them.
 */
export function staleFromMatchesStatement(
  db: D1Database,
  matchIds: readonly number[],
  now: string,
  onlyRated = false,
): D1PreparedStatement {
  return staleFromWhere(
    db,
    "id IN (SELECT value FROM json_each(?1)) AND (?3 = 0 OR rated_at IS NOT NULL)",
  ).bind(JSON.stringify(matchIds), now, onlyRated ? 1 : 0);
}

/**
 * Marks each region's ratings stale from the first rated match these players played there, for a
 * change to who played a match (a merge, #8). Reads `match_players` when the batch runs it.
 */
export function staleFromPlayersStatement(
  db: D1Database,
  playerIds: readonly number[],
  now: string,
): D1PreparedStatement {
  return staleFromWhere(
    db,
    "rated_at IS NOT NULL AND id IN (SELECT match_id FROM match_players WHERE player_id IN (SELECT value FROM json_each(?1)))",
  ).bind(JSON.stringify(playerIds), now);
}

/** Stale from the first match in each region of those `where` picks (`?2`: now). */
function staleFromWhere(db: D1Database, where: string): D1PreparedStatement {
  return db.prepare(
    `UPDATE rating_state SET version = version + 1, stale_since = coalesce(stale_since, ?2),
       stale_played_at = CASE WHEN stale_played_at IS NULL OR (m.played_at, m.id) < (stale_played_at, stale_match_id)
         THEN m.played_at ELSE stale_played_at END,
       stale_match_id = CASE WHEN stale_played_at IS NULL OR (m.played_at, m.id) < (stale_played_at, stale_match_id)
         THEN m.id ELSE stale_match_id END
     FROM (SELECT region, played_at, id, ROW_NUMBER() OVER (PARTITION BY region ORDER BY played_at, id) AS nth
           FROM matches WHERE ${where}) AS m
     WHERE m.nth = 1 AND rating_state.board = m.region`,
  );
}

/** Marks the region's ratings stale from `from` (`fromStart` for everything); every region's with `board` null. */
export function staleFromStatement(
  db: D1Database,
  board: string | null,
  from: MatchRef,
  now: string,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE rating_state SET version = version + 1, stale_since = coalesce(stale_since, ?4),
         stale_played_at = CASE WHEN stale_played_at IS NULL OR (?2, ?3) < (stale_played_at, stale_match_id)
           THEN ?2 ELSE stale_played_at END,
         stale_match_id = CASE WHEN stale_played_at IS NULL OR (?2, ?3) < (stale_played_at, stale_match_id)
           THEN ?3 ELSE stale_match_id END
       WHERE ?1 IS NULL OR board = ?1`,
    )
    .bind(board, from.playedAt, from.id, now);
}

/** Moves the start of the stale range to `next`, or clears it when the recompute is done. */
export function staleUntilStatement(
  db: D1Database,
  board: string,
  next: MatchRef | null,
  now: string,
): D1PreparedStatement {
  return next
    ? db
        .prepare(
          "UPDATE rating_state SET stale_played_at = ?2, stale_match_id = ?3, recomputed_at = ?4 WHERE board = ?1",
        )
        .bind(board, next.playedAt, next.id, now)
    : db
        .prepare(
          "UPDATE rating_state SET stale_played_at = NULL, stale_match_id = NULL, stale_since = NULL, recomputed_at = ?2 WHERE board = ?1",
        )
        .bind(board, now);
}

export function ratedAtStatement(
  db: D1Database,
  matchIds: readonly number[],
  ratedAt: string | null,
): D1PreparedStatement {
  return db
    .prepare("UPDATE matches SET rated_at = ?2 WHERE id IN (SELECT value FROM json_each(?1))")
    .bind(JSON.stringify(matchIds), ratedAt);
}

/** The statements that write a plan: only the rows that changed. */
export function writeStatements(
  db: D1Database,
  board: string,
  w: RatingWrites,
): D1PreparedStatement[] {
  const statements: D1PreparedStatement[] = [];
  if (w.historyRemove.length) {
    statements.push(
      db
        .prepare(
          `DELETE FROM rating_history WHERE board = ?1 AND (player_id, played_at, match_id) IN
           (SELECT e.value ->> 'playerId', e.value ->> 'playedAt', e.value ->> 'matchId' FROM json_each(?2) e)`,
        )
        .bind(board, JSON.stringify(w.historyRemove)),
    );
  }
  if (w.historyUpsert.length) {
    statements.push(
      db
        .prepare(
          `INSERT INTO rating_history (board, player_id, match_id, played_at, mu, sigma, display, rounds, wins, streak, best_streak,
             scale_base_mu)
           SELECT ?1, e.value ->> 'playerId', e.value ->> 'matchId', e.value ->> 'playedAt', e.value ->> 'mu',
             e.value ->> 'sigma', e.value ->> 'display', e.value ->> 'rounds', e.value ->> 'wins',
             e.value ->> 'streak', e.value ->> 'bestStreak', e.value ->> 'scaleBaseMu'
           FROM json_each(?2) e WHERE true
           ON CONFLICT (board, player_id, played_at, match_id) DO UPDATE SET mu = excluded.mu, sigma = excluded.sigma,
             display = excluded.display, rounds = excluded.rounds, wins = excluded.wins, streak = excluded.streak,
             best_streak = excluded.best_streak, scale_base_mu = excluded.scale_base_mu`,
        )
        .bind(board, JSON.stringify(w.historyUpsert)),
    );
  }
  if (w.ratingsUpsert.length) {
    statements.push(
      db
        .prepare(
          `INSERT INTO ratings (board, player_id, mu, sigma, display, rounds, wins, streak, best_streak, last_played_at, scale_base_mu)
           SELECT ?1, e.value ->> 'playerId', e.value ->> 'mu', e.value ->> 'sigma', e.value ->> 'display',
             e.value ->> 'rounds', e.value ->> 'wins', e.value ->> 'streak', e.value ->> 'bestStreak', e.value ->> 'lastPlayedAt',
             e.value ->> 'scaleBaseMu'
           FROM json_each(?2) e WHERE true
           ON CONFLICT (board, player_id) DO UPDATE SET mu = excluded.mu, sigma = excluded.sigma, display = excluded.display,
             rounds = excluded.rounds, wins = excluded.wins, streak = excluded.streak, best_streak = excluded.best_streak,
             last_played_at = excluded.last_played_at, scale_base_mu = excluded.scale_base_mu`,
        )
        .bind(board, JSON.stringify(w.ratingsUpsert)),
    );
  }
  if (w.ratingsRemove.length) {
    statements.push(
      db
        .prepare(
          "DELETE FROM ratings WHERE board = ?1 AND player_id IN (SELECT value FROM json_each(?2))",
        )
        .bind(board, JSON.stringify(w.ratingsRemove)),
    );
  }
  return statements;
}

/**
 * Takes a match off a region's board, for a match moved to another region: deletes its history
 * there, and sets each of its players' ratings on the board back to their last remaining history
 * row (or deletes the rating, with none left). Later matches are left to the recompute, so put
 * `staleFromMatchesStatement` for the match before these, while it's still in the region.
 */
export function leaveBoardStatements(
  db: D1Database,
  board: string,
  matchId: number,
): D1PreparedStatement[] {
  const players = "SELECT player_id FROM match_players WHERE match_id = ?2";
  const latest = `SELECT h.mu, h.sigma, h.display, h.rounds, h.wins, h.streak, h.best_streak, h.played_at, h.scale_base_mu FROM rating_history h
    WHERE h.board = ratings.board AND h.player_id = ratings.player_id ORDER BY h.played_at DESC, h.match_id DESC LIMIT 1`;
  const hasHistory =
    "EXISTS (SELECT 1 FROM rating_history h WHERE h.board = ratings.board AND h.player_id = ratings.player_id)";
  return [
    db
      .prepare("DELETE FROM rating_history WHERE board = ?1 AND match_id = ?2")
      .bind(board, matchId),
    db
      .prepare(
        `UPDATE ratings SET (mu, sigma, display, rounds, wins, streak, best_streak, last_played_at, scale_base_mu) = (${latest})
         WHERE board = ?1 AND player_id IN (${players}) AND ${hasHistory}`,
      )
      .bind(board, matchId),
    db
      .prepare(
        `DELETE FROM ratings WHERE board = ?1 AND player_id IN (${players}) AND NOT ${hasHistory}`,
      )
      .bind(board, matchId),
  ];
}
