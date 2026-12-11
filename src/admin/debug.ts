import { sha256 } from "../bytes";
import type { Region } from "../config";
import { askedRegion, fail, positiveId } from "../http";
import type { ParsedMatch } from "../parser/types";
import { fromStart, staleFromStatement, stateRowStatement, type MatchRef } from "../rating/store";
import { isoSeconds } from "../time";
import {
  hostRegion,
  parseFile,
  planRegion,
  rateLimit,
  readBody,
  result,
  tourneyContext,
} from "../upload/handler";
import { isRated, planUpload, type MatchPlan } from "../upload/plan";
import { findStoredCopies, findUploadByHash, type Host } from "../upload/store";
import { BadRequest, type Context } from "./request";
import { actionStatement, findHostById } from "./store";

/**
 * Debug tools for admins (#33, docs/api.md "Debug tools"): what the server makes of a log file,
 * writing nothing, and a recompute of one region's ratings. The dry-run recompute runs outside the
 * Worker: `npm run ratings:dry-run` (`src/rating/dry-run.ts`).
 */

/** `?name=1` / `true` on, `0` / `false` / left out off. */
function flag(params: URLSearchParams, name: string): boolean {
  const value = params.get(name);
  if (value === null || value === "0" || value === "false") return false;
  if (value === "1" || value === "true") return true;
  throw new BadRequest(`${name} must be 1 or 0`);
}

/** What the real endpoint would answer: its status, and its body's fields. */
type Simulated = { status: number } & Record<string, unknown>;

async function simulated(response: Response): Promise<Simulated> {
  return { status: response.status, ...(await response.json<Record<string, unknown>>()) };
}

/**
 * `POST /api/admin/parse?region=&host=&legacy=1`: the body is a log file, as with an upload (same
 * size limit). Writes nothing. Answers two things, kept apart:
 *
 * - `upload`: what `POST /api/upload` (or, with `legacy=1`, `legacy-import`) would answer for this
 *   file, checking in the same order as they do. With `host`, as that host (its revocation, region,
 *   rate limit, trust and stored copies); without, the host checks are skipped and it's judged as
 *   from a trusted host with nothing stored. `region` stands for the upload's `X-Region` (or the
 *   import's `region`).
 * - `parser`: what the parser read, even when the upload would stop before parsing (a file stored
 *   already, a revoked host): the parse error, or each match with its plan, and warnings.
 */
