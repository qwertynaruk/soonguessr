import { NextResponse } from "next/server";
import {
  ROUND_MS,
  isGameState,
  newGame,
  startRound,
  type GameState,
} from "@/lib/daily.ts";
import { isMapId } from "@/lib/geo.ts";
import { kvTx } from "@/lib/kv.ts";
import { dailyLocation } from "@/lib/locations.ts";
import {
  emptyWeek,
  playKey,
  weekKey,
  type Play,
  type WeekDoc,
} from "@/lib/model.ts";
import { sign, verify } from "@/lib/secure.ts";
import { currentUser, fail, needLogin } from "@/lib/session.ts";
import { bangkokDate, weekStart } from "@/lib/time.ts";

function playing(st: GameState & { t: number }, now: number) {
  return NextResponse.json({
    status: "play",
    token: sign(st),
    date: st.d,
    round: st.r,
    scores: st.s,
    msLeft: Math.max(0, st.t + ROUND_MS - now),
    loc: dailyLocation(st.m, st.d, st.r),
  });
}

/**
 * With a token: (re)open that round, no database access.
 * With a map: start today's attempt. A second start without the token
 * (other device, cleared storage) replays from round 1 and is recorded as a restart.
 */
export async function POST(req: Request) {
  const me = await currentUser();
  if (!me) return needLogin();
  const body = await req.json().catch(() => null);
  const now = Date.now();

  if (body?.token !== undefined) {
    const st = verify(body.token);
    if (!isGameState(st) || st.u !== me.id)
      return fail(400, "ข้อมูลเกมไม่ถูกต้อง เริ่มจากหน้าหลักอีกครั้ง");
    return playing(startRound(st, now) as GameState & { t: number }, now);
  }

  const map = body?.map;
  if (!isMapId(map)) return fail(400, "แผนที่ไม่ถูกต้อง");
  const date = bangkokDate(now);
  const finished = await kvTx<Play | null>(
    [weekKey(weekStart(date))],
    (docs) => {
      const week = (docs[0] ??= emptyWeek()) as WeekDoc;
      const key = playKey(date, map, me.id);
      const p = week.plays[key];
      if (p?.finishedAt) return { save: false, value: p };
      if (p) p.restarts = (p.restarts ?? 0) + 1;
      else
        week.plays[key] = {
          user: me.id,
          date,
          map,
          startedAt: new Date(now).toISOString(),
        };
      return { save: true, value: null };
    },
  );
  if (finished)
    return NextResponse.json({ status: "done", score: finished.score });
  return playing(
    newGame(me.id, date, map, now) as GameState & { t: number },
    now,
  );
}
