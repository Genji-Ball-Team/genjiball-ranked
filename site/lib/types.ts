// What the site reads from the public API (docs/api.md, "Site"). Written out here rather than
// imported from src/: the Worker's code is typed for the Workers runtime, the site for the browser.

export interface Region {
  id: string;
  label: string;
}

/** `GET /api/server`. */
export interface Server {
  testServer: boolean;
  regions: Region[];
  /** Regions whose ratings are being recomputed. */
  ratingsUpdating: string[];
}

/** A tier: RGB 0–255, `threshold` the display rating it starts at. */
export interface Tier {
  label: string;
  color: [number, number, number];
  threshold: number;
}

/** A row of `GET /api/leaderboard`. */
export interface LeaderboardPlayer {
  rank: number;
  id: number;
  name: string;
  rating: number;
  rounds: number;
  wins: number;
  lastPlayedAt: string;
  tier: Tier | null;
  siteTier: Tier | null;
  inactiveSince: string | null;
}

/** `GET /api/leaderboard`'s filter (`?tier=`, `?played=`, `?rounds=`, `?min=`, `?max=`), null where it's not set. */
export interface BoardFilter {
  /** `none` for below the first tier, then tiers lowest first, by lowercase label. */
  tiers: string[];
  played: number | null;
  rounds: number | null;
  min: number | null;
  max: number | null;
}

/** `GET /api/leaderboard`. */
export interface Leaderboard {
  region: string;
  page: number;
  pageSize: number;
  /** Which players the page shows, as the API read it: each still at their place on the whole board. */
  filter: BoardFilter;
  /** How many players the filter picks in all; null without one. */
  matched: number | null;
  /** How many players are on the whole board; null before the region's ratings were first counted. */
  total: number | null;
  /** Days back `change` counts from. */
  changeDays: number;
  hasMore: boolean;
  /** `change`: rating now minus a week ago, null when they had none then. */
  players: (LeaderboardPlayer & { change: number | null })[];
}

/** God or Demigod (`GET /api/titles`). */
export type TitleName = "God" | "Demigod";

/** `GET /api/titles`. */
export interface Titles {
  region: string;
  titles: (LeaderboardPlayer & { title: TitleName })[];
}

/** A row of `GET /api/players?search=`. */
export interface FoundPlayer {
  id: number;
  name: string;
  rating: number | null;
  tier: Tier | null;
  matchedAlias: string | null;
}

/** `GET /api/players?search=`. */
export interface FoundPlayers {
  region: string;
  players: FoundPlayer[];
}

/** A player's rating in one region (`GET /api/players/{id}`): a leaderboard row, `rank` null off it. */
export interface PlayerRating extends Omit<LeaderboardPlayer, "rank"> {
  rank: number | null;
  nextTier: Tier | null;
}

/** A match on a player's page. */
export interface PlayerMatch {
  id: number;
  playedAt: string;
  map: string | null;
  legacy: boolean;
  void: boolean;
  tournament: boolean;
  ratingBefore: number | null;
  ratingAfter: number | null;
  /** Their place in the match, as on the match page. */
  place: number | null;
  roundWins: number;
}

/** `GET /api/players/{id}/matches`: older matches. */
export interface PlayerMatches {
  region: string;
  matches: PlayerMatch[];
  /** Their duels among these matches (by id). */
  duels: PlayerDuel[];
  hasMore: boolean;
  /** `before` for the next page; null when there is none. */
  nextBefore: number | null;
}

/** A player in a match of `GET /api/recent`, in place order. */
export interface RecentPlayer {
  id: number;
  name: string;
  place: number;
  roundWins: number;
  kills: number;
  ratingBefore: number | null;
  ratingAfter: number | null;
}

/** `GET /api/recent`: the region's newest matches. */
export interface RecentMatches {
  region: string;
  /** With `?player=`: whose matches these are. */
  player?: { id: number; name: string };
  matches: (Omit<PlayerMatch, "ratingBefore" | "ratingAfter" | "place" | "roundWins"> & {
    players: RecentPlayer[];
  })[];
  hasMore: boolean;
}

/** Who a player eliminates most, or is eliminated by most. */
export interface Rival {
  id: number;
  name: string;
  kills: number;
  rounds: number;
}

/** `GET /api/players/{id}`. */
export interface PlayerPage {
  region: string;
  player: {
    id: number;
    name: string;
    alt: boolean;
    aliases: string[];
    regions: string[];
    rating: PlayerRating | null;
  };
  matches: PlayerMatch[];
  /** Their duels among `matches` (by id). */
  duels: PlayerDuel[];
  moreMatches: boolean;
  /** `before` for `GET /api/players/{id}/matches`; null when there are no more. */
  nextBefore: number | null;
  mostEliminated: Rival[];
  mostEliminatedBy: Rival[];
  /** Kills of theirs on other players and deaths by another player's kill, in the region's accepted matches. */
  eliminations: { kills: number; deaths: number };
  /** Done tourneys in the region they won. */
  tourneyWins: number;
}

