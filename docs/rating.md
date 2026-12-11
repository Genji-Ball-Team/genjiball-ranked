# Rating

The rating engine is `src/rating/engine.ts`. It's pure: it takes rounds and returns ratings, and doesn't touch the database. Its tunables are the `rating…`, `display…` and `tiers` entries in `src/config.ts`.

The priority is a **stable leaderboard**: one round, one lucky streak or one bad night shouldn't move anyone far.

## What is rated

Each rated round is one game of [OpenSkill](https://github.com/philihp/openskill.js) (Plackett-Luce), ranked by its finishing order. What counts as a rated round comes from GenjiBall-CE [`docs/ranked-log.md`](https://github.com/Genji-Ball-Team/GenjiBall-CE/blob/v1.3.3R/docs/ranked-log.md), "How the server rates a round":

- Only `WIN` rounds that aren't broken. The order is the winner, then the `ELIM`s from last out to first.
- A player who left during the round is dropped from it: their rating doesn't change, and the others are rated on their order without them. Leaving is never punished.
- **Host AFK.** The host is dropped the same way from the rounds the host tool says they were AFK in (`X-Host-Afk`, [api.md](api.md)): every round that started while the AFK button was on. The host is the player whose `JOIN` has `host` `1` (every id of a host who left and came back). Their stats and round wins still count; only the rating skips them. The upload applies it (`withHostAfk`, `src/upload/host-afk.ts`) before it writes the rounds: the host gets no `position` (`round_players.afk` is set), so the engine and a recompute from scratch never see them in those rounds. The rounds are stored with the match (`matches.host_afk`), so a longer copy or a re-parse drops the host again. New AFK rounds for a rated match rewrite its rounds and make the ratings stale from it, like a late upload.
- A round needs at least 2 players after that (leavers and an AFK host dropped).

The parser builds the finishing order. The engine gets it with player ids (`players.id`) instead of log ids.

## Win streaks

Along with rounds and wins, a rating counts `streak`, the rated rounds won in a row up to now, and `bestStreak`, the longest ever (for the records, #19). A round finished in another place ends the streak; a round the player left, or a host was AFK in, isn't one of theirs, so it doesn't. The streak carries from one match to the next in play order, and is in every history row, so a recompute redoes it like the rest. It doesn't change the rating.

## Damping

A full OpenSkill game moves a rating a lot, and a match has around 25 rounds. So each round moves mu by only 1/`ratingRoundsPerMatch` of what a full game would. `ratingTau`, the uncertainty that keeps old ratings movable, is spread the same way. With the default of 4, a match of 25 rounds moves mu about as much as 6 full games.

Sigma takes each round's full update. It used to be damped too, and then it never settled: a regular with 400 rounds still had a sigma near 6, almost a newcomer's. The engine stayed unsure of everyone, so it kept paying a strong player a lot for beating far weaker ones, and the top of the ladder kept climbing. On test.genjiball.us, match 198 gave a 2331 player +231 for 22 wins against two players at the 900 floor (about 5 points a win; now about 2). Replaying the v1.3.2 logs a second and third time took the top player from 2572 to 3111 and 3283; now it goes from about 2050 to 2440, and slows down.

## Per-match cap

After a match, nobody's display rating is more than `ratingMatchMaxChange` (150) points from where they started it, either way: someone who would move further ends exactly that far, at the mu that shows it (the display curve inverted). It's a safety net for a long lobby against much weaker (or much stronger) players, and for a newcomer's lucky first match now that they show on the leaderboard after 3 rounds. On the v1.3.2 logs it changes prediction by less than 0.01. Tournaments have their own cap (below).

## Per-round loss cap

In each rated round, nobody loses more mu than `ratingRoundLossCap` (3.7) times what winning that same round would have gained them (the others in the same order behind them, damped the same way). A strong player in a lobby of much weaker ones gains very little per win but used to lose a lot for one bad round, so a night of mostly wins could still end down. Only losses are capped, and only mu: sigma, and everyone else in the round, move as without it. The per-match cap still applies after.

It counts from `ratingRoundLossCapFrom` (the 800 start, 2026-10-24 13:30 UTC) in EU, and for every NA match (`ratingRoundLossCapFromByRegion`). Tourney rounds have it too, as they are rated like ranked rounds; the tourney's own loss and gain caps then apply to the whole tourney as before. Duels have no rounds, so it doesn't touch them. Migration 0033 re-rated EU from the 800 start and NA from the start.

## New players

A player new to the board starts at `ratingNewPlayerStart` (800) on the straight display scale: 200/`displayScale` mu under `ratingMu`, which the display eases to about 914. Everyone used to start at 1000, the middle of the board, so a newcomer was rated as an average player while most played well under that, and regulars kept gaining from beating them. On the EU matches of 2026-10-05 to 2026-10-23, starting newcomers at 800 from 2026-10-14 on cut regulars' gain per match with a newcomer from +5.7 to +0.9 display points (other matches about 0), predicted rounds better (log-likelihood +0.03 on the last 20 %) and put no one under 50 rounds in the top 10. Lower starts (750) took farming to about 0 but were no better at predicting.

It only applies to players first rated in a match played from `ratingNewPlayerStartFrom` (the deploy, 2026-10-24) on. Everyone rated before keeps starting at `ratingMu`, so a recompute gives the board it had, and the switch needed none. OpenSkill only cares about the gaps between ratings: starting everyone lower from the first match would change nothing but the numbers shown.

A region can start its new players elsewhere: `ratingNewPlayerStartByRegion` (`regionRatingConfig` gives the rating code a region's config). NA starts at 1000 (mu = `ratingMu`), as everyone did before the 800 start: it has no regulars yet for newcomers to feed and plays tourneys, so its players climb from the middle of the board like EU's first players. EU isn't listed and is exactly as before. NA had no match from `ratingNewPlayerStartFrom` on when this was set (its 7 matches are all older), so nothing needed re-rating.

## Recompute

Ratings are always rebuildable from scratch: `recompute` rates the matches that count (accepted, not void, legacy included) in play order (`played_at`, then id), starting everyone at `ratingMu` ± `ratingSigma` (or `ratingNewPlayerStart`, above). The same matches always give the same ratings. Rating a new match as it arrives (`rateMatch`) gives exactly what a recompute would, as long as it's the newest match. A void or a late upload of an older match needs a recompute.

## Ratings in the database

`src/rating/update.ts` keeps `ratings` and `rating_history` up to date. `src/rating/plan.ts` decides what to write (pure, like the engine) and `src/rating/store.ts` holds the queries.

**Each region is rated apart** (#47). Its leaderboard is the `ratings` and `rating_history` rows whose `board` is the region id, with its own `rating_state` row. `rateNewMatches` and `recomputeRatings` work on one region: its matches, its players' ratings in it, its stale point and version. An EU match never moves an NA rating, and a player who plays in both has two independent ratings. Everything below happens per region. An admin can move a match to the other region (`POST /api/admin/matches/:id/region`): in one batch the old region goes stale from it, loses its history rows, and its players' ratings there go back to their last remaining history row (or are deleted, with none); the match becomes unrated in the new region, where `rateNewMatches` rates it like a late upload (`leaveBoardStatements` in `src/rating/store.ts`).

**Which matches count:** accepted ones (`status`), complete (with `MATCH_END`), or incomplete and started more than `ratingIncompleteGraceHours` ago: until then a longer copy may still arrive. `matches.rated_at` says which matches are in the ratings now.

**A new match.** After an upload stores an accepted match, `rateNewMatches` looks at the matches that count and aren't rated yet:

- After the newest rated match, in play order (`played_at`, then id): rated on top of the current ratings, writing `ratings`, `rating_history` and `rated_at`. This is what a recompute would give.
- Before it (a late upload, or an incomplete match whose grace period just ended): the ratings are **stale** from that match on. It's left for the recompute.

A longer copy that replaces a rated match makes the ratings stale from it too, in the upload's own batch. For whatever else changes a rated match, call `markMatchesChanged` (or put `staleFromMatchesStatement` in the batch that changes it); after a change to the rating config or the engine, `markAllStale`. An admin can do the same for one region with `POST /api/admin/ratings/recompute?region=`, and first see what it would change with `npm run ratings:dry-run -- --region <region>`: a from-scratch recompute on the admin's computer, compared with the stored ratings ([api.md](api.md), "Debug tools").

**Admin actions** ([api.md](api.md), "Admin"). A void marks the ratings stale from the match in the same batch as the status change. Accepting from the review queue and un-voiding make the match accepted and unrated, so `rateNewMatches` treats it like a new upload: rated on top if it's the newest, stale from it if it's late. After each of them the admin API runs `updateRatings` once, like a cron run, so a short tail is recomputed straight away and the cron finishes a longer one. Merging two players, or undoing a merge (#8, [database.md](database.md), "Merging players"), changes who played the merged player's matches: in the same batch each region goes stale from the first rated match they played there (`staleFromPlayersStatement`), and their own ratings and history rows go; the recompute rebuilds them. Merge and undo answer `ratingsStale: true` without recomputing in the request; the cron rebuilds the stale regions.

**Stale ratings** are recorded in `rating_state`: the first match to re-rate. New matches are still rated on top in the meantime, so the leaderboard keeps moving; the recompute redoes them.

**The recompute** (`recomputeRatings`) re-rates from the first stale match on. It starts each player from their last `rating_history` row before it (a history row holds the whole rating), which gives exactly what a recompute from scratch would, and writes only the history and ratings rows that differ. A match that no longer counts loses its history, and a player left with no rated match loses their ratings row. One run re-rates at most `ratingMatchesPerRun` matches (100 by default, about 0.5 ms of CPU each) and moves the stale point past them, so a long recompute continues on the next run.

**The cron** (`[triggers]` in `wrangler.toml`, every 10 minutes) runs `updateRatings`: it rates the matches that became due in each region (incomplete ones past their grace period, or any an upload failed to rate) and carries on the recompute of each region whose ratings are stale. The regions share one run's `ratingMatchesPerRun`, in the order of `regions`; a recompute that didn't fit carries on in the next run. That's 144 runs a day. With the default of 100 matches a run, a full recompute of the v1.3.2 logs (220 matches) takes 3 runs.

The default fits the Workers Standard plan (30 s CPU an invocation; D1 includes 25 billion rows read and 50 million written a month). A day of recomputing at 100 a run reads about 3.6 million rows and writes up to about 230,000, far inside it. That would pass the free tier's 100,000 writes a day, so `wrangler.toml` sets `RATING_MATCHES_PER_RUN = "5"` (production and test server): 720 re-rated matches a day, the table below. A full replay (after a change to the rating, like `migrations/0015_records.sql`) of N matches takes N / 720 days. On the free tier:

| Cost         | Nothing stale             | Recomputing all day                                                                                                                                    |
| ------------ | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Rows read    | about 3 a run, 450 a day  | about 1,250 a run, 180,000 a day (4% of 5 million)                                                                                                     |
| Rows written | none                      | up to about 40 per match re-rated with indexes (8 history rows with 3 index rows each since #19, 8 ratings rows with 2), 28,800 a day (29% of 100,000) |
| Invocations  | 144 a day, out of 100,000 | the same                                                                                                                                               |

A recompute all day on a busy day of uploads (about 45,600 rows written, docs/database.md) is about 74,400 rows written, 74%: room for the records and admin work. At 10 a run it would be 57,600 + 45,600, past the limit, and every 5 minutes would double it too. Raise either only on the Workers Paid plan.

**Queries an invocation.** A cron run counts its D1 queries (`src/budget.ts`) against `d1QueriesPerInvocation` (50) less `cronCleanupQueries` (8, kept for the stale live lobbies and the screenshot cleanup). Each rating step runs only if its most queries still fit (`rateNewQueries` 15, `recomputeQueries` 18); one that doesn't waits for the next run. An admin change that re-rates (a void, a region move, a tourney link) does the same within what's left of its request's `queriesPerRequest` (50, counted from the request's first query), keeping one for its stale check. With both regions busy, a run rates the new matches and recomputes one region, and the other region and the records wait 10 minutes.

**Concurrent writes.** Every rating write is one batch that starts by checking `rating_state.version` and moving it on. If another write landed since the data was read, the batch fails and writes nothing; the cron tries again.

## Display rating and tiers

The leaderboard shows an Elo-like number from mu. With `x = displayScale · (mu − ratingMu)`:

```
x ≥ 0:  display = displayCenter + x
x < 0:  display = displayFloor + (displayCenter − displayFloor) · e^(x / (displayCenter − displayFloor))
```

rounded. A player who started at `ratingMu` began at `displayCenter` (1000); a new player now starts lower (above). Above it the number rises `displayScale` (70) per point of mu. Below it the curve eases toward `displayFloor` (900) and never reaches it, with the same slope at the center, so a weak player settles in the 900s and climbs again as they improve. Sigma doesn't count: a conservative rating, mu − z·sigma (z = 3 in the first version), drifts up as sigma shrinks, so players climbed by playing more, not by getting better. Someone who stops playing keeps their number.

From `displayScaleAfterFrom` (2026-10-24 13:30 UTC, the 800 start's deploy) on, what a player gains or loses is worth `displayScaleAfter` (75) per point of mu instead of 70; what they had before stays as it was shown. Each player keeps `scaleBaseMu`, their mu just before their first match from then on (a new player's start), so with `b = scaleBaseMu`:

```
x = displayScale · (b − ratingMu) + displayScaleAfter · (mu − b)
```

and the curve above as before. A player with no match since has no `scaleBaseMu` and keeps `x = displayScale · (mu − ratingMu)`. The caps and the winner's bonus are in these shown points. A recompute sets `scaleBaseMu` again in play order, so it keeps the rule; migration 0025 re-rated from that moment on to fill it in.

The tiers are Rookie 1000 (site and Discord only: no rank tag in game, light mint green), Apprentice 1300, Master 1600, Grandmaster 1900, Ascendant 2100, Champion 2300 and Sovereign 2500 (dark purple; it was God, now a title for the 1v1 tourney's winner, [api.md](api.md#titles-and-tiers-get-apititlesregioneu-get-apitiersplayers12)). A player shows on the leaderboard, and gets a tier, from `minRankedRounds` (3) rated rounds: someone who drops into one lobby sees themselves there. The per-match cap keeps a lucky first match from putting them high. The labels and colours are those of GenjiBall-CE `src/features/rank-tags.opy`, plus Apprentice (bronze), which that file needs a sixth list for.

## Tuning

`npm run tune:rating -- <log folder>` replays real logs (legacy v1.3.2 files for now) through the parser and the engine, offline, with the config in `src/config.ts`. It prints:

- **Prediction:** before each round is rated, how likely the ratings so far made its finishing order, against a random order (Plackett-Luce log-likelihood, nats per round). Higher is better. Only the newest 40% of rounds count, and only rounds where every player already had 20 rated rounds.
- **Movement:** how far a regular's (50+ rounds) display rating moves in one match: median and 90th percentile. Lower is a steadier leaderboard.

It also prints how many players each tier holds with the config's display scale and with a few others (40 to 100), to pick `displayScale`. `--grid` sweeps `ratingRoundsPerMatch`, `ratingBeta` and `ratingTau` instead.

On the 306 v1.3.2 files of Sep 22 to Oct 3, 2026 (220 matches, 2,728 rated rounds), with sigma undamped, the per-match cap and display scale 70:

| `ratingRoundsPerMatch` | Prediction | Move median | Move p90 |
| ---------------------- | ---------- | ----------- | -------- |
| 1                      | 0.86       | 48          | 150      |
| 2                      | 0.85       | 17          | 109      |
| 3                      | 0.84       | 10          | 74       |
| 4                      | 0.82       | 8           | 55       |
| 5                      | 0.81       | 6           | 44       |
| 10                     | 0.73       | 3           | 22       |

Damping is the setting that matters: higher is steadier but predicts worse, and makes the ratings slower to learn, so players keep climbing toward their real level for longer. The default is **4**: it predicts as well as the old setup (damping 6 with sigma damped too, 0.83) and moves a regular about 40% less a match (median 8 and p90 55, against 14 and 93; the v1.3.2 rating system moved regulars a median of 21 and a p90 of 73). Beta and tau barely change anything.

With those settings, 329 players have 3+ rated rounds: 18 are Apprentice, 7 Master, 2 Grandmaster and none higher. The top two are MauMau (2084) and DrunkenWiz (2043). Scale 80 would add one Ascendant, 100 one Champion; 70 leaves room at the top while the ladder fills with v1.3.3R matches.

- Re-run it when there are a few weeks of v1.3.3R logs, and refit `displayScale` if the tiers fill faster or slower than wanted.
- The host of these lobbies (Fealthy, in every file) comes last: many of their lines are deaths with no attacker, probably rounds they weren't really playing. Check how hosts show up in v1.3.3R logs.
- After changing the rating config, add a migration that marks every rating stale (like `migrations/0007_rating_convergence.sql`), so the cron recomputes them.

## Tournaments

`POST /api/admin/matches/:id/tournament` marks a match. A tournament is rated in four steps (`rateTournament` in `src/rating/engine.ts`, settings in `src/config.ts`):

1. **Rounds.** Its rounds are rated exactly like a ranked lobby's.
2. **Position bonus.** The final standings are rated as one more game, and mu moves `tournamentBonusWeight` (2) times as far as that game would move it. A player's score is rated rounds won × the win value + kills (`KILL`s, not of themselves). The win value grows with the lobby's size at the start (its first rated round, N players): round((N − 1) × (1 + N ÷ 10)) + 1, so 4 players 5, 5 → 7, 6 → 9, 7 → 11, 8 → 14, 10 → 19, 12 → 25. Tied scores tie. A player who left keeps the wins and kills they had. The bonus doesn't count as a round: rounds, wins and streaks are the rounds' own.
3. **Caps.** Nobody gains more than `tournamentMaxGain` (250) display points in it. The most anyone loses depends on their display rating before it (`tournamentMaxLossBands`): 50 under 1300 (Apprentice), 75 under 1600 (Master), 100 from 1600 up (`tournamentMaxLoss`).
4. **Winner.** Everyone first on score gets `tournamentWinnerBonus` (50) display points on top, after the caps.

The rounds reward each round's finish and the bonus the whole tourney, so a strong winner isn't punished for being expected to win most rounds. On tourney #1 (EU match 459), Ipseity (10 wins, 34 kills, 2266) gets −87 from the rounds, +44 from the bonus and +50 for winning: +7.

After changing these settings, recompute from the first tournament they should apply to: `POST /api/admin/ratings/recompute?region=eu&from=<match id>` ([api.md](api.md)). Matches before it keep their ratings.

There is one leaderboard per region. Tourney matches are on it with ranked ones; only their rating differs. A tourney is played in one region, and only that region's matches can be linked to its lobbies. A match is a tournament once an admin links it to a tourney lobby (`POST /api/admin/lobbies/:id`, [api.md](api.md)), or marks it by hand with the route above. Unlinking it, or deleting the lobby, makes it a normal match again. Either way the ratings are recomputed from it.

## Duels

A duel is a 1v1 (usually first to 15) that an admin enters by hand on the admin page (`POST /api/admin/duels`, [api.md](api.md#duels)). It changes the region's normal rating, the same one lobbies and tourneys change, and it counts from the moment it's saved: duels are never backdated. Its rating is Elo on the display ratings, not OpenSkill (`duelChange` and `rateDuel` in `src/rating/engine.ts`, settings in `src/config.ts`):

- The winner's expected score is E = 1 ÷ (1 + 10^((loser − winner) ÷ `duelEloDivisor`)). With 800, a 2200 beats a 1900 about 70% of the time.
- The margin is `duelMarginMin` + (winner's score − loser's score) ÷ winner's score: 0.53 for 15-14, 1.5 for 15-0.
- The change is round(`duelK` × (1 − E) × margin), at most `duelMaxChange` (25). The winner gains it and the loser loses it, except that the winner always gains at least `duelMinGain` (5) while the loser loses only the change. So duels add a little rating overall.
- Equal ratings 15-10: +10/−10. 2200 beats 1900 15-14: +5/−4. 1900 beats 2200 15-0: +25/−25.
- A loser close to `displayFloor` loses at most half the way down to it.
- Sigma, rounds, wins and win streaks don't change: a duel has no rated rounds. A player new to the region starts where a new player of that region does.
- Every duel changes ratings: only staff enter them. `duelPairDailyRatedLimit` (0, off) can cap the rated duels of the same two players in a UTC day; past it a duel is listed as "not rated". Whether a duel is rated is decided when it's saved and stored.

A duel is a match row ([database.md](database.md#duels)), so a recompute replays it in play order with everything else, and undoing it (voiding the match) recomputes from it. Discord rank roles follow the rating as always.