export async function dryRunParse(ctx: Context, request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const rawRegion = params.get("region");
  const legacy = flag(params, "legacy");
  let host: Host | null = null;
  if (params.has("host")) {
    const hostId = positiveId(params.get("host"));
    if (hostId === null) throw new BadRequest("host must be a host id");
    host = await findHostById(ctx.db, hostId);
    if (!host) return fail(404, "not_found", "No such host");
  }

  // The real handlers' checks, in their order: host, region and rate limit before the body.
  let region: string | null = null;
  let asked: Region | null | Response;
  let stop: Simulated | null = null;
  if (legacy) {
    if (!host) stop = { status: 400, error: "bad_request", message: "host=<host id> is required" };
    else if (
      (asked = askedRegion(request, ctx.config.regions, { missing: "none" })) instanceof Response
    ) {
      stop = await simulated(asked);
    } else if (!(region = asked?.id ?? host.region)) {
      stop = {
        status: 400,
        error: "bad_request",
        message: "The host has no home region: add region=<region>",
      };
    }
  } else if (host?.trust === "revoked") {
    stop = { status: 403, error: "revoked", message: "This host token has been revoked" };
  } else if (host || rawRegion !== null) {
    // `region` stands for X-Region. Without a host, only the header itself is checked.
    const headers: Record<string, string> = rawRegion !== null ? { "X-Region": rawRegion } : {};
    const as = host ?? { id: 0, name: "", trust: "trusted" as const, region: null };
    const found = hostRegion(
      new Request(request.url, { headers }),
      as,
      ctx.config,
      "the matches were hosted in",
    );
    if (found instanceof Response) stop = await simulated(found);
    else {
      region = found.id;
      const limited = host ? await rateLimit(ctx.db, host.id, ctx.now, ctx.config) : null;
      if (limited) stop = await simulated(limited);
    }
  }

  const bytes = await readBody(request, ctx.config);
  const bodyError = bytes instanceof Response ? await simulated(bytes) : null;
  stop ??= bodyError;
  const hostOut = host && { id: host.id, name: host.name, trust: host.trust, region: host.region };
  if (bytes instanceof Response) {
    // Nothing to parse: the upload's answer is the body's error, or an earlier one.
    return Response.json({
      dryRun: true,
      region,
      host: hostOut,
      legacy,
      bytes: null,
      duplicateOf: null,
      upload: stop,
      parser: { error: bodyError, matches: [], warnings: [] },
    });
  }
  const contentHash = await sha256(bytes);
  const duplicateOf = (await findUploadByHash(ctx.db, contentHash))?.id ?? null;

  // What the parser makes of it, whatever the upload would do.
  const parsed = parseFile(bytes, contentHash, legacy, ctx.config);
  const parseError = parsed instanceof Response ? await simulated(parsed) : null;
  const matches = parsed instanceof Response ? [] : parsed;
  // A legacy import is as from a trusted host; so is a dry run with no host.
  const trust = legacy || !host ? "trusted" : host.trust;
  const stored = host
    ? await findStoredCopies(
        ctx.db,
        host.id,
        matches.map((m) => m.matchKey).filter((key) => key !== ""),
      )
    : [];
  // Tourney matches are checked against their lobbies as the upload would: as `host` in `region`, each
  // left unchecked without one.
  const tourney = await tourneyContext(
    ctx.db,
    matches,
    stored,
    host?.id ?? null,
    region,
    ctx.config,
  );
  const plans = planUpload(matches, stored, trust, ctx.config, { tourney });

  const regionOf = planRegion(stored, region);
  let upload: Simulated;
  if (stop) upload = stop;
  else if (duplicateOf !== null)
    upload = { status: 200, result: "duplicate", uploadId: duplicateOf, region, matches: [] };
  else if (parseError) upload = parseError;
  else {
    const writes = plans.some((p) => p.action === "insert" || p.action === "replace");
    upload = {
      status: 200,
      result: writes ? "stored" : "unchanged",
      uploadId: null,
      region,
      matches: plans.map((plan) => result(plan, regionOf(plan) ?? "")),
    };
  }

  ctx.log.debug("admin: dry-run parse", {
    admin: ctx.admin.id,
    bytes: bytes.length,
    upload: upload.status,
    matches: plans.length,
  });
  return Response.json({
    dryRun: true,
    region,
    host: hostOut,
    legacy,
    bytes: bytes.length,
    duplicateOf,
    upload,
    parser: {
      error: parseError,
      matches: plans.map((plan) => describe(plan, regionOf(plan))),
      warnings: fileWarnings(matches, ctx.config.ratingIncompleteGraceHours),
    },
  });
}

/** A match of the dry-run parse: the plan an upload would make for it, and what the parser read. */
function describe(plan: MatchPlan, region: string | null) {
  const m = plan.match;
  const names = new Map(m.players.map((p) => [p.id, p.name]));
  return {
    ...result(plan, region ?? ""),
    region,
    storedMatchId: plan.storedId,
    format: m.format,
    gameVersion: m.gameVersion,
    build: m.build,
    tourney: m.tourney,
    lobbyId: plan.lobbyId,
    startLine: m.startLine,
    unranked: m.unranked,
    settings: m.settings,
    complete: m.endResult !== null,
    startTime: m.startTime,
    endTime: m.endTime,
    endResult: m.endResult,
    players: m.players,
    ratedRounds: m.rounds.filter((r) => isRated(r.finishingOrder)).length,
    rounds: m.rounds.map((r) => ({
      number: r.number,
      result: r.result,
      rated: isRated(r.finishingOrder),
      startTime: r.startTime,
      endTime: r.endTime,
      players: r.playerIds,
      winnerId: r.winnerId,
      left: r.leftIds,
      broken: r.broken,
      placements: isRated(r.finishingOrder)
        ? r.finishingOrder.map((id, i) => ({ position: i + 1, id, name: names.get(id) ?? null }))
        : [],
    })),
    kills: m.kills.length,
    deflects: m.deflects.length,
    problems: m.problems,
  };
}

