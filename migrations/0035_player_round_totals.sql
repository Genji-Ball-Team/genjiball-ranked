-- A player's round stats (`GET /api/players/:id/stats`) read every round they played: 1,783 rows a
-- call on prod, 42% of a day's reads. Like `kills` and `round_wins`, they're counted at upload now, per
-- player and match, over the rated rounds the player finished (`round_players.position` set).
-- See docs/database.md, "Match stats and head-to-head".
ALTER TABLE match_players ADD COLUMN rated_rounds INTEGER NOT NULL DEFAULT 0;
ALTER TABLE match_players ADD COLUMN rated_kills INTEGER NOT NULL DEFAULT 0;
-- Of `rated_rounds`, the ones whose log has deflects (a legacy log has none), and the totals over those.
ALTER TABLE match_players ADD COLUMN deflect_rounds INTEGER NOT NULL DEFAULT 0;
ALTER TABLE match_players ADD COLUMN deflects INTEGER NOT NULL DEFAULT 0;
-- Deflects, plus being eliminated by a ball someone sent.
ALTER TABLE match_players ADD COLUMN touches INTEGER NOT NULL DEFAULT 0;
-- Finishing places added up (1 = won): the average place is this over `rated_rounds`.
ALTER TABLE match_players ADD COLUMN position_sum INTEGER NOT NULL DEFAULT 0;

-- One pass over `round_players`, writing only the rows of players who finished a rated round.
UPDATE match_players SET rated_rounds = t.rounds, rated_kills = t.kills, deflect_rounds = t.deflect_rounds,
  deflects = t.deflects, touches = t.touches, position_sum = t.position_sum
FROM (
  SELECT r.match_id, rp.log_id, COUNT(*) AS rounds, SUM(rp.kills) AS kills, COUNT(rp.deflects) AS deflect_rounds,
    COALESCE(SUM(rp.deflects), 0) AS deflects,
    COALESCE(SUM(rp.deflects + (rp.killer_id IS NOT NULL)), 0) AS touches, SUM(rp.position) AS position_sum
  FROM round_players rp JOIN rounds r ON r.id = rp.round_id
  WHERE rp.position IS NOT NULL AND r.rated = 1
  GROUP BY r.match_id, rp.log_id
) t
WHERE t.match_id = match_players.match_id AND t.log_id = match_players.log_id;
