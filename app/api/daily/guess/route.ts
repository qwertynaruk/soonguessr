import { NextResponse } from 'next/server';
import { applyGuess, isGameState, type GameState } from '@/lib/daily.ts';
import { updateDb } from '@/lib/db.ts';
import { ROUNDS, isLatLng } from '@/lib/geo.ts';
import { dailyLocation } from '@/lib/locations.ts';
import { playKey, type Play } from '@/lib/model.ts';
import { sign, verify } from '@/lib/secure.ts';
import { currentUser, fail, needLogin } from '@/lib/session.ts';

export async function POST(req: Request) {
  const me = await currentUser();
  if (!me) return needLogin();
  const body = await req.json().catch(() => null);
  const st = verify(body?.token);
  if (!isGameState(st) || st.u !== me.id || st.t === null) return fail(400, 'ข้อมูลเกมไม่ถูกต้อง เริ่มจากหน้าหลักอีกครั้ง');
  const guess = body?.guess === null ? null : isLatLng(body?.guess) ? { lat: body.guess.lat, lng: body.guess.lng } : undefined;
  if (guess === undefined) return fail(400, 'ตำแหน่งที่ทายไม่ถูกต้อง');

  const answer = dailyLocation(st.m, st.d, st.r);
  const { next, points, km, late } = applyGuess(st as GameState & { t: number }, answer, guess, Date.now());
  const result = { points, km, late, answer: { lat: answer.lat, lng: answer.lng } };
  if (next.r < ROUNDS) return NextResponse.json({ result, token: sign(next) });

  // Last round: the only write of the game. A replayed final token returns the stored result.
  const play = await updateDb<Play>((db) => {
    const key = playKey(next.d, next.m, me.id);
    const p = (db.plays[key] ??= { user: me.id, date: next.d, map: next.m, startedAt: new Date().toISOString() });
    if (p.finishedAt) return { save: false, value: p };
    p.finishedAt = new Date().toISOString();
    p.score = next.s.reduce((a, b) => a + b, 0);
    p.rounds = next.s.map((pts, i) => ({ points: pts, guess: next.g[i] }));
    return { save: true, value: p };
  });
  return NextResponse.json({ result, final: { score: play.score, rounds: play.rounds?.map((r) => r.points) ?? [] } });
}
