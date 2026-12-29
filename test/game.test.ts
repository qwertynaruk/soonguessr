import assert from "node:assert/strict";
import { test } from "node:test";
import { MIN_ROUNDS, buildBoard } from "../lib/board.ts";
import {
  GRACE_MS,
  ROUND_MS,
  applyGuess,
  isGameState,
  newGame,
  pickDistinct,
  startRound,
} from "../lib/daily.ts";
import { distanceKm, isLatLng, points } from "../lib/geo.ts";
import {
  addAgg,
  emptyWeek,
  playKey,
  winners,
  type AllTime,
  type Users,
} from "../lib/model.ts";
import { checkPassword, hashPassword, sign, verify } from "../lib/secure.ts";
import { bangkokDate, weekDates, weekStart } from "../lib/time.ts";

const BKK = { lat: 13.7563, lng: 100.5018 };
const CNX = { lat: 18.7883, lng: 98.9853 };
const running = (st: ReturnType<typeof newGame>) =>
  st as typeof st & { t: number };

test("distance and points follow the exponential curve", () => {
  assert.ok(Math.abs(distanceKm(BKK, CNX) - 582) < 2);
  assert.equal(points(0.01, 1657.708), 5000);
  assert.equal(points(100, 1657.708), 2735);
  assert.equal(points(1000, 14916.862), 2558);
  assert.equal(points(20000, 14916.862), 0);
});

test("isLatLng rejects junk", () => {
  assert.ok(isLatLng({ lat: 1, lng: 2 }));
  for (const v of [
    null,
    {},
    { lat: 91, lng: 0 },
    { lat: 0, lng: 181 },
    { lat: NaN, lng: 0 },
    { lat: "1", lng: 2 },
  ]) {
    assert.equal(isLatLng(v), false);
  }
});

test("Bangkok day and Monday-based week", () => {
  // 2026-12-27 18:00 UTC is already Monday 28 Dec 01:00 in Bangkok.
  assert.equal(bangkokDate(Date.UTC(2026, 11, 27, 18)), "2026-12-28");
  assert.equal(weekStart("2026-12-28"), "2026-12-28");
  assert.equal(weekStart("2027-01-03"), "2026-12-28"); // Sunday belongs to the week before
  assert.equal(weekStart("2027-01-04"), "2027-01-04");
  assert.equal(weekDates("2026-12-28").at(-1), "2027-01-03");
});

test("pickDistinct skips repeats and stops at the pool size", () => {
  const draws = [7, 17, 7, 3, 27, 1, 2, 9];
  assert.deepEqual(
    pickDistinct(5, 10, (i) => draws[i]),
    [7, 3, 1, 2, 9],
  );
  assert.deepEqual(
    pickDistinct(5, 2, (i) => i),
    [0, 1],
  );
});

test("a daily round is scored on time and zero when late", () => {
  const start = 1_000_000;
  const st = running(newGame("u1", "2026-12-29", "thailand", start));

  const ok = applyGuess(st, BKK, CNX, start + ROUND_MS);
  assert.equal(ok.late, false);
  assert.equal(ok.points, points(distanceKm(CNX, BKK), 1657.708));
  assert.deepEqual([ok.next.r, ok.next.t, ok.next.s], [1, null, [ok.points]]);

  const late = applyGuess(st, BKK, BKK, start + ROUND_MS + GRACE_MS + 1);
  assert.deepEqual([late.late, late.points, late.next.g], [true, 0, [null]]);

  const none = applyGuess(st, BKK, null, start + 1000);
  assert.deepEqual([none.points, none.km], [0, null]);
});

test("startRound keeps a running clock and starts a stopped one", () => {
  const st = newGame("u1", "2026-12-29", "world", 5);
  assert.equal(startRound(st, 99).t, 5);
  assert.equal(startRound({ ...st, t: null }, 99).t, 99);
});

test("signed tokens reject tampering and wrong shapes", () => {
  const st = newGame("u1", "2026-12-29", "world", 5);
  const token = sign(st);
  assert.deepEqual(verify(token), st);
  const [body, mac] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ ...st, s: [5000] })).toString(
    "base64url",
  );
  assert.equal(verify(`${forged}.${mac}`), null);
  assert.equal(verify(`${body}.`), null);
  assert.equal(verify(42), null);
  assert.equal(isGameState({ ...st, m: "mars" }), false);
  assert.equal(isGameState({ ...st, r: 5 }), false);
  assert.equal(
    isGameState(verify(sign({ k: "s", id: "u1", name: "x" }))),
    false,
  );
});

