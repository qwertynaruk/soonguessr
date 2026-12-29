import type { MapId } from './geo.ts';
import { playKey, type Db, type Play } from './model.ts';
import { weekDates } from './time.ts';

export type DayCell = { score: number; restarts: number } | null;
export type WeekRow = { rank: number; id: string; name: string; total: number; played: number; days: DayCell[] };
export type AllRow = { rank: number; id: string; name: string; total: number; games: number; avg: number; best: number };
export type TodayState =
  | { state: 'new' }
  | { state: 'playing'; restarts: number }
  | { state: 'done'; score: number };
export type MapBoard = { today: TodayState; week: WeekRow[]; all: AllRow[] };

const done = (p: Play | undefined): p is Play & { score: number } => !!p?.finishedAt && typeof p.score === 'number';

// Equal totals share a rank (1, 2, 2, 4); names break display order.
function ranked<T extends { total: number; name: string }>(rows: T[]): (T & { rank: number })[] {
  const sorted = [...rows].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'th'));
  return sorted.map((row) => ({ ...row, rank: 1 + sorted.filter((o) => o.total > row.total).length }));
}

export function buildBoard(db: Db, map: MapId, today: string, weekStartDate: string, me: string): MapBoard {
  const dates = weekDates(weekStartDate);
  const finished = Object.values(db.plays).filter((p) => p.map === map && done(p));

  const week = db.users.map((u) => {
    const days: DayCell[] = dates.map((d) => {
      const p = db.plays[playKey(d, map, u.id)];
      return done(p) ? { score: p.score, restarts: p.restarts ?? 0 } : null;
    });
    const total = days.reduce((sum, c) => sum + (c?.score ?? 0), 0);
    return { id: u.id, name: u.name, total, played: days.filter(Boolean).length, days };
  });

  const all = db.users.map((u) => {
    const scores = finished.filter((p) => p.user === u.id).map((p) => p.score as number);
    const total = scores.reduce((a, b) => a + b, 0);
    return {
      id: u.id,
      name: u.name,
      total,
      games: scores.length,
      avg: scores.length ? Math.round(total / scores.length) : 0,
      best: scores.length ? Math.max(...scores) : 0,
    };
  });

  const mine = db.plays[playKey(today, map, me)];
  const todayState: TodayState = !mine
    ? { state: 'new' }
    : done(mine)
      ? { state: 'done', score: mine.score }
      : { state: 'playing', restarts: mine.restarts ?? 0 };

  return { today: todayState, week: ranked(week), all: ranked(all) };
}