/** What someone reading the dry run should notice, beyond each match's status. */
function fileWarnings(matches: readonly ParsedMatch[], graceHours: number): string[] {
  const warnings: string[] = [];
  const copies = new Map<string, number>();
  for (const m of matches)
    if (m.matchKey) copies.set(m.matchKey, (copies.get(m.matchKey) ?? 0) + 1);
  for (const [key, n] of copies)
    if (n > 1)
      warnings.push(`The file holds ${n} copies of match ${key}: only the longest is used`);
  for (const m of matches) {
    const name = m.matchKey || `at line ${m.startLine}`;
    if (m.problems.length)
      warnings.push(`Match ${name}: ${m.problems.length} line(s) skipped, see its problems`);
    if (m.endResult === null && !m.rejection)
      warnings.push(
        `Match ${name} has no MATCH_END: it's rated ${graceHours} h after it started, if no longer copy comes`,
      );
    const broken = m.rounds.filter((r) => r.broken.length).length;
    if (broken) warnings.push(`Match ${name}: ${broken} broken round(s), not rated`);
  }
  return warnings;
}

/**
 * `POST /api/admin/ratings/recompute?region=eu` (`region` required): marks the region's ratings
 * stale from its first match, logged in `admin_actions`, in one batch. With `from=<match id>`, a
 * match of that region, they're stale from that match instead: every match before it keeps its
 * ratings, and the recompute starts from each player's rating just before it. It doesn't rate
 * anything itself: the cron recomputes `ratingMatchesPerRun` matches a run, so a request never
 * risks the free plan's CPU time. The dry run is `npm run ratings:dry-run`, outside the Worker.
 */
export async function recomputeRegion(ctx: Context, request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  if (params.has("dryRun"))
    throw new BadRequest(
      "The dry run is a script now: npm run ratings:dry-run -- --region <region> (docs/api.md)",
    );
  const asked = askedRegion(request, ctx.config.regions, { missing: "required" });
  if (asked instanceof Response) return asked;
  const region = asked.id;
  const fromParam = params.get("from");
  const from = fromParam !== null ? await recomputeFrom(ctx, fromParam, region) : fromStart;
  const fromMatch = from === fromStart ? undefined : from.id;

  const at = isoSeconds(ctx.now);
  await ctx.db.batch([
    // A region never rated has no rating_state row yet.
    stateRowStatement(ctx.db, region),
    staleFromStatement(ctx.db, region, from, at),
    actionStatement(ctx.db, {
      adminId: ctx.admin.id,
      action: "ratings_recompute",
      detail: { region, from: fromMatch },
      at,
    }),
  ]);
  ctx.log.info("admin: ratings recompute", { admin: ctx.admin.id, region, from: fromMatch });
  return Response.json({
    region,
    ...(fromMatch === undefined ? {} : { from: fromMatch }),
    ratingsStale: true,
  });
}

/** The match `?from=` names, as a place in play order: it must exist and be in `region`. */
async function recomputeFrom(ctx: Context, value: string, region: string): Promise<MatchRef> {
  const id = positiveId(value);
  if (id === null) throw new BadRequest("from must be a match id");
  const match = await ctx.db
    .prepare("SELECT id, played_at AS playedAt, region FROM matches WHERE id = ?")
    .bind(id)
    .first<MatchRef & { region: string }>();
  if (!match) throw new BadRequest(`No match ${value}`);
  if (match.region !== region)
    throw new BadRequest(`Match ${value} is in ${match.region}, not ${region}`);
  return { id: match.id, playedAt: match.playedAt };
}
