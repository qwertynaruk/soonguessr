import { NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import { needsRecording, leaveOthers, readRooms, roomsTx } from '@/lib/roomStore.ts';
import { createRoom, summary, type Rooms } from '@/lib/rooms.ts';
import { currentUser, needLogin } from '@/lib/session.ts';

/** Lobby list: open and running rooms, plus any room I'm in. */
export async function GET() {
  const me = await currentUser();
  if (!me) return needLogin();
  const now = Date.now();
  let rooms = await readRooms(now);
  if (needsRecording(rooms)) rooms = await roomsTx(now, (rs) => ({ value: structuredClone(rs) as Rooms, save: false }));
  const list = Object.values(rooms)
    .map((r) => ({ s: summary(r, me.id), at: r.updatedAt }))
    .filter(({ s }) => s.mine || s.status !== 'finished')
    .sort((a, b) => Number(b.s.mine) - Number(a.s.mine) || Number(a.s.status !== 'waiting') - Number(b.s.status !== 'waiting') || b.at - a.at)
    .map(({ s }) => s);
  return NextResponse.json({ rooms: list });
}

/** Create a room (leaving any other room first) with default settings the host can change. */
export async function POST() {
  const me = await currentUser();
  if (!me) return needLogin();
  const now = Date.now();
  const id = randomBytes(4).toString('hex');
  await roomsTx(now, (rooms) => {
    leaveOthers(rooms, me.id);
    rooms[id] = createRoom(id, me, now);
    return { value: null, save: true };
  });
  return NextResponse.json({ id });
}
