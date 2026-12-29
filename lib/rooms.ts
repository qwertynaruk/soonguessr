import { MAPS, distanceKm, isMapId, points, type LatLng, type Loc, type MapId } from './geo.ts';
import type { GameResult } from './model.ts';

export const ROUND_OPTIONS = [4, 6, 8, 10];
export const SECOND_OPTIONS = [30, 60, 90, 120, 150];
export const MAX_PLAYERS = 10;
export const READY_MS = 3_000; // countdown before round 1 so every pano can load
export const REVEAL_MS = 8_000; // answer screen between rounds
export const LATE_MS = 1_000; // a pin sent right at the buzzer still counts
export const IDLE_MS = 2 * 3600_000;

export type RoomGuess = { lat: number; lng: number; km: number; points: number };
export type Room = {
  id: string;
  host: string;
  updatedAt: number;
  map: MapId;
  rounds: number;
  seconds: number;
  status: 'waiting' | 'playing' | 'finished';
  game: number;
  // Insertion order is join order (ids are UUIDs, never integer-like keys).
  players: Record<string, { name: string; left?: boolean }>;
  locs: Loc[];
  round: number;
  roundStart: number;
  roundEnd: number;
  guesses: Record<string, RoomGuess>[];
  recorded?: boolean;
};
export type Rooms = Record<string, Room>;
export type Phase = 'waiting' | 'ready' | 'guess' | 'reveal' | 'finished';

export function createRoom(id: string, host: { id: string; name: string }, now: number): Room {
  return {
    id,
    host: host.id,
    updatedAt: now,
    map: 'world',
    rounds: 6,
    seconds: 90,
    status: 'waiting',
    game: 0,
    players: { [host.id]: { name: host.name } },
    locs: [],
    round: 0,
    roundStart: 0,
    roundEnd: 0,
    guesses: [],
  };
}

export const activeIds = (r: Room) => Object.keys(r.players).filter((id) => !r.players[id].left);

/** Rounds start and end on timestamps, so time alone moves a game forward; no server timer. */
export function advance(r: Room, now: number): void {
  while (r.status === 'playing' && now >= r.roundEnd + REVEAL_MS) {
    if (r.round + 1 >= r.rounds) {
      r.status = 'finished';
      break;
    }
    r.round += 1;
    r.roundStart = r.roundEnd + REVEAL_MS;
    r.roundEnd = r.roundStart + r.seconds * 1000;
  }
}

export function phase(r: Room, now: number): Phase {
  if (r.status !== 'playing') return r.status;
  if (now < r.roundStart) return 'ready';
  return now < r.roundEnd ? 'guess' : 'reveal';
}

// Actions validate first and mutate only on success: a failed action is never saved.
export function join(r: Room, user: { id: string; name: string }): string | null {
  const p = r.players[user.id];
  if (p) {
    delete p.left; // rejoining after a refresh or an accidental leave
    return null;
  }
  if (r.status !== 'waiting') return 'เกมในห้องนี้เริ่มไปแล้ว';
  if (activeIds(r).length >= MAX_PLAYERS) return 'ห้องเต็มแล้ว';
  r.players[user.id] = { name: user.name };
  return null;
}

/** Returns true when the room has nobody left and should be removed. */
export function leave(r: Room, userId: string): boolean {
  const p = r.players[userId];
  if (p) {
    // Mid-game leavers keep their points so far; the round no longer waits for them.
    if (r.status === 'playing') p.left = true;
    else delete r.players[userId];
  }
  const rest = activeIds(r);
  if (r.host === userId && rest.length) r.host = rest[0];
  return rest.length === 0;
}

export function configure(r: Room, userId: string, s: { map?: unknown; rounds?: unknown; seconds?: unknown }): string | null {
  if (r.host !== userId) return 'เฉพาะเจ้าของห้องที่ตั้งค่าได้';
  if (r.status !== 'waiting') return 'ตั้งค่าได้ก่อนเริ่มเกมเท่านั้น';
  if (s.map !== undefined && !isMapId(s.map)) return 'แผนที่ไม่ถูกต้อง';
  if (s.rounds !== undefined && !ROUND_OPTIONS.includes(s.rounds as number)) return 'จำนวนรอบไม่ถูกต้อง';
  if (s.seconds !== undefined && !SECOND_OPTIONS.includes(s.seconds as number)) return 'เวลาต่อรอบไม่ถูกต้อง';
  if (s.map !== undefined) r.map = s.map as MapId;
  if (s.rounds !== undefined) r.rounds = s.rounds as number;
  if (s.seconds !== undefined) r.seconds = s.seconds as number;
  return null;
}

export function start(r: Room, userId: string, locs: Loc[], now: number): string | null {
  if (r.host !== userId) return 'เฉพาะเจ้าของห้องที่เริ่มเกมได้';
  if (r.status !== 'waiting') return 'เกมเริ่มไปแล้ว';
  if (locs.length !== r.rounds) return 'เตรียมจุดไม่ครบ ลองใหม่อีกครั้ง';
  for (const id of Object.keys(r.players)) if (r.players[id].left) delete r.players[id];
  r.status = 'playing';
  r.game += 1;
  r.locs = locs;
  r.round = 0;
  r.roundStart = now + READY_MS;
  r.roundEnd = r.roundStart + r.seconds * 1000;
  r.guesses = locs.map(() => ({}));
  r.recorded = false;
  return null;
}

