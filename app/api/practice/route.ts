import { NextResponse } from 'next/server';
import { isMapId } from '@/lib/geo.ts';
import { randomLocation } from '@/lib/locations.ts';
import { currentUser, fail, needLogin } from '@/lib/session.ts';

// Practice rounds are scored in the browser and never stored.
export async function GET(req: Request) {
  if (!(await currentUser())) return needLogin();
  const map = new URL(req.url).searchParams.get('map');
  if (!isMapId(map)) return fail(400, 'แผนที่ไม่ถูกต้อง');
  return NextResponse.json({ loc: randomLocation(map) });
}
