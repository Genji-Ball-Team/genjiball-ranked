import type { QueryBudget } from "../budget";
import { regionIds, type Config } from "../config";
import type { Logger } from "../log";
import { hourMs, isoSeconds } from "../time";
import { regionRatingConfig, type RatingConfig } from "./engine";
import { planRerate } from "./plan";
import {
  boardPlayersStatement,
  compareRefs,
  duelPlayers,
  fromStart,
  isConflict,
  lockStatement,
  ratingMatches,
  ratedAtStatement,
  readAcceptedFrom,
  readHistory,
  readKills,
  readNewestRated,
  readNoLongerAccepted,
  readRatings,
  readRatingsBefore,
  readRounds,
  readState,
  readUnrated,
  staleFromMatchesStatement,
  staleFromStatement,
  staleUntilStatement,
  writeStatements,
  type CandidateMatch,
  type MatchRef,
} from "./store";
import { defined } from "../defined";

/**
 * Keeps the ratings in D1 up to date (docs/rating.md, "Ratings in the database").
 *
 * - `rateNewMatches`: after an upload, and on the cron. A match newer than every rated match is
 *   rated on top of the current ratings. An older one (a late upload) makes the ratings stale.
 * - `recomputeRatings`: on the cron while the ratings are stale. Re-rates from the first stale
 *   match on, a few matches a run, and writes only the rows that changed.
 * - `markMatchesChanged`, `markAllStale`: for a change to rated matches made outside a batch, or to
 *   the rating itself (a config or engine change). Admin actions (a void, #7) put
 *   `staleFromMatchesStatement` in their own batch instead.
 *
 * Each region is its own leaderboard (#47): `rateNewMatches` and `recomputeRatings` work on one
 * region's matches and ratings, and `updateRatings` runs them for each region.
 */

export type UpdateConfig = RatingConfig &
  Pick<
    Config,
    "ratingIncompleteGraceHours" | "ratingMatchesPerRun" | "regions" | "minRankedRounds"
  >;

export interface RateNewResult {
  /** Matches rated on top of the current ratings. */
  rated: number;
  /** Matches older than the newest rated one: the ratings are stale from the first of them. */
  late: number;
  /** Another rating write landed first: nothing was written, the next run tries again. */
  conflict: boolean;
}

export interface RecomputeResult {
  /** The ratings were stale when the run started. */
  stale: boolean;
  /** Matches re-rated in this run. */
  rated: number;
  /** The ratings are up to date after this run. */
  done: boolean;
  conflict: boolean;
}

/**
 * The most D1 queries one `rateNewMatches` makes: the state (up to 3, when the region's row is new),
 * the unrated and newest rated matches, their rounds, tournament kills and ratings (6 reads so far:
 * 8), then one batch of the lock, the stale mark, up to 4 rating writes and the rated stamp (7). Not
 * a setting: it follows the code, and a test checks it. An upload rates only when this much of
 * `queriesPerRequest` is left.
 */
export const rateNewQueries = 15;
/**
 * The most one `recomputeRatings` run makes: the state (3 when new), 7 reads, and a batch of the
 * lock, 4 writes, 2 `rated_at` and the stale point.
 */
export const recomputeQueries = 18;

/** A match counts once it's complete, or once its grace period has passed. */
export function counts(
  match: Pick<CandidateMatch, "complete" | "playedAt">,
  config: Pick<UpdateConfig, "ratingIncompleteGraceHours">,
  now: Date,
): boolean {
  if (match.complete) return true;
  return Date.parse(match.playedAt) <= now.getTime() - config.ratingIncompleteGraceHours * hourMs;
}

export async function rateNewMatches(
  db: D1Database,
  config: UpdateConfig,
  now: Date,
  log: Logger,
  region: string,
  budget = config.ratingMatchesPerRun,
): Promise<RateNewResult> {
  const [state, unrated, newest] = await Promise.all([
    readState(db, region),
    readUnrated(db, region),
    readNewestRated(db, region),
  ]);
  const due = unrated.filter((match) => counts(match, config, now));
  const isLate = (match: MatchRef) => newest !== null && compareRefs(match, newest) < 0;
  // A late match already inside the stale range needs nothing more.
  const late = due.filter(
    (match) => isLate(match) && !(state.staleFrom && compareRefs(match, state.staleFrom) >= 0),
  );
  const fresh = due.filter((match) => !isLate(match)).slice(0, Math.max(0, budget));
  if (!late.length && !fresh.length) return { rated: 0, late: 0, conflict: false };

  const stamp = isoSeconds(now);
  const statements = [lockStatement(db, region, state.version)];
  if (late.length) {
    statements.push(staleFromStatement(db, region, defined(late[0]), stamp));
    log.info("late matches: ratings stale", {
      region,
      from: late[0],
      matches: late.map((m) => m.id),
    });
  }
  if (fresh.length) {
    const [rounds, kills] = await Promise.all([
      readRounds(
        db,
        fresh.map((m) => m.id),
      ),
      readKills(db, fresh),
    ]);
    const players = [...new Set([...[...rounds.values()].flat(2), ...duelPlayers(fresh)])];
    const ratings = await readRatings(db, region, players);
    const writes = planRerate(
      {
        start: ratings,
        matches: ratingMatches(fresh, rounds, kills),
        history: [],
        ratings,
      },
      regionRatingConfig(config, region),
    );
    statements.push(
      ...writeStatements(db, region, writes),
      ratedAtStatement(
        db,
        fresh.map((m) => m.id),
        stamp,
      ),
      boardPlayersStatement(db, region, config.minRankedRounds),
    );
  }

  try {
    await db.batch(statements);
  } catch (error) {
    if (!isConflict(error)) throw error;
    log.info("rating conflict: another rating write came first", {
      region,
      matches: fresh.map((m) => m.id),
    });
    return { rated: 0, late: 0, conflict: true };
  }
  if (fresh.length) log.info("matches rated", { region, matches: fresh.map((m) => m.id) });
  return { rated: fresh.length, late: late.length, conflict: false };
}

