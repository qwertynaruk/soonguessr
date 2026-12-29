import type { MapId } from "./geo.ts";
import {
  addAgg,
  playKey,
  winners,
  type Agg,
  type AllTime,
  type Users,
  type WeekDoc,
} from "./model.ts";

// Rooms can be 4 to 10 rounds, so players are compared on points per round.
// With fewer rounds than this, one lucky round could top the table.
export const MIN_ROUNDS = 10;

export type Row = Agg & {
  rank: number | null;
  id: string;
  name: string;
  avg: number;
  restarts: number;
};
export type TodayState =
  | { state: "new" }
  | { state: "playing"; restarts: number }
  | { state: "done"; score: number };
export type MapBoard = { today: TodayState; week: Row[]; all: Row[] };

/** Daily attempts and room games of one week, summed per player. */
function weekTotals(week: WeekDoc, map: MapId) {
  const acc: AllTime = {};
  const restarts: Record<string, number> = {};
  for (const p of Object.values(week.plays)) {
    if (p.map !== map) continue;
    if (p.finishedAt && typeof p.score === "number")
      addAgg(acc, map, p.user, p.rounds?.length ?? 5, p.score, false);
    if (p.restarts) restarts[p.user] = (restarts[p.user] ?? 0) + p.restarts;
  }
  for (const g of week.games) {
    if (g.map !== map) continue;
    const won = winners(g);
    for (const p of g.players)
      addAgg(acc, map, p.user, g.rounds, p.points, won.has(p.user));
  }
  return { totals: acc[map] ?? {}, restarts };
}

function toRows(
  users: Users,
  totals: Record<string, Agg>,
  restarts: Record<string, number> = {},
): Row[] {
  const rows: Row[] = Object.values(users).map((u) => {
    const a = totals[u.id] ?? { rounds: 0, points: 0, games: 0, wins: 0 };
    return {
      ...a,
      id: u.id,
      name: u.name,
      restarts: restarts[u.id] ?? 0,
      avg: a.rounds ? Math.round(a.points / a.rounds) : 0,
      rank: null,
    };
  });
  const ranked = rows.filter((r) => r.rounds >= MIN_ROUNDS);
  const rest = rows.filter((r) => r.rounds < MIN_ROUNDS);
  ranked.sort(
    (a, b) =>
      b.avg - a.avg ||
      b.rounds - a.rounds ||
      a.name.localeCompare(b.name, "th"),
  );
  rest.sort(
    (a, b) => b.rounds - a.rounds || a.name.localeCompare(b.name, "th"),
  );
  // Equal averages share a rank (1, 2, 2, 4).
  for (const r of ranked)
    r.rank = 1 + ranked.filter((o) => o.avg > r.avg).length;
  return [...ranked, ...rest];
}

export function buildBoard(
  users: Users,
  week: WeekDoc,
  all: AllTime,
  map: MapId,
  today: string,
  me: string,
): MapBoard {
  const mine = week.plays[playKey(today, map, me)];
  const todayState: TodayState = !mine
    ? { state: "new" }
    : mine.finishedAt && typeof mine.score === "number"
      ? { state: "done", score: mine.score }
      : { state: "playing", restarts: mine.restarts ?? 0 };
  const { totals, restarts } = weekTotals(week, map);
  return {
    today: todayState,
    week: toRows(users, totals, restarts),
    all: toRows(users, all[map] ?? {}),
  };
}
