import assert from "node:assert/strict";
import { test } from "node:test";
import { buildBoard } from "../lib/board.ts";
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
import { emptyDb, playKey } from "../lib/model.ts";
import { checkPin, hashPin, sign, verify } from "../lib/secure.ts";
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

test("a round is scored on time and zero when late", () => {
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

test("PIN hashes verify only the right PIN", () => {
  const h = hashPin("1234");
  assert.ok(checkPin("1234", h));
  assert.equal(checkPin("4321", h), false);
  assert.equal(checkPin("1234", "broken"), false);
});

test("board ranks the week and all time per map", () => {
  const db = emptyDb();
  for (const [id, name] of [
    ["a", "Aom"],
    ["b", "Ben"],
    ["c", "Cat"],
  ])
    db.users.push({ id, name, pin: "", createdAt: "" });
  const play = (
    date: string,
    user: string,
    score?: number,
    restarts?: number,
  ) => {
    db.plays[playKey(date, "world", user)] = {
      user,
      date,
      map: "world",
      startedAt: "",
      ...(score === undefined ? {} : { finishedAt: "x", score }),
      ...(restarts ? { restarts } : {}),
    };
  };
  play("2026-12-21", "a", 20000); // previous week: counts for all time only
  play("2026-12-28", "a", 10000);
  play("2026-12-29", "a", 5000);
  play("2026-12-28", "b", 15000, 1);
  play("2026-12-29", "b"); // started, not finished
  db.plays[playKey("2026-12-29", "thailand", "c")] = {
    user: "c",
    date: "2026-12-29",
    map: "thailand",
    startedAt: "",
    finishedAt: "x",
    score: 99,
  };

  const board = (me: string, map: "world" | "thailand" = "world") =>
    buildBoard(db, map, "2026-12-29", "2026-12-28", me);
  const a = board("a");
  assert.deepEqual(
    a.week.map((r) => [r.rank, r.name, r.total, r.played]),
    [
      [1, "Aom", 15000, 2],
      [1, "Ben", 15000, 1],
      [3, "Cat", 0, 0],
    ],
  );
  const ben = a.week.find((r) => r.id === "b");
  assert.deepEqual(ben?.days.slice(0, 2), [
    { score: 15000, restarts: 1 },
    null,
  ]);
  assert.deepEqual(a.all[0], {
    rank: 1,
    id: "a",
    name: "Aom",
    total: 35000,
    games: 3,
    avg: 11667,
    best: 20000,
  });
  assert.deepEqual(a.today, { state: "done", score: 5000 });
  assert.deepEqual(board("b").today, { state: "playing", restarts: 0 });
  assert.deepEqual(board("c").today, { state: "new" });
  assert.equal(board("c", "thailand").week[0].total, 99);
});
