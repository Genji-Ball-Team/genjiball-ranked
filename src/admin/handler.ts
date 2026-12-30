import { queryBudget } from "../budget";
import { sha256 } from "../bytes";
import { askedRegion, bearerToken, fail, notAllowed, positiveId } from "../http";
import type { Logger } from "../log";
import { ratingVersionStatement, staleFromMatchesStatement } from "../rating/store";
import { isoSeconds } from "../time";
import { readBody, storeLog } from "../upload/handler";
import type { HostTrust, MatchStatus } from "../upload/plan";
import { matchActions, matchTransition, newToken, trustChange, type MatchAction } from "./plan";
import {
  actionStatement,
  createHost,
  findAdmin,
  findHostById,
  findMatch,
  isStale,
  linkedLobby,
  listActions,
  listHosts,
  listMatches,
  moveMatch,
  setHostRegion,
  setHostTrust,
  setMatchState,
  setTournament,
} from "./store";
import {
  BadRequest,
  body,
  changedMeanwhile,
  regionField,
  rerate,
  text,
  type AdminConfig,
  type Context,
} from "./request";
import { handleDuelAdmin } from "./duels";
import { handlePlayerAdmin } from "./players";
import { handleTourneyAdmin } from "./tourneys";
import { dryRunParse, recomputeRegion } from "./debug";
import { defined } from "../defined";

/**
 * `/api/admin/*`: hosts, the review queue, voiding matches, the action log (#7, docs/api.md), the
 * legacy log import (#13), tourneys (#24, `./tourneys.ts`), the debug tools (#33, `./debug.ts`) and
 * merging players (#8, `./players.ts`).
 * Every request needs `Authorization: Bearer <admin token>`; every change is logged in
 * `admin_actions` in the same transaction.
 */

const statuses: readonly MatchStatus[] = ["accepted", "review", "rejected", "void"];
const settableTrust: readonly HostTrust[] = ["trusted", "untrusted"];

export async function handleAdmin(
  request: Request,
  database: D1Database,
  proofs: R2Bucket,
  config: AdminConfig,
  log: Logger,
): Promise<Response> {
  // Every query counts from here: the rating after a change gets what's left (`rerate`).
  const queries = queryBudget(database, config.queriesPerRequest);
  const db = queries.db;
  const token = bearerToken(request);
  if (!token)
    return fail(401, "unauthorized", "Send your admin token as Authorization: Bearer <token>");
  const admin = await findAdmin(db, await sha256(token));
  if (!admin) return fail(401, "unauthorized", "Unknown or revoked admin token");

  const ctx: Context = { db, queries, proofs, config, log, admin, now: new Date() };
  const path = new URL(request.url).pathname
    .replace(/^\/api\/admin\/?/, "")
    .replace(/\/$/, "")
    .split("/");
  const method = request.method;
  const id = positiveId(path[1]);

  try {
    if (path.length === 1 && path[0] === "me") {
      return method === "GET" ? Response.json({ admin }) : notAllowed("GET");
    }
    if (path[0] === "hosts") {
      if (path.length === 1) {
        if (method === "GET")
          return Response.json({ hosts: await listHosts(db, config.adminListLimit) });
        if (method === "POST") return await addHost(ctx, await body(request));
        return notAllowed("GET, POST");
      }
      if (id !== null && path.length === 3 && (path[2] === "trust" || path[2] === "revoke")) {
        if (method !== "POST") return notAllowed("POST");
        const data = await body(request);
        return await changeTrust(ctx, id, path[2] === "revoke" ? "revoked" : data.trust);
      }
      if (id !== null && path.length === 3 && path[2] === "region") {
        if (method !== "POST") return notAllowed("POST");
        return await changeRegion(ctx, id, await body(request));
      }
    }
    if (path[0] === "matches") {
      if (path.length === 1) {
        if (method !== "GET") return notAllowed("GET");
        const params = new URL(request.url).searchParams;
        const status = params.get("status") ?? "review";
        if (!(statuses as string[]).includes(status))
          return fail(400, "bad_request", `status must be one of ${statuses.join(", ")}`);
        const region = askedRegion(request, config.regions, { missing: "none" });
        if (region instanceof Response) return region;
        return Response.json({
          matches: await listMatches(
            db,
            status as MatchStatus,
            region?.id ?? null,
            config.adminListLimit,
          ),
        });
      }
      if (id !== null && path.length === 2) {
        if (method !== "GET") return notAllowed("GET");
        const match = await findMatch(db, id);
        return match ? Response.json({ match }) : fail(404, "not_found", "No such match");
      }
      if (id !== null && path.length === 3 && path[2] === "region") {
        if (method !== "POST") return notAllowed("POST");
        return await changeMatchRegion(ctx, id, await body(request));
      }
      if (id !== null && path.length === 3 && path[2] === "tournament") {
        if (method !== "POST") return notAllowed("POST");
        return await changeTournament(ctx, id, await body(request));
      }
      if (
        id !== null &&
        path.length === 3 &&
        (matchActions as string[]).includes(defined(path[2]))
      ) {
        if (method !== "POST") return notAllowed("POST");
        return await changeMatch(ctx, id, path[2] as MatchAction, await body(request));
      }
    }
    if (path.length === 1 && path[0] === "parse") {
      return method === "POST" ? await dryRunParse(ctx, request) : notAllowed("POST");
    }
    if (path.length === 2 && path[0] === "ratings" && path[1] === "recompute") {
      return method === "POST" ? await recomputeRegion(ctx, request) : notAllowed("POST");
    }
    if (path.length === 1 && path[0] === "legacy-import") {
      return method === "POST" ? await importLegacy(ctx, request) : notAllowed("POST");
    }
    if (path[0] === "players" || path[0] === "merges") {
      const answer = await handlePlayerAdmin(ctx, request, path, id);
      if (answer) return answer;
    }
    if (path[0] === "duels") {
      const answer = await handleDuelAdmin(ctx, request, path);
      if (answer) return answer;
    }
    if (path[0] === "tourneys" || path[0] === "lobbies" || path[0] === "signups") {
      const answer = await handleTourneyAdmin(ctx, request, path);
      if (answer) return answer;
    }
    if (path.length === 1 && path[0] === "actions") {
      return method === "GET"
        ? Response.json({ actions: await listActions(db, config.adminListLimit) })
        : notAllowed("GET");
    }
  } catch (error) {
    if (error instanceof BadRequest) return fail(400, "bad_request", error.message);
    throw error;
  }
  return fail(404, "not_found", "No such admin route");
}