export function guess(r: Room, userId: string, ll: LatLng, now: number): string | null {
  if (r.status !== 'playing' || now < r.roundStart || now >= r.roundEnd + LATE_MS) return 'รอบนี้ปิดรับคำตอบแล้ว';
  const p = r.players[userId];
  if (!p || p.left) return 'คุณไม่ได้อยู่ในเกมนี้';
  const g = r.guesses[r.round];
  if (g[userId]) return null; // already locked in
  const km = distanceKm(ll, r.locs[r.round]);
  g[userId] = { lat: +ll.lat.toFixed(6), lng: +ll.lng.toFixed(6), km, points: points(km, MAPS[r.map].maxKm) };
  // Everyone has locked in: show the answer now instead of waiting for the clock.
  if (activeIds(r).every((id) => g[id])) r.roundEnd = Math.min(r.roundEnd, now);
  return null;
}

/** Back to the waiting room with the same players (play again, maybe with new settings). */
export function reset(r: Room, userId: string): string | null {
  if (r.host !== userId) return 'เฉพาะเจ้าของห้องที่เริ่มรอบใหม่ได้';
  if (r.status !== 'finished') return 'เกมยังไม่จบ';
  for (const id of Object.keys(r.players)) if (r.players[id].left) delete r.players[id];
  r.status = 'waiting';
  r.locs = [];
  r.guesses = [];
  r.round = 0;
  return null;
}

export const totalFor = (r: Room, user: string, upTo = r.guesses.length) =>
  r.guesses.slice(0, upTo).reduce((sum, g) => sum + (g[user]?.points ?? 0), 0);

export function result(r: Room, date: string): GameResult {
  return {
    id: `${r.id}-${r.game}`,
    map: r.map,
    date,
    rounds: r.rounds,
    players: Object.keys(r.players).map((user) => ({ user, points: totalFor(r, user) })),
  };
}

/** Rooms nobody touched for a while, or that everyone left, are removed (finished games are recorded first). */
export function prune(rooms: Rooms, now: number): boolean {
  let removed = false;
  for (const [id, r] of Object.entries(rooms)) {
    if (r.status === 'finished' && !r.recorded) continue;
    if (now - r.updatedAt > IDLE_MS || activeIds(r).length === 0) {
      delete rooms[id];
      removed = true;
    }
  }
  return removed;
}

export type RoomSummary = { id: string; hostName: string; map: MapId; rounds: number; seconds: number; status: Room['status']; players: number; mine: boolean };

export function summary(r: Room, me: string): RoomSummary {
  return {
    id: r.id,
    hostName: r.players[r.host]?.name ?? '-',
    map: r.map,
    rounds: r.rounds,
    seconds: r.seconds,
    status: r.status,
    players: activeIds(r).length,
    mine: !!r.players[me] && !r.players[me].left,
  };
}

export type RoomView = {
  id: string;
  host: string;
  map: MapId;
  rounds: number;
  seconds: number;
  status: Room['status'];
  phase: Phase;
  game: number;
  round: number;
  msLeft: number;
  players: { id: string; name: string; left: boolean; guessed: boolean; total: number }[];
  loc?: Loc;
  myGuess?: RoomGuess | null;
  reveal?: { answer: LatLng; guesses: (RoomGuess & { id: string; name: string })[] };
  standings?: { id: string; name: string; total: number; rounds: number[] }[];
};

/** What one player may see: other players' pins only once the round is over. */
export function view(r: Room, me: string, now: number): RoomView {
  const ph = phase(r, now);
  const over = ph === 'reveal' || ph === 'finished';
  const g = r.guesses[r.round] ?? {};
  const counted = over ? r.round + 1 : r.round;
  const msLeft = ph === 'ready' ? r.roundStart - now : ph === 'guess' ? r.roundEnd - now : ph === 'reveal' ? r.roundEnd + REVEAL_MS - now : 0;
  const out: RoomView = {
    id: r.id,
    host: r.host,
    map: r.map,
    rounds: r.rounds,
    seconds: r.seconds,
    status: r.status,
    phase: ph,
    game: r.game,
    round: r.round,
    msLeft: Math.max(0, msLeft),
    players: Object.entries(r.players).map(([id, p]) => ({
      id,
      name: p.name,
      left: !!p.left,
      guessed: !!g[id],
      total: totalFor(r, id, counted),
    })),
  };
  if (r.status === 'waiting') return out;
  const loc = r.locs[r.round];
  out.loc = loc;
  out.myGuess = g[me] ?? null;
  if (over) {
    out.reveal = {
      answer: { lat: loc.lat, lng: loc.lng },
      guesses: Object.entries(g).map(([id, x]) => ({ ...x, id, name: r.players[id]?.name ?? '-' })),
    };
  }
  if (ph === 'finished') {
    out.standings = Object.entries(r.players)
      .map(([id, p]) => ({ id, name: p.name, total: totalFor(r, id), rounds: r.guesses.map((x) => x[id]?.points ?? 0) }))
      .sort((a, b) => b.total - a.total);
  }
  return out;
}
