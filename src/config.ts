import type { Env } from "./env";

/**
 * Every tunable of the server, with its default. Nothing else in src/ hard-codes one of these
 * numbers: read it from the config. A wrangler.toml var with the same name in SCREAMING_SNAKE_CASE
 * overrides the default (see `loadConfig`).
 */
export const defaults = {
  /** error, info or debug. debug logs every parsed line and why a match was rejected. */
  logLevel: "info" as LogLevel,
  /**
   * The test server (test environment in wrangler.toml, #37): every page shows a banner saying its
   * ratings aren't real. `TEST_SERVER = "true"` turns it on.
   */
  testServer: false,

  /**
   * The regions, which play apart (#47): each has its own matches, leaderboard, hosts and tourneys.
   * `id` is what the API takes (`?region=`, `X-Region`) and the leaderboard's `board` in D1. The
   * first is the one a site read without `?region=` shows. A new region needs nothing else: its
   * rating state row is made the first time it's rated.
   */
  regions: [
    { id: "eu", label: "Europe" },
    { id: "na", label: "North America" },
  ] as Region[],

  /**
   * Log format versions (the `format` field of `GBR`) the parser accepts. 2 added tourney matches
   * (`TOURNEY`, `MATCH_END` `ROUNDS`); a format 1 match is read as a ranked match, as before.
   */
  acceptedLogFormats: [1, 2] as number[],

  /**
   * Largest log file the upload endpoint takes, in bytes. A match is about 30 KB and a new match
   * starts its own file, so this is plenty; it also keeps one upload inside the free plan's CPU time
   * and its 50 queries per request (see docs/database.md).
   */
  maxUploadBytes: 512 * 1024,
  /** Files a host token may store in an hour, also those a longer copy replaced since. Past it, uploads get 429 until the hour has passed. */
  maxUploadsPerHour: 60,
  /**
   * Most UTF-8 bytes of JSON one bulk insert statement binds (docs/database.md, "Rules for code that
   * writes"). D1 takes a string of up to 2 MB, so keep this under it; bigger chunks are fewer statements, which counts
   * against `queriesPerRequest`. 1 MB keeps the densest 512 KB log (rounds of 10 players and nothing
   * else, about 17 MB of rows) at about 20 statements.
   */
  insertChunkBytes: 1_000_000,
  /**
   * Queries one Worker invocation may make: D1's 50 on the Free plan, a batch counting one per
   * statement. An upload counts its reads and writes, and leaves rating to the cron when what's left
   * can't hold `rateNewMatches`'s queries.
   */
  queriesPerRequest: 50,
  /**
   * A match needs this many different players in its rated rounds, or it's rejected (`too_few_players`).
   * 2: a 1v1 counts. A match with no rated round at all (restarted at once, only `NONE` rounds) never does.
   */
  minMatchPlayers: 2,
  /** What happens to a match from an untrusted host: `review` (admins accept it) or `reject`. */
  untrustedHostUploads: "review" as "review" | "reject",
  /** Most match keys the host tool can ask the status of in one `GET /api/host/matches`. */
  hostMatchKeysMax: 50,
  /**
   * Host AFK (`X-Host-Afk` on an upload, docs/api.md): most rounds one match may list, in one header
   * and stored for the match (the union of every upload's). A match has a few dozen rounds; this
   * only bounds the header and the stored list.
   */
  hostAfkMaxRounds: 1000,

  /**
   * Legacy v1.3.2 logs (#4, docs/legacy.md). A round one of these AI bots played in isn't rated: new
   * logs reject a whole match with a bot, but a legacy file is often a long lobby where a bot was in
   * only some rounds. A player with one of these names is a bot (`players.bot`): no head-to-head and
   * no records. Migration 0018 marked the stored ones by these names: a new name only marks new players.
   */
  legacyBotNames: ["Genji Bot", "zSh4d0Ws bozo"] as string[],
  /** `game_version` stored for a legacy match: the log doesn't say. */
  legacyGameVersion: "1.3.2",
  /**
   * Shortest time between a legacy round's last death and the next round's first, in seconds: the
   * game waits 2.25 s and counts down 5 s, and the ball still has to fly. Deaths closer together
   * are in one round. Real v1.3.2 logs never go below 7.6 s between rounds.
   */
  legacyRoundGapSeconds: 7,
  /** v1.3.2 resurrects everyone this many seconds after a round is won (0.25 s and 2 s waits). */
  legacyResurrectSeconds: 2.25,

  /** Random bytes in a new host token (shown once, as hex). 32 bytes can't be guessed. */
  hostTokenBytes: 32,
  /** Most rows an admin list returns (matches, hosts, actions). The newest come first. */
  adminListLimit: 100,
  /** Longest host name or reason an admin can enter, in characters. */
  adminTextMaxLength: 200,
  /**
   * Longest display name an admin can give a player (`POST /api/admin/players/:id/name`), in
   * characters. Game names are far shorter; the rank tags leave out names over 128.
   */
  playerNameMaxLength: 64,
  /**
   * Most head-to-head pair rows (`match_pairs`) a player merge or its undo may re-derive. Each costs
   * about 5 rows written (the delete, the insert and their `pair_stats` updates), so 5,000 is about
   * 25,000 of the 100,000 a day. A bigger merge is refused, with nothing written.
   */
  playerMergeMaxPairRows: 5000,

  /**
   * OpenSkill (Plackett-Luce) parameters for the ratings (`src/rating/`). A new player starts at
   * `ratingMu` ± `ratingSigma`; `ratingBeta` is how much one performance varies around the skill.
   * These are openskill's defaults (`npm run tune:rating` found no better beta on the v1.3.2 logs).
   */
  ratingMu: 25,
  ratingSigma: 25 / 3,
  ratingBeta: 25 / 6,
  /** Uncertainty added per match's worth of rounds, so ratings can still move after many games. */
  ratingTau: 25 / 100,
  /**
   * Where a player new to the board starts, in display points on the straight scale (800 is
   * 200/`displayScale` mu under `ratingMu`; the display eases it to about 914). Starting under the
   * players already there stops regulars gaining from beating newcomers (docs/rating.md, "New
   * players"). Only players first rated in a match played from `ratingNewPlayerStartFrom` on start
   * here; everyone before starts at `ratingMu`, so a recompute leaves the board as it was.
   */
  ratingNewPlayerStart: 800,
  /** ISO 8601: the moment `ratingNewPlayerStart` took effect (the deploy). Set it once, never move it. */
  ratingNewPlayerStartFrom: "2026-10-24T13:30:00Z",
  /**
   * A region whose new players start somewhere else than `ratingNewPlayerStart`, by region id, also
   * only from `ratingNewPlayerStartFrom` on. A region not listed (EU) uses `ratingNewPlayerStart`.
   * NA starts at 1000, the middle of the board: it has no regulars yet for newcomers to feed, and it
   * plays tourneys, so its players should climb into the board from where EU's first players did
   * (docs/rating.md, "New players"). NA had no match from `ratingNewPlayerStartFrom` on when this was
   * set, so no one there was rated with the 800 start and nothing needed re-rating.
   */
  ratingNewPlayerStartByRegion: { na: 1000 } as Record<string, number>,
  /**
   * Damping: one round moves mu about 1/N as far as a full rated game would (sigma isn't damped).
   * Higher is a steadier leaderboard but a slower one to learn: a player keeps climbing toward their
   * real level for longer. 1 rates every round as a full game. On the v1.3.2 logs, 4 predicts rounds
   * as well as the old damping of 6 did with sigma damped too (docs/rating.md, "Tuning").
   */
  ratingRoundsPerMatch: 4,
  /**
   * The most display points anyone can gain or lose in one match (a tournament has its own cap). A
   * safety net: a long lobby against much weaker players can't lift a rating far in one evening.
   * On the v1.3.2 logs it barely changes how well rounds are predicted.
   */
  ratingMatchMaxChange: 150,
  /**
   * Per-round loss cap: in a rated round, nobody loses more than this many times what winning that
   * round would have gained them (both in mu, after damping). A strong player who finishes low in a
   * round against much weaker players can gain only a little by winning it, so this keeps one bad
   * round from costing many good ones. Sigma is untouched. Tourney rounds too (their own caps apply
   * after); duels have no rounds. 0: off. See docs/rating.md, "Per-round loss cap".
   */
  ratingRoundLossCap: 3.7,
  /** ISO 8601: rounds of matches played from here on have `ratingRoundLossCap` (the 800 start). Set it once, never move it. */
  ratingRoundLossCapFrom: "2026-10-24T13:30:00Z",
  /**
   * A region whose `ratingRoundLossCapFrom` is another moment, by region id. NA has it from the
   * start: every NA match ever played has the cap (EU only from the 800 start, so its older board stays as it was).
   */
  ratingRoundLossCapFromByRegion: { na: "2000-01-01T00:00:00Z" } as Record<string, string>,

  /**
   * A match with no MATCH_END is rated once this many hours have passed since it started: until
   * then, a longer copy may still arrive. A complete match is rated as soon as it's uploaded. A longer
   * copy that comes after it was rated replaces it and the ratings are recomputed from it, so the wait
   * only saves that recompute: 1 h covers most matches, and an unfinished game counts the same evening.
   */
  ratingIncompleteGraceHours: 1,
  /**
   * Most matches rated in one go (one upload, one cron run); a longer recompute is spread over runs.
   * Rating costs about 0.5 ms of CPU a match. The Workers Standard plan allows 30 s an invocation,
   * so 100 is far inside it, and a run's history rows (about 150 bytes each, a dozen a match) stay
   * well under D1's 2 MB per bound value. On the free plan (10 ms CPU, 100k rows written a day),
   * `wrangler.toml` sets `RATING_MATCHES_PER_RUN = "5"`: a full replay then writes about 29% of a day's
   * rows (docs/rating.md).
   */
  ratingMatchesPerRun: 100,

  /**
   * Display rating: an Elo-like number for the leaderboard and the tiers, from mu alone (not
   * mu − z·sigma, which would drift up as sigma shrinks). A new player shows `displayCenter`; above
   * it each point of mu is worth `displayScale`. Below it the number eases toward `displayFloor` and
   * never reaches it: a bad player settles in the 900s instead of sinking, and climbs again as they
   * improve (the curve has the same slope on both sides of the center).
   */
  displayCenter: 1000,
  displayScale: 70,
  displayFloor: 900,
  /**
   * From `displayScaleAfterFrom` on, each point of mu a player gains or loses is worth this many
   * display points instead of `displayScale`. What they had before stays at `displayScale`: a player's
   * mu just before their first match from then on (`scaleBaseMu`) is shown as before, and only the
   * change since is shown at this scale. A recompute keeps it, as it re-rates in play order. Equal to
   * `displayScale`: no change (docs/rating.md, "Display rating").
   */
  displayScaleAfter: 75,
  /** ISO 8601: when `displayScaleAfter` took effect, the 800 start's deploy (`ratingNewPlayerStartFrom`). Set it once, never move it. */
  displayScaleAfterFrom: "2026-10-24T13:30:00Z",

  /**
   * Tournaments: a match an admin marks as a tournament is rated in two parts (docs/rating.md,
   * "Tournaments"). Its rounds are rated like a ranked lobby's. Then the final standings, by score,
   * are rated as one more game, a position bonus: this many times a game's movement of mu. The rounds
   * reward each round's finish; the bonus rewards the whole tourney, so its winner isn't punished for
   * being expected to win most rounds.
   */
  tournamentBonusWeight: 2,
  /**
   * A player's score in the standings: rated rounds won × the win value, plus kills. The win value
   * grows with the lobby's size at the start (its first rated round, N players):
   * round((N − 1) × (1 + N ÷ `tournamentWinValueGrowth`)) + 1, so 5 for 4 players, 11 for 7, 25 for 12.
   */
  tournamentWinValueGrowth: 10,
  /** Display points the winner of the standings (first on score; everyone tied for first) gets on top, after the caps. */
  tournamentWinnerBonus: 50,
  /**
   * The most display points anyone can lose in one tournament (rounds and bonus together):
   * `tournamentMaxLoss`, or less for a lower rating. A player's display rating before the tourney
   * picks the first band it's `below`: under Apprentice 50, under Master 75, from Master up 100.
   */
  tournamentMaxLoss: 100,
  tournamentMaxLossBands: [
    { below: 1300, maxLoss: 50 },
    { below: 1600, maxLoss: 75 },
  ] as readonly TournamentLossBand[],
  /** The most display points anyone can gain in one tournament, before the winner's bonus. */
  tournamentMaxGain: 250,

  /**
   * Duels: 1v1s (usually first to 15) that an admin enters by hand, rated into the region's normal
   * rating like Elo (docs/rating.md, "Duels"). The winner's expected score is
   * 1 / (1 + 10^((loser − winner) / `duelEloDivisor`)) on display ratings: at 800, a player 300 above
   * wins about 70% of the time. The change is `duelK` × (1 − expected) × the margin, where the margin
   * is `duelMarginMin` + (winner's score − loser's) ÷ winner's score: 0.5 at 15-14, 1.5 at 15-0.
   */
  duelEloDivisor: 800,
  duelK: 25,
  duelMarginMin: 0.5,
  /** The most display points a duel moves anyone, either way. */
  duelMaxChange: 25,
  /** The least the winner of a duel gains (the loser then loses only the normal change): a winner never goes down. */
  duelMinGain: 5,
  /**
   * Rated duels a day (UTC) between the same two players: the ones after still list, but don't
   * change ratings, so a pair can't farm the minimum gain. 0: no limit. Decided when the duel is
   * entered, and kept. Off: only staff enter duels, so every one they enter counts.
   */
  duelPairDailyRatedLimit: 0,
  /** Most duels one admin entry (a pasted list) can hold. */
  duelsPerEntryMax: 50,
  /** Duels a page of the Duels tab (`/api/duels`) lists, newest first. */
  duelsPageSize: 30,
  /** Most of a player's duels their Duels stats (`/api/players/:id/duels`) reads, newest first. */
  playerDuelsMax: 1000,

  /**
   * Tourneys page (#31): past tourneys per page, newest first. Each lobby's standings read its
   * match's rounds and events (about 600 rows), so a page of 10 two-lobby tourneys is about 12k rows.
   */
  tourneysPageSize: 10,
  /** Longest tourney notes an admin can enter, in characters. */
  tourneyNotesMaxLength: 1000,
  /**
   * Rounds a tourney lobby plays when an admin doesn't set its own round limit (#22, #24). The game's
   * tourney rule gets it from the host tool (GenjiBall-CE#143).
   */
  tourneyRoundLimit: 30,
  /** Highest round limit an admin can set: the game's "tournament rounds" setting goes up to 50. */
  tourneyRoundLimitMax: 50,
  /**
   * Players a tourney lobby holds when an admin doesn't set its own capacity (#22, #24). A tourney's
   * capacity is the sum of its lobbies': past it, the Tourneys page says "full" and admins add a lobby.
   */
  tourneyLobbyCapacity: 10,
  /** Highest capacity an admin can give a lobby: an Overwatch custom game holds 12 players. */
  tourneyLobbyCapacityMax: 12,
  /**
   * Sign-ups (#31): stored sign-ups per IP an hour, across tourneys. Past it, `429` until the hour has
   * passed. A sign-up of a name already signed up writes nothing and doesn't count.
   */
  tourneySignupsPerHour: 10,
  /**
   * Most sign-ups one tourney stores, removed ones included. Sign-ups past capacity are still taken
   * (admins add lobbies, #24): this only bounds the list a page reads, and what a flood can write.
   */
  tourneySignupsMax: 200,
  /** Largest sign-up body, in bytes. The JSON is a name. */
  tourneySignupBodyMaxBytes: 1024,
  /**
   * Most sign-ups the Discord bot sends in one `POST /api/bot/tourneys/:id/signups`: one for a
   * Register press, more when it catches up on the ones it couldn't send. Each is one row's write.
   */
  botSignupsPerRequest: 50,
  /** Largest bot sign-up body, in bytes: `botSignupsPerRequest` names and Discord user ids. */
  botSignupBodyMaxBytes: 16384,
  /**
   * How long before a tourney's start its assigned hosts get the tourney code values (`lobbyKey`,
   * round limit) from `GET /api/host/tourneys`, in minutes (#25). They stay available until the
   * lobby has a match or the tourney is done or cancelled.
   */
  tourneyCodeLeadMinutes: 60,
  /** Random digits in a lobby's `lobbyKey`, the server's id for it in the game's tourney rule and log. */
  tourneyLobbyKeyDigits: 12,
  /** New lobby keys tried when adding a lobby, should one already be taken (about 1 in 10^12 per lobby). */
  tourneyLobbyKeyAttempts: 3,
  /** Largest verify screenshot (#28), in bytes. A 1440p PNG of the standings is about 2 MB. */
  screenshotMaxBytes: 8 * 1024 * 1024,
  /**
   * How long a browser may keep a verify screenshot, in seconds. A replaced screenshot gets a new
   * key, so an image never changes under its URL. Keep this bounded so removed screenshots age out
   * of existing browser and shared caches within an hour.
   */
  screenshotCacheSeconds: 60 * 60,
  /**
   * Storage caps for verify screenshots: past either one, the oldest are deleted after each upload
   * (the lobby keeps its result and verified mark). R2's free tier holds 10 GB; 8 GB leaves room.
   */
  screenshotsKept: 3000,
  screenshotStorageMaxBytes: 8 * 1024 * 1024 * 1024,
  /** Screenshots older than this many days are deleted by the cron. 0: kept until a cap is reached. */
  screenshotKeepDays: 0,
  /** Most screenshots the cron deletes in one run; the next run goes on. */
  screenshotExpiryBatch: 100,
  /** Staged uploads may attach for this long before orphan cleanup can delete their reserved key. */
  screenshotUploadGraceSeconds: 15 * 60,

  /**
   * Tiers with a rank tag in game and on the site, lowest first. A player is in the highest tier
   * whose threshold their display rating reaches; below the first, no tier. The colours are the
   * tuned ones in genjiball-ui docs/brand.md (Rank tiers), so every tier reads on the dark background;
   * the game gets them from here, through the host tool's code (`/api/rank-tags`). Sovereign, the top
   * tier, was God, a name now given to the 1v1 tourney's winner (`titles`).
   * A `siteOnly` tier (Rookie) shows on the site and the Discord bot's rank roles but has no rank tag
   * in game: `/api/rank-tags` leaves it out, so the game's tiers stay as they are.
   */
  tiers: [
    { label: "Rookie", color: [143, 211, 202], threshold: 1000, siteOnly: true },
    { label: "Apprentice", color: [207, 131, 88], threshold: 1300 },
    { label: "Master", color: [232, 211, 79], threshold: 1600 },
    { label: "Grandmaster", color: [240, 156, 23], threshold: 1900 },
    { label: "Ascendant", color: [112, 154, 251], threshold: 2100 },
    { label: "Champion", color: [251, 87, 93], threshold: 2300 },
    { label: "Sovereign", color: [183, 119, 248], threshold: 2500 },
  ] as Tier[],

  /** How long `/api/titles` waits for the bot's titles before it answers without them. */
  titlesTimeoutMs: 2000,

  /**
   * Titles: God and Demigod, won in the 1v1 tourney held every two months and given by the Discord
   * staff as a role per region. The Discord bot keeps who has them (its `GET /titles`, through the
   * `BOT` service binding); `/api/titles` lists them in this order, at most `max` of each per region,
   * and the site gives their leaderboard row and profile the title's effect. A player keeps their tier: a title isn't one.
   */
  titles: [
    { label: "God", max: 1 },
    { label: "Demigod", max: 3 },
  ] as Title[],
  /** Most players one `/api/tiers` request asks for. The Discord bot asks for all it has linked at once. */
  tiersMaxPlayers: 200,

  /**
   * Rated rounds a player needs before they show on the leaderboard and get a tier. Low, so someone
   * who drops into one lobby sees themselves on it; `ratingMatchMaxChange` keeps a lucky first match
   * from putting them high.
   */
  minRankedRounds: 3,
  /**
   * A player with no rated round in this many days is inactive: they stay on the leaderboard with
   * an "Inactive since <last played>" mark, and get no rank tag in game.
   */
  inactiveAfterDays: 30,
  /** Players per leaderboard page. */
  leaderboardPageSize: 50,
  /** Days back the leaderboard's rating change counts from: each row's rating now against its rating then. */
  leaderboardChangeDays: 7,
  /** The most days the leaderboard's "last played" filter (`?played=`) reaches back. */
  leaderboardFilterMaxDays: 365,
  /** Matches on a player page, newest first. */
  playerRecentMatches: 20,
  /**
   * Most rated rounds a match page replays to show each round's rating change (`/api/matches/:id`,
   * src/site/round-changes.ts). A replay takes about 0.07 ms of CPU per round of 12 players: a longer
   * match shows no round changes, to stay inside the free plan's CPU time.
   */
  roundChangesMaxRatedRounds: 60,
  /** Matches a page of the recent matches (`/api/recent`), newest first. */
  recentMatchesPageSize: 20,
  /**
   * Most names in the rank tags (`/api/rank-tags`), the best ones. Each costs Workshop elements;
   * GenjiBall-CE docs/rank-tags.md asks for under about 500.
   */
  rankTagsMaxNames: 500,
  /** How long the rank tags may be cached, in seconds. Tags only need to change about once a day. */
  rankTagsCacheSeconds: 60 * 60,
  /** Most players a name search (`/api/players?search=`) answers. 25 is what Discord's autocomplete shows. */
  playerSearchLimit: 25,
  /**
   * Fewest characters a name search takes. Each search reads every alias (a "contains" match can't
   * use an index), so one letter isn't allowed to match half the players.
   */
  playerSearchMinLength: 2,
  /**
   * Most opponents a player page lists under "most eliminated" and "most eliminated by" (#18). Costs
   * nothing to raise: the page reads every opponent's row once either way (docs/database.md).
   */
  playerRivalsLimit: 5,
  /** Most matches one read of the match feed (`/api/matches?after=`) answers. */
  matchFeedLimit: 20,
  /**
   * How long a browser may keep a public read (leaderboard, player, match), in seconds. Also the
   * default for every public GET route that doesn't set its own (`src/public.ts`).
   */
  publicCacheSeconds: 60,
  /**
   * Public reads also go through Cloudflare's cache in each data centre (`src/public.ts`): visitors
   * asking for the same URL within its `Cache-Control` lifetime share one answer, and one set of D1
   * reads. `PUBLIC_EDGE_CACHE = "false"` turns it off (the tests do, so each sees its own data).
   */
  publicEdgeCache: true,

  /**
   * Link previews: a link to a player, match or compare page posted in Discord, X and the like shows
   * that page's own title and description (src/site/preview.ts). Only a request whose user agent has
   * one of these in it gets them, so a visitor's page costs no database read.
   */
  linkPreviewAgents: [
    "Discordbot",
    "Twitterbot",
    "facebookexternalhit",
    "Slackbot",
    "TelegramBot",
    "WhatsApp",
    "LinkedInBot",
    "redditbot",
    "Embedly",
    "SkypeUriPreview",
    "Iframely",
    "Mastodon",
    "Cardyb",
    "Applebot",
  ] as string[],
  /**
   * Search engines (src/site/search.ts): a request with one of these in its user agent gets a player
   * page with the player's name and description in the HTML, for the engines that run no scripts.
   */
  searchAgents: ["Googlebot", "Google-InspectionTool", "bingbot", "DuckDuckBot", "YandexBot"],
  /** Players a compare page shows at most (`compareMax` in site/pages/compare.ts): its link preview names as many. */
  compareMaxPlayers: 3,

  /**
   * Live lobbies (#11): how often the host tool sends a heartbeat while a ranked lobby is open, in
   * seconds. The heartbeat's answer says this, so the host tool follows the server. A heartbeat of an
   * open lobby is one row written, opening one two, closing one: a lobby open an hour is about 62
   * (docs/database.md, "Live lobbies").
   */
  lobbyHeartbeatSeconds: 60,
  /**
   * Shortest time between a host's heartbeat and its last heartbeat or close, in seconds. A sooner one
   * gets 429 and writes nothing. A close keeps the row, so a host tool gone wrong, even one closing
   * and reopening in a loop, can't cost more than 6 rows a minute.
   */
  lobbyHeartbeatMinSeconds: 30,
  /** A lobby with no heartbeat for this long is gone: it isn't listed, and the cron deletes it. Three missed heartbeats. */
  lobbyTtlSeconds: 180,
  /** Longest lobby name a heartbeat can send, in characters. */
  lobbyNameMaxLength: 64,
  /** Most players a heartbeat can report: an Overwatch custom game holds 12. */
  lobbyPlayersMax: 12,
  /** Longest player name a heartbeat can list, in characters. A BattleTag name is at most 12; console names a little more. */
  lobbyPlayerNameMaxLength: 32,
  /** Largest heartbeat body, in bytes. With the players' names, at most about 1 KB. */
  lobbyBodyMaxBytes: 2048,
  /**
   * How long a browser may keep the live lobby list (`/api/lobbies`), in seconds. The Lobbies page
   * asks again this often (`lobbiesRefreshMs` in site/pages/live.ts): change both.
   */
  lobbiesCacheSeconds: 15,
  /**
   * How long a browser may keep a CORS preflight answer for the public routes, in seconds
   * (`Access-Control-Max-Age`). Chrome caps it at 2 hours, Firefox at 24.
   */
  corsMaxAgeSeconds: 2 * 60 * 60,

  /**
   * Most points in a rating history graph (`/api/players/:id/history`, #17). A longer history is
   * thinned to this many, evenly over its matches, keeping the first, the last and the peak.
   * At least 3.
   */
  ratingHistoryMaxPoints: 200,
  /** Rated rounds in a player's recent form, newest first. */
  recentFormRounds: 20,
  /**
   * Records page (`/api/records`, #19). The cron keeps one `match_stats` row per accepted match,
   * following the match feed: at most this many matches a run (each reads about 1,200 rows). Keep
   * batches small for the free plan's 10 ms CPU limit, including long matches.
   */
  recordsMatchesPerRun: 10,
  /**
   * A region's records are recomputed at most this often, in minutes, and only when its matches or
   * ratings changed (or a new day started, for the activity). Each refresh reads about one row a
   * match in the region for the top hosts (docs/database.md, "Records").
   */
  recordsRefreshMinutes: 60,
  /**
   * D1 queries a Worker invocation may make: 50 on the free plan. The cron counts its own and
   * leaves the rating work and the records for the next run when they might not fit.
   */
  d1QueriesPerInvocation: 50,
  /**
   * Queries the cron keeps for its cleanup, outside the ratings and records: the stale live lobbies
   * (1, first) and screenshot expiry (7 at most, last: pending deletes twice, the old ones, the
   * expiry batch).
   */
  cronCleanupQueries: 8,
  /** Days of activity on the records page (matches, rounds and players a day, UTC), today included. */
  recordsActivityDays: 28,
  /** Hosts in the records' top hosts, most matches first. */
  recordsTopHosts: 10,
  /**
   * A match sets a record (deflects in a round, kills, wins) only with at least this
   * many different players, bots left out, and this many rated rounds: a long 1v1 or a lobby that
   * barely played doesn't. It still counts in the activity and top hosts. Applied when a region's
   * page is rebuilt, so a change shows at its next rebuild (a new UTC day at the latest).
   */
  recordsMinPlayers: 4,
  recordsMinRatedRounds: 5,
  /** Holders shown per record, best first, each player once (at their best). */
  recordsTop: 5,
  /**
   * The best matches read per match record to find `recordsTop` different players: a player who holds
   * several of the top matches takes one place. Rows read per record and period.
   */
  recordsTopScan: 50,
  /**
   * The most `rating_history` rows read for the highest ratings, per period: rows from the top down to
   * the `recordsTop`-th best current rating (a player's peak is at least their rating now), at most this.
   */
  recordsRatingScan: 250,
};

