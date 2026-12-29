import { NextResponse } from "next/server";
import { buildBoard, MIN_ROUNDS } from "@/lib/board.ts";
import { MAP_IDS } from "@/lib/geo.ts";
import { kvGet } from "@/lib/kv.ts";
import {
  emptyWeek,
  weekKey,
  type AllTime,
  type Users,
  type WeekDoc,
} from "@/lib/model.ts";
import { currentUser, needLogin } from "@/lib/session.ts";
import { bangkokDate, weekStart } from "@/lib/time.ts";

export async function GET() {
  const me = await currentUser();
  if (!me) return needLogin();
  const today = bangkokDate();
  const monday = weekStart(today);
  const [users, week, all] = await kvGet(["users", weekKey(monday), "alltime"]);
  const maps = Object.fromEntries(
    MAP_IDS.map((m) => [
      m,
      buildBoard(
        (users ?? {}) as Users,
        (week ?? emptyWeek()) as WeekDoc,
        (all ?? {}) as AllTime,
        m,
        today,
        me.id,
      ),
    ]),
  );
  return NextResponse.json({
    me,
    today,
    weekStart: monday,
    minRounds: MIN_ROUNDS,
    maps,
  });
}
