import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Loc } from '../lib/geo.ts';
import {
  LATE_MS,
  MAX_PLAYERS,
  READY_MS,
  REVEAL_MS,
  advance,
  configure,
  createRoom,
  guess,
  join,
  leave,
  phase,
  prune,
  reset,
  result,
  start,
  view,
  type Rooms,
} from '../lib/rooms.ts';

const T0 = 1_000_000;
const host = { id: 'h', name: 'Host' };
const ann = { id: 'a', name: 'Ann' };
const locs = (n: number): Loc[] => Array.from({ length: n }, (_, i) => ({ lat: 13 + i, lng: 100, heading: 0, pano: `p${i}` }));

function startedRoom(rounds = 4, seconds = 30) {
  const r = createRoom('r1', host, T0);
  assert.equal(join(r, ann), null);
  assert.equal(configure(r, 'h', { map: 'thailand', rounds, seconds }), null);
  assert.equal(start(r, 'h', locs(rounds), T0), null);
  return r;
}

test('only the host configures, with the offered values, before the game', () => {
  const r = createRoom('r1', host, T0);
  join(r, ann);
  assert.ok(configure(r, 'a', { rounds: 4 }));
  assert.ok(configure(r, 'h', { rounds: 5 }));
  assert.ok(configure(r, 'h', { seconds: 45 }));
  // A bad value in the same request changes nothing.
  assert.ok(configure(r, 'h', { map: 'thailand', rounds: 7 }));
  assert.equal(r.map, 'world');
  assert.equal(configure(r, 'h', { map: 'thailand', rounds: 10, seconds: 150 }), null);
  assert.deepEqual([r.map, r.rounds, r.seconds], ['thailand', 10, 150]);
});

test('joining: full rooms and running games are closed, members can always come back', () => {
  const r = createRoom('r1', host, T0);
  for (let i = 1; i < MAX_PLAYERS; i++) assert.equal(join(r, { id: `u${i}`, name: `U${i}` }), null);
  assert.ok(join(r, { id: 'late', name: 'Late' }));
  assert.ok(start(r, 'u1', locs(6), T0), 'only the host starts');
  assert.equal(start(r, 'h', locs(6), T0), null);
  assert.ok(join(r, { id: 'late2', name: 'Late2' }));
  leave(r, 'u1');
  assert.equal(r.players.u1.left, true);
  assert.equal(join(r, { id: 'u1', name: 'U1' }), null);
  assert.equal(r.players.u1.left, undefined);
});

test('rounds run on the clock: ready, guess, reveal, next round, finished', () => {
  const r = startedRoom(4, 30);
  assert.equal(phase(r, T0), 'ready');
  assert.equal(phase(r, T0 + READY_MS), 'guess');
  const end1 = T0 + READY_MS + 30_000;
  assert.equal(phase(r, end1), 'reveal');
  advance(r, end1 + REVEAL_MS);
  assert.deepEqual([r.round, r.roundStart, phase(r, end1 + REVEAL_MS)], [1, end1 + REVEAL_MS, 'guess']);
  const finishAt = end1 + 3 * (REVEAL_MS + 30_000) + REVEAL_MS;
  advance(r, finishAt - 1);
  assert.deepEqual([r.status, r.round], ['playing', 3]);
  advance(r, finishAt);
  assert.equal(r.status, 'finished');
});

test('a round ends early once everyone has guessed, and late pins are refused', () => {
  const r = startedRoom();
  const t = T0 + READY_MS + 5_000;
  assert.ok(guess(r, 'h', { lat: 13, lng: 100 }, T0), 'no pins during the countdown');
  assert.equal(guess(r, 'h', { lat: 13, lng: 100 }, t), null);
  assert.equal(r.guesses[0].h.points, 5000);
  assert.equal(guess(r, 'h', { lat: 0, lng: 0 }, t + 1), null, 'a second pin is ignored');
  assert.equal(r.guesses[0].h.points, 5000);
  assert.equal(phase(r, t + 2), 'guess', 'Ann has not guessed yet');
  assert.equal(guess(r, 'a', { lat: 14, lng: 100 }, t + 3), null);
  assert.equal(r.roundEnd, t + 3);
  assert.equal(phase(r, t + 3), 'reveal');
  assert.ok(guess(r, 'x', { lat: 0, lng: 0 }, t + 3), 'strangers cannot guess');

  advance(r, t + 3 + REVEAL_MS);
  assert.equal(r.round, 1);
  const end = r.roundEnd;
  assert.equal(guess(r, 'h', { lat: 14, lng: 100 }, end + LATE_MS - 1), null, 'buzzer grace');
  assert.ok(guess(r, 'a', { lat: 14, lng: 100 }, end + LATE_MS));
});