/**
 * `POST /api/admin/hosts` with `{ name, trust?, region? }`: a new host token, shown once. Only its
 * SHA-256 is stored. `region` is the home region; without one, every upload must send `X-Region`.
 */
async function addHost(ctx: Context, data: Record<string, unknown>): Promise<Response> {
  const name = text(data.name, ctx.config, "name");
  if (!name) throw new BadRequest("name is required");
  const trust = data.trust ?? "untrusted";
  if (!(settableTrust as unknown[]).includes(trust))
    throw new BadRequest(`trust must be one of ${settableTrust.join(", ")}`);
  const region =
    data.region === undefined || data.region === null
      ? null
      : regionField(data.region, ctx.config, "region");

  const token = newToken(ctx.config.hostTokenBytes);
  const at = isoSeconds(ctx.now);
  const host = await createHost(ctx.db, name, trust as HostTrust, region, await sha256(token), {
    adminId: ctx.admin.id,
    action: "host_create",
    detail: { name, trust, region },
    at,
  });
  ctx.log.info("admin: host created", { admin: ctx.admin.id, host: host.id, trust, region });
  return Response.json({ host, token }, { status: 201 });
}

/**
 * `POST /api/admin/hosts/:id/region` with `{ region }` (`null`: no home region). Only changes where
 * the host's next uploads go: stored matches keep their region.
 */
async function changeRegion(
  ctx: Context,
  hostId: number,
  data: Record<string, unknown>,
): Promise<Response> {
  if (data.region === undefined) throw new BadRequest("region is required (null for none)");
  const region = data.region === null ? null : regionField(data.region, ctx.config, "region");
  const host = await findHostById(ctx.db, hostId);
  if (!host) return fail(404, "not_found", "No such host");
  await setHostRegion(ctx.db, hostId, region, {
    adminId: ctx.admin.id,
    action: "host_region",
    hostId,
    detail: { from: host.region, to: region },
    at: isoSeconds(ctx.now),
  });
  ctx.log.info("admin: host region", {
    admin: ctx.admin.id,
    host: hostId,
    from: host.region,
    to: region,
  });
  return Response.json({ host: { ...host, region } });
}

