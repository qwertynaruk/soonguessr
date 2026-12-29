import type { MapId } from "./geo.ts";

// KV documents: 'users', 'rooms', 'alltime' and one 'week:<monday>' per week.
export type User = {
  id: string;
  username: string;
  name: string;
  pass: string;
  createdAt: string;
};
export type Users = Record<string, User>;

/** One single-play daily attempt. Created at start so a restart is visible. */
export type Play = {
  user: string;
  date: string;
  map: MapId;
  startedAt: string;
  restarts?: number;
  finishedAt?: string;
  score?: number;
  rounds?: number[];
};

/** A finished room game, as it counts for the rankings. */
export type GameResult = {
  id: string;
  map: MapId;
  date: string;
  rounds: number;
  players: { user: string; points: number }[];
};

export type WeekDoc = { plays: Record<string, Play>; games: GameResult[] };

export type Agg = {
  rounds: number;
  points: number;
  games: number;
  wins: number;
};
export type AllTime = Partial<Record<MapId, Record<string, Agg>>>;

export const weekKey = (monday: string) => `week:${monday}`;
export const playKey = (date: string, map: MapId, user: string) =>
  `${date}|${map}|${user}`;
export const emptyWeek = (): WeekDoc => ({ plays: {}, games: [] });

/** Players with the top total win; a game needs two or more players to have a winner. */
export function winners(g: GameResult): Set<string> {
  if (g.players.length < 2) return new Set();
  const top = Math.max(...g.players.map((p) => p.points));
  return new Set(g.players.filter((p) => p.points === top).map((p) => p.user));
}

export function addAgg(
  all: AllTime,
  map: MapId,
  user: string,
  rounds: number,
  points: number,
  win: boolean,
) {
  const byUser = (all[map] ??= {});
  const a = (byUser[user] ??= { rounds: 0, points: 0, games: 0, wins: 0 });
  a.rounds += rounds;
  a.points += points;
  a.games += 1;
  if (win) a.wins += 1;
}