export type Config = typeof defaults;
export type LogLevel = "error" | "info" | "debug";

export interface Region {
  /** Lowercase letters: `eu`. */
  id: string;
  label: string;
}

/** The region with this id, or null when it isn't one of `regions`. */
export function findRegion(
  regions: readonly Region[],
  id: string | null | undefined,
): Region | null {
  const key = id?.trim().toLowerCase();
  return regions.find((region) => region.id === key) ?? null;
}

/** The ids of `regions`, in order. */
export function regionIds(regions: readonly Region[]): string[] {
  return regions.map((region) => region.id);
}

/** The message for a `field` that isn't one of `regions`: `region must be one of eu, na`. */
export function notARegion(regions: readonly Region[], field: string): string {
  return `${field} must be one of ${regionIds(regions).join(", ")}`;
}

export interface TournamentLossBand {
  /** For a display rating under this before the tourney. */
  below: number;
  maxLoss: number;
}

export interface Tier {
  label: string;
  /** RGB, 0–255. */
  color: [number, number, number];
  /** Lowest display rating in the tier. */
  threshold: number;
  /** On the site and the Discord bot only: no rank tag in game (`/api/rank-tags` leaves it out). */
  siteOnly?: boolean;
}

export interface Title {
  /** As the Discord bot sends it, and as the site shows it. */
  label: string;
  /** Most players with the title in one region. */
  max: number;
}

const logLevels: readonly LogLevel[] = ["error", "info", "debug"];

/** The config for one request: the defaults, overridden by the vars that are set. */
export function loadConfig(env: Partial<Env>): Config {
  const config = structuredClone(defaults);
  const logLevel = env.LOG_LEVEL?.trim().toLowerCase();
  if (logLevel && (logLevels as string[]).includes(logLevel)) {
    config.logLevel = logLevel as LogLevel;
  }
  if (env.TEST_SERVER !== undefined)
    config.testServer = env.TEST_SERVER.trim().toLowerCase() === "true";
  if (env.PUBLIC_EDGE_CACHE !== undefined)
    config.publicEdgeCache = env.PUBLIC_EDGE_CACHE.trim().toLowerCase() !== "false";
  const matchesPerRun = Number(env.RATING_MATCHES_PER_RUN);
  if (Number.isInteger(matchesPerRun) && matchesPerRun > 0)
    config.ratingMatchesPerRun = matchesPerRun;
  return config;
}