/** `POST /api/admin/hosts/:id/trust` and `/revoke`. */
async function changeTrust(ctx: Context, hostId: number, to: unknown): Promise<Response> {
  if (to !== "revoked" && !(settableTrust as unknown[]).includes(to)) {
    throw new BadRequest(`trust must be one of ${settableTrust.join(", ")}`);
  }
  const host = await findHostById(ctx.db, hostId);
  if (!host) return fail(404, "not_found", "No such host");
  const refused = trustChange(host.trust, to as HostTrust);
  if (refused) return fail(409, "conflict", refused);

  try {
    await setHostTrust(ctx.db, hostId, host.trust, to as HostTrust, {
      adminId: ctx.admin.id,
      action: to === "revoked" ? "host_revoke" : "host_trust",
      hostId,
      detail: { from: host.trust, to },
      at: isoSeconds(ctx.now),
    });
  } catch (error) {
    if (isStale(error)) return changedMeanwhile();
    throw error;
  }
  ctx.log.info("admin: host trust", { admin: ctx.admin.id, host: hostId, from: host.trust, to });
  return Response.json({ host: { ...host, trust: to } });
}

/**
 * `POST /api/admin/matches/:id/<accept|reject|void|unvoid>`. A void marks the ratings stale from the
 * match in the same transaction. Then the ratings are brought up to date as far as the request's
 * queries go (`rerate`, like the cron): a match that now counts is rated if it's the newest, and a
 * short stale tail is recomputed straight away. The cron finishes a longer one.
 */
async function changeMatch(
  ctx: Context,
  matchId: number,
  action: MatchAction,
  data: Record<string, unknown>,
): Promise<Response> {
  const reason = text(data.reason, ctx.config, "reason");
  const match = await findMatch(ctx.db, matchId);
  if (!match) return fail(404, "not_found", "No such match");
  const transition = matchTransition(action, match, reason);
  if (!transition.ok) return fail(409, "conflict", transition.message);

  const at = isoSeconds(ctx.now);
  // A rated match that stops counting: the ratings are stale from it. One not rated yet may be in a
  // rating run that read it before this: the version makes that run fail.
  const extra =
    transition.to.status === "void"
      ? [staleFromMatchesStatement(ctx.db, [matchId], at, true), ratingVersionStatement(ctx.db)]
      : [];
  try {
    await setMatchState(
      ctx.db,
      match,
      transition.to,
      {
        adminId: ctx.admin.id,
        action: `match_${action}`,
        matchId,
        hostId: match.hostId,
        detail: { from: match.status, to: transition.to.status, ...(reason ? { reason } : {}) },
        at,
      },
      extra,
    );
  } catch (error) {
    if (isStale(error)) return changedMeanwhile();
    throw error;
  }
  ctx.log.info("admin: match", {
    admin: ctx.admin.id,
    match: matchId,
    action,
    from: match.status,
    to: transition.to.status,
  });

  const rated = match.status === "accepted" || transition.to.status === "accepted";
  const ratingsStale = await rerate(ctx, rated ? [match.region] : [], { match: matchId });
  return Response.json({ match: { ...match, ...transition.to }, ratingsStale });
}

/**
 * `POST /api/admin/matches/:id/region` with `{ "region": "na" }`: moves a match hosted in the other
 * region than it was uploaded as. Its ratings leave the old region's leaderboard and it's rated in
 * the new one, then the ratings are brought up to date as far as one run goes, like a void. A match
 * in a tourney lobby stays: unlink it first (the tourney is in one region).
 */
