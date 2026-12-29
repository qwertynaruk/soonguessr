import {
  createHash,
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (s && s.length >= 16) return s;
  if (process.env.NODE_ENV === "production")
    throw new Error("SESSION_SECRET (16+ characters) is not set");
  return "dev-only-secret-not-for-production";
}

export function hmac(data: string): Buffer {
  return createHmac("sha256", secret()).update(data).digest();
}

/** Tamper-proof (not secret) token: base64url(JSON).base64url(HMAC). */
export function sign(payload: unknown): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${hmac(body).toString("base64url")}`;
}

export function verify(token: unknown): unknown {
  if (typeof token !== "string") return null;
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  const want = hmac(body);
  const got = Buffer.from(mac, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

/** Constant-time string comparison that does not leak the length. */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${scryptSync(password, salt, 32).toString("hex")}`;
}

export function checkPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  const want = Buffer.from(hash ?? "", "hex");
  if (!salt || want.length !== 32) return false;
  return timingSafeEqual(scryptSync(password, Buffer.from(salt, "hex"), 32), want);
}
