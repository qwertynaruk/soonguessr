import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { updateDb } from "@/lib/db.ts";
import type { User } from "@/lib/model.ts";
import { checkPin, hashPin, safeEqual } from "@/lib/secure.ts";
import { clearSession, fail, setSession } from "@/lib/session.ts";

// Caps junk sign-ups (and Blob writes) if the group code leaks.
const MAX_USERS = 30;
const MAX_FAILS = 5;
const LOCK_MS = 10 * 60_000;
// Best effort: per server instance, which is enough to slow down PIN guessing among friends.
const fails = new Map<string, { n: number; until: number }>();

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const code = String(body?.code ?? "");
  const name = String(body?.name ?? "")
    .trim()
    .replace(/\s+/g, " ");
  const pin = String(body?.pin ?? "");

  const group = process.env.GROUP_CODE;
  if (!group)
    return fail(
      500,
      "ยังไม่ได้ตั้งค่า GROUP_CODE (ในเครื่องใส่ใน .env.local, บน Vercel ใส่ใน Environment Variables)",
    );
  if (!safeEqual(code, group)) return fail(401, "รหัสกลุ่มไม่ถูกต้อง");
  if (!/^[^\p{C}]{1,20}$/u.test(name))
    return fail(400, "ชื่อต้องยาว 1–20 ตัวอักษร");
  if (!/^\d{4,8}$/.test(pin)) return fail(400, "PIN ต้องเป็นตัวเลข 4–8 หลัก");

  const key = name.toLowerCase();
  const lock = fails.get(key);
  if (lock && lock.n >= MAX_FAILS && lock.until > Date.now()) {
    return fail(429, "ใส่ PIN ผิดหลายครั้ง ลองใหม่อีกครั้งใน 10 นาที");
  }

  const user = await updateDb<User | "wrong-pin" | "full">((db) => {
    const found = db.users.find((u) => u.name.toLowerCase() === key);
    if (found)
      return {
        save: false,
        value: checkPin(pin, found.pin) ? found : "wrong-pin",
      };
    if (db.users.length >= MAX_USERS) return { save: false, value: "full" };
    const created: User = {
      id: randomUUID(),
      name,
      pin: hashPin(pin),
      createdAt: new Date().toISOString(),
    };
    db.users.push(created);
    return { save: true, value: created };
  });

  if (user === "full") return fail(403, `สมาชิกครบ ${MAX_USERS} คนแล้ว`);
  if (user === "wrong-pin") {
    const n = (lock && lock.until > Date.now() ? lock.n : 0) + 1;
    fails.set(key, { n, until: Date.now() + LOCK_MS });
    return fail(401, "PIN ไม่ถูกต้อง");
  }
  fails.delete(key);
  await setSession(user);
  return NextResponse.json({ user: { id: user.id, name: user.name } });
}

export async function DELETE() {
  await clearSession();
  return NextResponse.json({ ok: true });
}
