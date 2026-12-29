import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { kvGet, kvTx } from "@/lib/kv.ts";
import type { User, Users } from "@/lib/model.ts";
import { checkPassword, hashPassword } from "@/lib/secure.ts";
import { clearSession, fail, setSession } from "@/lib/session.ts";

// Anyone with the link can sign up, so cap the accounts (and the writes they cost).
const MAX_USERS = 30;
const MAX_FAILS = 5;
const LOCK_MS = 10 * 60_000;
// Best effort: per server instance, which is enough to slow down password guessing.
const fails = new Map<string, { n: number; until: number }>();

const USERNAME = /^[a-z0-9_]{3,20}$/;

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const mode = body?.mode === "register" ? "register" : "login";
  const username = String(body?.username ?? "")
    .trim()
    .toLowerCase();
  const password = String(body?.password ?? "");
  if (!USERNAME.test(username))
    return fail(400, "username ใช้ a-z, 0-9 หรือ _ ยาว 3–20 ตัว");
  if (password.length < 8 || password.length > 128)
    return fail(400, "password ต้องยาว 8 ตัวขึ้นไป");

  if (mode === "register") {
    const name = String(body?.name ?? "")
      .trim()
      .replace(/\s+/g, " ");
    if (!/^[^\p{C}]{1,20}$/u.test(name))
      return fail(400, "ชื่อที่แสดงต้องยาว 1–20 ตัวอักษร");
    const out = await kvTx<User | string>(["users"], (docs) => {
      const users = (docs[0] ?? {}) as Users;
      const list = Object.values(users);
      if (list.some((u) => u.username === username))
        return { save: false, value: "username นี้มีคนใช้แล้ว" };
      if (list.some((u) => u.name.toLowerCase() === name.toLowerCase()))
        return { save: false, value: "ชื่อที่แสดงนี้มีคนใช้แล้ว" };
      if (list.length >= MAX_USERS)
        return { save: false, value: `สมาชิกครบ ${MAX_USERS} คนแล้ว` };
      const user: User = {
        id: randomUUID(),
        username,
        name,
        pass: hashPassword(password),
        createdAt: new Date().toISOString(),
      };
      users[user.id] = user;
      docs[0] = users;
      return { save: true, value: user };
    });
    if (typeof out === "string") return fail(409, out);
    await setSession(out);
    return NextResponse.json({ user: { id: out.id, name: out.name } });
  }

  const lock = fails.get(username);
  if (lock && lock.n >= MAX_FAILS && lock.until > Date.now())
    return fail(429, "ใส่รหัสผิดหลายครั้ง ลองใหม่อีกครั้งใน 10 นาที");
  const [doc] = await kvGet(["users"]);
  const user = Object.values((doc ?? {}) as Users).find(
    (u) => u.username === username,
  );
  if (!user || !checkPassword(password, user.pass)) {
    const n = (lock && lock.until > Date.now() ? lock.n : 0) + 1;
    fails.set(username, { n, until: Date.now() + LOCK_MS });
    return fail(401, "username หรือ password ไม่ถูกต้อง");
  }
  fails.delete(username);
  await setSession(user);
  return NextResponse.json({ user: { id: user.id, name: user.name } });
}

export async function DELETE() {
  await clearSession();
  return NextResponse.json({ ok: true });
}