test("password hashes verify only the right password", () => {
  const h = hashPassword("correct horse");
  assert.ok(checkPassword("correct horse", h));
  assert.equal(checkPassword("wrong horse", h), false);
  assert.equal(checkPassword("correct horse", "broken"), false);
});

test("winners: top total wins, ties share, solo games have no winner", () => {
  const g = (pts: number[]) => ({
    id: "g",
    map: "world" as const,
    date: "",
    rounds: 4,
    players: pts.map((points, i) => ({ user: `u${i}`, points })),
  });
  assert.deepEqual([...winners(g([10, 30, 20]))], ["u1"]);
  assert.deepEqual([...winners(g([30, 30]))], ["u0", "u1"]);
  assert.equal(winners(g([30])).size, 0);
});

test("board ranks by average per round, after enough rounds", () => {
  const users: Users = {};
  for (const [id, name] of [
    ["a", "Aom"],
    ["b", "Ben"],
    ["c", "Cat"],
  ])
    users[id] = { id, username: id, name, pass: "", createdAt: "" };
  const week = emptyWeek();
  // Aom: one daily (5 rounds) + one room game (6 rounds) = 11 rounds.
  week.plays[playKey("2026-12-29", "world", "a")] = {
    user: "a",
    date: "2026-12-29",
    map: "world",
    startedAt: "",
    finishedAt: "x",
    score: 20000,
    rounds: [4000, 4000, 4000, 4000, 4000],
  };
  week.games.push({
    id: "r1-1",
    map: "world",
    date: "2026-12-29",
    rounds: 6,
    players: [
      { user: "a", points: 18000 },
      { user: "b", points: 24000 },
    ],
  });
  week.games.push({
    id: "r1-2",
    map: "world",
    date: "2026-12-29",
    rounds: 6,
    players: [{ user: "b", points: 12000 }],
  });
  // Cat started today's daily but did not finish, after one restart; Thailand counts separately.
  week.plays[playKey("2026-12-29", "world", "c")] = {
    user: "c",
    date: "2026-12-29",
    map: "world",
    startedAt: "",
    restarts: 1,
  };
  week.plays[playKey("2026-12-29", "thailand", "c")] = {
    user: "c",
    date: "2026-12-29",
    map: "thailand",
    startedAt: "",
    finishedAt: "x",
    score: 99,
    rounds: [99, 0, 0, 0, 0],
  };
  const all: AllTime = {};
  addAgg(all, "world", "a", 50, 200000, true);

  const board = buildBoard(users, week, all, "world", "2026-12-29", "a");
  assert.equal(MIN_ROUNDS, 10);
  assert.deepEqual(
    board.week.map((r) => [
      r.rank,
      r.name,
      r.rounds,
      r.avg,
      r.wins,
      r.games,
      r.restarts,
    ]),
    [
      [1, "Aom", 11, 3455, 0, 2, 0], // (20000 + 18000) / 11
      [2, "Ben", 12, 3000, 1, 2, 0], // (24000 + 12000) / 12, won the two-player game
      [null, "Cat", 0, 0, 0, 0, 1], // under MIN_ROUNDS: listed, not ranked
    ],
  );
  assert.deepEqual(board.all[0], {
    rank: 1,
    id: "a",
    name: "Aom",
    rounds: 50,
    points: 200000,
    games: 1,
    wins: 1,
    avg: 4000,
    restarts: 0,
  });
  assert.equal(board.all[1].rank, null);
  assert.deepEqual(board.today, { state: "done", score: 20000 });
  assert.deepEqual(
    buildBoard(users, week, all, "world", "2026-12-29", "c").today,
    { state: "playing", restarts: 1 },
  );
  assert.deepEqual(
    buildBoard(users, week, all, "world", "2026-12-29", "b").today,
    { state: "new" },
  );
  assert.equal(
    buildBoard(users, week, all, "thailand", "2026-12-29", "c").week.find(
      (r) => r.id === "c",
    )?.points,
    99,
  );
});
