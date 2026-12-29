import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { sign, verify } from './secure.ts';

const COOKIE = 'bbgeo';

export type SessionUser = { id: string; name: string };

export async function currentUser(): Promise<SessionUser | null> {
  const v = verify((await cookies()).get(COOKIE)?.value) as { k?: string; id?: unknown; name?: unknown } | null;
  return v?.k === 's' && typeof v.id === 'string' && typeof v.name === 'string' ? { id: v.id, name: v.name } : null;
}

export async function setSession(user: SessionUser): Promise<void> {
  (await cookies()).set(COOKIE, sign({ k: 's', id: user.id, name: user.name }), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24 * 180,
  });
}

export async function clearSession(): Promise<void> {
  (await cookies()).delete(COOKIE);
}

export function fail(status: number, error: string) {
  return NextResponse.json({ error }, { status });
}

export const needLogin = () => fail(401, 'กรุณาเข้าสู่ระบบก่อน');