test('a player who leaves mid-game no longer holds rounds open but keeps their points', () => {
  const r = startedRoom();
  const t = T0 + READY_MS + 1000;
  guess(r, 'a', { lat: 13, lng: 100 }, t);
  assert.equal(leave(r, 'a'), false);
  guess(r, 'h', { lat: 13, lng: 100 }, t + 1);
  assert.equal(r.roundEnd, t + 1, 'only the host was still playing');
  assert.equal(result(r, '2026-12-29').players.find((p) => p.user === 'a')?.points, 5000);
});

test('host leaving hands the room over; the last one out empties it', () => {
  const r = createRoom('r1', host, T0);
  join(r, ann);
  assert.equal(leave(r, 'h'), false);
  assert.equal(r.host, 'a');
  assert.equal(r.players.h, undefined);
  assert.equal(leave(r, 'a'), true);
});

test('views hide other pins until the round is over, then show standings', () => {
  const r = startedRoom(4, 30);
  const t = T0 + READY_MS + 1000;
  guess(r, 'h', { lat: 13.5, lng: 100 }, t);
  const mid = view(r, 'a', t + 1);
  assert.equal(mid.phase, 'guess');
  assert.equal(mid.reveal, undefined);
  assert.equal(mid.myGuess, null);
  assert.deepEqual(mid.players.map((p) => [p.id, p.guessed, p.total]), [['h', true, 0], ['a', false, 0]]);

  guess(r, 'a', { lat: 13, lng: 100 }, t + 2);
  const shown = view(r, 'a', t + 3);
  assert.equal(shown.phase, 'reveal');
  assert.equal(shown.reveal?.guesses.length, 2);
  assert.equal(shown.players.find((p) => p.id === 'a')?.total, 5000);
  assert.ok(shown.msLeft > 0 && shown.msLeft <= REVEAL_MS);

  advance(r, t + 3 + 10 * 60_000);
  const done = view(r, 'a', t + 3 + 10 * 60_000);
  assert.equal(done.phase, 'finished');
  assert.deepEqual(done.standings?.map((s) => [s.id, s.total, s.rounds.length]), [['a', 5000, 4], ['h', r.guesses[0].h.points, 4]]);
  assert.deepEqual(result(r, '2026-12-29'), {
    id: 'r1-1',
    map: 'thailand',
    date: '2026-12-29',
    rounds: 4,
    players: [
      { user: 'h', points: r.guesses[0].h.points },
      { user: 'a', points: 5000 },
    ],
  });
});

test('play again goes back to the waiting room for the host only', () => {
  const r = startedRoom(4, 30);
  advance(r, T0 + 60 * 60_000);
  assert.equal(r.status, 'finished');
  assert.ok(reset(r, 'a'));
  assert.equal(reset(r, 'h'), null);
  assert.deepEqual([r.status, r.guesses.length, r.locs.length], ['waiting', 0, 0]);
  assert.equal(start(r, 'h', locs(4), T0), null);
  assert.equal(r.game, 2);
});

test('prune drops idle and empty rooms but keeps unrecorded results', () => {
  const now = T0 + 3 * 3600_000;
  const idle = createRoom('idle', host, T0);
  const fresh = createRoom('fresh', host, now);
  const finished = startedRoom(4, 30);
  advance(finished, now);
  const rooms: Rooms = { idle, fresh, r1: finished };
  assert.equal(prune(rooms, now), true);
  assert.deepEqual(Object.keys(rooms).sort(), ['fresh', 'r1']);
  finished.recorded = true;
  prune(rooms, now);
  assert.deepEqual(Object.keys(rooms), ['fresh']);
});
