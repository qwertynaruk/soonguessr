import {
  MAPS,
  ROUNDS,
  distanceKm,
  isMapId,
  points,
  type LatLng,
  type MapId,
} from "./geo.ts";

export const ROUND_MS = 90_000;
// Covers the auto-submit's network trip after the client timer hits zero.
export const GRACE_MS = 5_000;

/**
 * Daily game progress, kept in a signed token on the client so a round costs
 * no database write. t is when the current round started (null between rounds).
 */
export type GameState = {
  k: "g";
  u: string;
  d: string;
  m: MapId;
  r: number;
  t: number | null;
  s: number[];
  g: ([number, number] | null)[];
};

export function newGame(
  user: string,
  date: string,
  map: MapId,
  now: number,
): GameState {
  return { k: "g", u: user, d: date, m: map, r: 0, t: now, s: [], g: [] };
}

export function isGameState(v: unknown): v is GameState {
  const s = v as GameState | null;
  return (
    s?.k === "g" &&
    typeof s.u === "string" &&
    typeof s.d === "string" &&
    isMapId(s.m) &&
    Number.isInteger(s.r) &&
    s.r >= 0 &&
    s.r < ROUNDS &&
    (s.t === null || typeof s.t === "number") &&
    Array.isArray(s.s) &&
    Array.isArray(s.g)
  );
}

/** Starts the round clock once; resuming a round keeps its original start. */
export function startRound(st: GameState, now: number): GameState {
  return st.t === null ? { ...st, t: now } : st;
}

export function applyGuess(
  st: GameState & { t: number },
  answer: LatLng,
  guess: LatLng | null,
  now: number,
) {
  const late = now > st.t + ROUND_MS + GRACE_MS;
  const counted = late ? null : guess;
  const km = guess ? distanceKm(guess, answer) : null;
  const pts = counted && km !== null ? points(km, MAPS[st.m].maxKm) : 0;
  const next: GameState = {
    ...st,
    r: st.r + 1,
    t: null,
    s: [...st.s, pts],
    g: [
      ...st.g,
      counted ? [+counted.lat.toFixed(6), +counted.lng.toFixed(6)] : null,
    ],
  };
  return { next, points: pts, km, late };
}

/** n distinct indexes below size; rand(i) supplies the i-th draw (uint32). */
export function pickDistinct(
  n: number,
  size: number,
  rand: (i: number) => number,
): number[] {
  const out: number[] = [];
  for (let i = 0; out.length < Math.min(n, size); i++) {
    const idx = rand(i) % size;
    if (!out.includes(idx)) out.push(idx);
  }
  return out;
}
