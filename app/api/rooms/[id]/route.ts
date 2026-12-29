import { NextResponse } from 'next/server';
import { isLatLng } from '@/lib/geo.ts';
import { randomLocations } from '@/lib/locations.ts';
import { leaveOthers, readRooms, roomsTx } from '@/lib/roomStore.ts';
import { configure, guess, join, leave, reset, start, view, type Room, type RoomView } from '@/lib/rooms.ts';
import { currentUser, fail, needLogin } from '@/lib/session.ts';

const GONE = 'ไม่พบห้องนี้ (อาจปิดไปแล้ว)';

/** Polled every ~1.5 s by everyone in the room: a single read unless a game just ended. */
export async function GET(_req: Request, ctx: RouteContext<'/api/rooms/[id]'>) {
  const me = await currentUser();
  if (!me) return needLogin();
  const { id } = await ctx.params;
  const now = Date.now();
  let room: Room | undefined = (await readRooms(now))[id];
  if (room?.status === 'finished' && !room.recorded) {
    room = await roomsTx(now, (rooms) => ({ value: rooms[id] && (structuredClone(rooms[id]) as Room), save: false }));
  }
  if (!room) return fail(404, GONE);
  return NextResponse.json(view(room, me.id, now));
}

type Outcome = { view: RoomView | null } | { error: string; status: number };

export async function POST(req: Request, ctx: RouteContext<'/api/rooms/[id]'>) {
  const me = await currentUser();
  if (!me) return needLogin();
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  const now = Date.now();

  const out = await roomsTx<Outcome>(now, (rooms) => {
    const r = rooms[id];
    if (!r) return { value: { error: GONE, status: 404 }, save: false };
    let err: string | null = null;
    switch (body?.action) {
      case 'join':
        leaveOthers(rooms, me.id, id);
        err = join(r, me);
        break;
      case 'leave':
        if (leave(r, me.id)) delete rooms[id];
        break;
      case 'settings':
        err = configure(r, me.id, { map: body.map, rounds: body.rounds, seconds: body.seconds });
        break;
      case 'start':
        err = start(r, me.id, randomLocations(r.map, r.rounds), now);
        break;
      case 'guess':
        err = isLatLng(body.guess) ? guess(r, me.id, { lat: body.guess.lat, lng: body.guess.lng }, now) : 'ตำแหน่งที่ทายไม่ถูกต้อง';
        break;
      case 'reset':
        err = reset(r, me.id);
        break;
      default:
        err = 'คำสั่งไม่ถูกต้อง';
    }
    if (err) return { value: { error: err, status: 400 }, save: false };
    const room = rooms[id];
    if (room) room.updatedAt = now;
    return { value: { view: room ? view(room, me.id, now) : null }, save: true };
  });
  if ('error' in out) return fail(out.status, out.error);
  return NextResponse.json(out.view ?? { gone: true });
}