/**
 * One run of the region's recompute: re-rates up to `budget` accepted matches from the first stale
 * one, starting from each player's history just before it. Run it until `done`.
 */
export async function recomputeRatings(
  db: D1Database,
  config: UpdateConfig,
  now: Date,
  log: Logger,
  region: string,
  budget = config.ratingMatchesPerRun,
): Promise<RecomputeResult> {
  const state = await readState(db, region);
  const from = state.staleFrom;
  if (!from) return { stale: false, rated: 0, done: true, conflict: false };

  const size = Math.max(1, budget);
  const accepted = await readAcceptedFrom(db, region, from, size + 1);
  const next = accepted[size] ?? null;
  const batch = accepted.slice(0, size);
  const counted = batch.filter((match) => counts(match, config, now));
  const notCounted = batch
    .filter((match) => match.rated && !counts(match, config, now))
    .map((m) => m.id);
  const dropped = [...notCounted, ...(await readNoLongerAccepted(db, region, from, next))];

  const [rounds, kills, history] = await Promise.all([
    readRounds(
      db,
      counted.map((m) => m.id),
    ),
    readKills(db, counted),
    readHistory(db, region, [...batch.map((m) => m.id), ...dropped]),
  ]);
  const players = [
    ...new Set([
      ...[...rounds.values()].flat(2),
      ...duelPlayers(counted),
      ...history.map((entry) => entry.playerId),
    ]),
  ];
  const [start, ratings] = await Promise.all([
    readRatingsBefore(db, region, players, from),
    readRatings(db, region, players),
  ]);
  const writes = planRerate(
    {
      start,
      matches: ratingMatches(counted, rounds, kills),
      history,
      ratings,
    },
    regionRatingConfig(config, region),
  );

  const stamp = isoSeconds(now);
  const newlyRated = counted.filter((m) => !m.rated).map((m) => m.id);
  const statements = [
    lockStatement(db, region, state.version),
    ...writeStatements(db, region, writes),
    ...(newlyRated.length ? [ratedAtStatement(db, newlyRated, stamp)] : []),
    ...(dropped.length ? [ratedAtStatement(db, dropped, null)] : []),
    staleUntilStatement(db, region, next, stamp),
    // Counted once, on the last run (it reads the region's ratings). It also covers a merge or a
    // match moved away, which take ratings off the board and then recompute.
    ...(next === null ? [boardPlayersStatement(db, region, config.minRankedRounds)] : []),
  ];
  try {
    await db.batch(statements);
  } catch (error) {
    if (!isConflict(error)) throw error;
    log.info("recompute conflict: another rating write came first", { region });
    return { stale: true, rated: 0, done: false, conflict: true };
  }
  log.info("ratings recomputed", {
    region,
    from,
    matches: counted.length,
    dropped: dropped.length,
    historyWritten: writes.historyUpsert.length + writes.historyRemove.length,
    ratingsWritten: writes.ratingsUpsert.length + writes.ratingsRemove.length,
    next,
  });
  return { stale: true, rated: counted.length, done: next === null, conflict: false };
}

/**
 * For a change to matches that may be rated, made outside a batch that could carry
 * `staleFromMatchesStatement` (the admin's void, un-void and accept do). Each region's ratings are
 * stale from the earliest of them in it; the cron recomputes them, or call `recomputeRatings`
 * straight away.
 */
export async function markMatchesChanged(
  db: D1Database,
  matchIds: readonly number[],
  now: Date,
): Promise<void> {
  if (matchIds.length) await staleFromMatchesStatement(db, matchIds, isoSeconds(now)).run();
}

/** After a change to the rating config or engine: everything is re-rated, in every region. */
export async function markAllStale(db: D1Database, now: Date): Promise<void> {
  await staleFromStatement(db, null, fromStart, isoSeconds(now)).run();
}

/**
 * The cron: rate what's due in each region, then carry on the recomputes of regions whose ratings
 * are stale. The regions share one run's `ratingMatchesPerRun`, so a run costs what it did with
 * one leaderboard; a region whose recompute didn't fit carries on in the next run. `queries` keeps
 * the run inside D1's queries an invocation (the cron's, an admin request's): pass its `db` as `db`.
 */
export async function updateRatings(
  db: D1Database,
  config: UpdateConfig,
  now: Date,
  log: Logger,
  regions: readonly string[] = regionIds(config.regions),
  queries?: QueryBudget,
): Promise<void> {
  // With `queries`, a step that might not fit in the invocation's D1 queries waits for the next run.
  const fits = (most: number) => !queries || queries.left() >= most;
  let budget = config.ratingMatchesPerRun;
  for (const region of regions) {
    if (budget <= 0) return;
    if (!fits(rateNewQueries)) {
      log.info("rating deferred: out of D1 queries for this run", { region });
      return;
    }
    budget -= (await rateNewMatches(db, config, now, log, region, budget)).rated;
  }
  for (const region of regions) {
    if (budget <= 0) return;
    if (!fits(recomputeQueries)) {
      log.info("recompute deferred: out of D1 queries for this run", { region });
      return;
    }
    budget -= (await recomputeRatings(db, config, now, log, region, budget)).rated;
  }
}