/** A point of `GET /api/players/{id}/history`: the rating after a match. */
export interface HistoryPoint {
  matchId: number;
  playedAt: string;
  rating: number;
  /** A duel (`/duels`), not a lobby match. */
  duel?: boolean;
}

/** `GET /api/players/{id}/history`. */
export interface History {
  region: string;
  player: { id: number; name: string };
  matches: number;
  points: HistoryPoint[];
  peak: (HistoryPoint & { siteTier: Tier | null }) | null;
  streak: number;
  bestStreak: number;
  form: {
    rounds: number;
    wins: number;
    averagePosition: number;
    /** Newest first. */
    results: { matchId: number; round: number; position: number; players: number }[];
  };
}

/** A player's whole match on `GET /api/matches/{id}`: `place` is their overall place, 1 the winner. */
export interface MatchPlayer {
  id: number;
  name: string;
  rounds: number;
  wins: number;
  roundWins: number;
  kills: number;
  deflects: number;
  touches: number;
  longestStreak: number;
  ratingBefore: number | null;
  ratingAfter: number | null;
  /** Rating points the match moved them after its last round (its cap, or a tourney's standings). */
  ratingAfterRounds: number | null;
  place: number;
}

/** Where a player finished one round: no position if they left or were away. */
export interface Placement {
  playerId: number;
  name: string;
  position: number | null;
  left: boolean;
  afk: boolean;
  kills: number;
  deflects: number;
  touches: number;
  /** Rating points this round moved them; null when it moved none or isn't known. */
  ratingChange: number | null;
}

export interface Round {
  number: number;
  /** `NONE`: everyone died, replayed. `ABORT`: stopped before anyone won. */
  result: "WIN" | "NONE" | "ABORT";
  rated: boolean;
  /** Why a round isn't rated, when the log broke. */
  broken: string | string[] | null;
  winner: number | null;
  placements: Placement[];
}

/** `GET /api/matches/{id}`. */
export interface Match {
  id: number;
  region: string;
  playedAt: string;
  map: string | null;
  preset: string | null;
  gameVersion: string;
  legacy: boolean;
  void: boolean;
  complete: boolean;
  tournament: boolean;
  tourney: { id: number; name: string; lobby: string } | null;
  players: MatchPlayer[];
  rounds: Round[];
  /** Whether the rounds' `ratingChange` and the players' `ratingAfterRounds` are given. */
  ratingChanges: boolean;
}

/** `GET /api/rules`: how ranked works, from the server's config. */
export interface Rules {
  tiers: (Tier & { siteOnly: boolean })[];
  titles: { label: string; max: number }[];
  minRankedRounds: number;
  inactiveAfterDays: number;
  newPlayerRating: number;
  /** Regions whose new players start elsewhere, by region id. */
  newPlayerRatingByRegion: Record<string, number>;
  matchMaxChange: number;
  floor: number;
  tournament: {
    maxGain: number;
    winnerBonus: number;
    maxLoss: { below: number | null; maxLoss: number }[];
  };
}

/** A player's side of a duel (`GET /api/duels`). */
export interface DuelSide {
  id: number;
  name: string;
  /** Display ratings around the duel; null when it changed no rating. */
  ratingBefore: number | null;
  ratingAfter: number | null;
}

/** `GET /api/duels`: the region's 1v1s, newest first. */
export interface Duels {
  region: string;
  hasMore: boolean;
  duels: {
    id: number;
    playedAt: string;
    winnerScore: number;
    loserScore: number;
    rated: boolean;
    winner: DuelSide;
    loser: DuelSide;
  }[];
}

/** One of a player's duels, from their side. */
export interface PlayerDuel {
  id: number;
  playedAt: string;
  won: boolean;
  score: number;
  opponentScore: number;
  opponent: { id: number; name: string };
  ratingBefore: number | null;
  ratingAfter: number | null;
}

/** An opponent in a player's duel stats. */
export interface DuelOpponent {
  id: number;
  name: string;
  wins: number;
  losses: number;
  score: number;
  opponentScore: number;
  change: number;
  /** When they last dueled (ISO). */
  lastPlayedAt: string;
}

/** `GET /api/players/{id}/duels` (`&vs=` for the duels with one opponent). */
export interface PlayerDuels {
  region: string;
  player: { id: number; name: string };
  vs?: { id: number; name: string };
  duels: number;
  wins: number;
  losses: number;
  score: number;
  opponentScore: number;
  ratingChange: number;
  streak: { won: boolean; length: number } | null;
  bestWin: {
    id: number;
    score: number;
    opponentScore: number;
    opponent: { id: number; name: string };
  } | null;
  beatMost: Omit<DuelOpponent, "score" | "opponentScore" | "lastPlayedAt"> | null;
  beatenByMost: Omit<DuelOpponent, "score" | "opponentScore" | "lastPlayedAt"> | null;
  opponents: DuelOpponent[];
  recent: PlayerDuel[];
}