async function changeMatchRegion(
  ctx: Context,
  matchId: number,
  data: Record<string, unknown>,
): Promise<Response> {
  const region = regionField(data.region, ctx.config, "region");
  const match = await findMatch(ctx.db, matchId);
  if (!match) return fail(404, "not_found", "No such match");
  if (match.region === region) return fail(409, "conflict", `The match is already in ${region}`);
  if (await linkedLobby(ctx.db, matchId)) {
    return fail(
      409,
      "conflict",
      "Unlink the match from its tourney lobby before moving it to another region",
    );
  }

  try {
    await moveMatch(ctx.db, matchId, match.region, region, {
      adminId: ctx.admin.id,
      action: "match_region",
      matchId,
      hostId: match.hostId,
      detail: { from: match.region, to: region },
      at: isoSeconds(ctx.now),
    });
  } catch (error) {
    if (isStale(error)) return changedMeanwhile();
    throw error;
  }
  ctx.log.info("admin: match region", {
    admin: ctx.admin.id,
    match: matchId,
    from: match.region,
    to: region,
  });

  const ratingsStale = await rerate(
    ctx,
    match.status === "accepted" ? [match.region, region] : [],
    { match: matchId },
  );
  return Response.json({ match: { ...match, region, rated: false }, ratingsStale });
}

/**
 * `POST /api/admin/matches/:id/tournament` with `{"tournament": true}` (or `false`): marks a match as a
 * tournament. Its standings are rated too, with its own caps (docs/rating.md, "Tournaments"). A
 * rated match makes the ratings stale from it, like a void.
 */
async function changeTournament(
  ctx: Context,
  matchId: number,
  data: Record<string, unknown>,
): Promise<Response> {
  if (typeof data.tournament !== "boolean")
    throw new BadRequest("tournament must be true or false");
  const match = await findMatch(ctx.db, matchId);
  if (!match) return fail(404, "not_found", "No such match");
  if (match.duel) return fail(409, "conflict", "A duel can't be a tournament");
  if (match.tournament === data.tournament) {
    return fail(
      409,
      "conflict",
      `The match is ${match.tournament ? "already" : "not"} a tournament`,
    );
  }
  if (!data.tournament && (await linkedLobby(ctx.db, matchId))) {
    return fail(
      409,
      "conflict",
      "Unlink the match from its tourney lobby before removing its tournament flag",
    );
  }

  const at = isoSeconds(ctx.now);
  try {
    await setTournament(
      ctx.db,
      matchId,
      data.tournament,
      {
        adminId: ctx.admin.id,
        action: "match_tournament",
        matchId,
        hostId: match.hostId,
        detail: { tournament: data.tournament },
        at,
      },
      [staleFromMatchesStatement(ctx.db, [matchId], at, true), ratingVersionStatement(ctx.db)],
    );
  } catch (error) {
    if (isStale(error)) return changedMeanwhile();
    throw error;
  }
  ctx.log.info("admin: tournament", {
    admin: ctx.admin.id,
    match: matchId,
    tournament: data.tournament,
  });

  const ratingsStale = await rerate(ctx, match.status === "accepted" ? [match.region] : [], {
    match: matchId,
  });
  return Response.json({ match: { ...match, tournament: data.tournament }, ratingsStale });
}

/**
 * `POST /api/admin/legacy-import?host=<id>&region=<region>`: stores a v1.3.2 log file (body, as with
 * an upload) as the host's legacy match (#13, docs/legacy.md), in `region` or else the host's home
 * region. The admin vouches for the file, so it's stored as from a trusted host, with no upload rate
 * limit. Answers like `POST /api/upload`.
 */
async function importLegacy(ctx: Context, request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const hostId = positiveId(params.get("host"));
  if (hostId === null) throw new BadRequest("host=<host id> is required");
  const asked = askedRegion(request, ctx.config.regions, { missing: "none" });
  if (asked instanceof Response) return asked;
  const host = await findHostById(ctx.db, hostId);
  if (!host) return fail(404, "not_found", "No such host");
  const region = asked?.id ?? host.region;
  if (!region) throw new BadRequest("The host has no home region: add region=<region>");

  const bytes = await readBody(request, ctx.config);
  if (bytes instanceof Response) return bytes;
  const fileName = request.headers.get("X-Log-File")?.trim().slice(0, 255) || null;
  return storeLog(ctx.db, ctx.config, ctx.log, {
    host: { id: host.id, name: host.name, trust: "trusted", region: host.region },
    region,
    bytes,
    request,
    now: ctx.now,
    legacy: true,
    queriesBefore: ctx.queries.used(),
    extra: (db) => [
      actionStatement(db, {
        adminId: ctx.admin.id,
        action: "legacy_import",
        hostId,
        detail: { file: fileName },
        at: isoSeconds(ctx.now),
      }),
    ],
  });
}
