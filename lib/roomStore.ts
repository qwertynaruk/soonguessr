import { kvGet, kvTx } from './kv.ts';
import { addAgg, emptyWeek, weekKey, winners, type AllTime, type WeekDoc } from './model.ts';
import { advance, leave, prune, result, type Rooms } from './rooms.ts';
import { bangkokDate, weekStart } from './time.ts';

/** All rooms as of `now` (time-driven rounds already applied; nothing written). */
export async function readRooms(now: number): Promise<Rooms> {
  const [doc] = await kvGet(['rooms']);
  const rooms = (doc ?? {}) as Rooms;
  for (const r of Object.values(rooms)) advance(r, now);
  return rooms;
}

export const needsRecording = (rooms: Rooms) => Object.values(rooms).some((r) => r.status === 'finished' && !r.recorded);

/**
 * Every room write goes through here. In the same atomic write it books any
 * finished game into this week's results and the all-time totals, exactly once.
 */
export function roomsTx<R>(now: number, fn: (rooms: Rooms) => { value: R; save: boolean }): Promise<R> {
  const date = bangkokDate(now);
  return kvTx(['rooms', weekKey(weekStart(date)), 'alltime'], (docs) => {
    const rooms = (docs[0] ?? {}) as Rooms;
    const week = (docs[1] ?? emptyWeek()) as WeekDoc;
    const all = (docs[2] ?? {}) as AllTime;
    let changed = false;
    for (const r of Object.values(rooms)) {
      advance(r, now);
      if (r.status !== 'finished' || r.recorded) continue;
      const res = result(r, date);
      if (!week.games.some((g) => g.id === res.id)) {
        week.games.push(res);
        const won = winners(res);
        for (const p of res.players) addAgg(all, res.map, p.user, res.rounds, p.points, won.has(p.user));
      }
      r.recorded = true;
      changed = true;
    }
    changed = prune(rooms, now) || changed;
    const out = fn(rooms);
    docs[0] = rooms;
    docs[1] = week;
    docs[2] = all;
    return { value: out.value, save: out.save || changed };
  });
}

/** A player is in one room at a time: joining or creating a room leaves the others. */
export function leaveOthers(rooms: Rooms, userId: string, keep?: string) {
  for (const [id, r] of Object.entries(rooms)) {
    if (id === keep || !r.players[userId] || r.players[userId].left) continue;
    if (leave(r, userId)) delete rooms[id];
  }
}
