import { NextResponse } from 'next/server';
import { buildBoard } from '@/lib/board.ts';
import { readDb } from '@/lib/db.ts';
import { MAP_IDS } from '@/lib/geo.ts';
import { currentUser, needLogin } from '@/lib/session.ts';
import { bangkokDate, weekDates, weekStart } from '@/lib/time.ts';

export async function GET() {
  const me = await currentUser();
  if (!me) return needLogin();
  const db = await readDb();
  const today = bangkokDate();
  const start = weekStart(today);
  const maps = Object.fromEntries(MAP_IDS.map((m) => [m, buildBoard(db, m, today, start, me.id)]));
  return NextResponse.json({ me, today, weekDates: weekDates(start), maps });
}
