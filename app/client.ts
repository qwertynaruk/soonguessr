import type { MapBoard } from "@/lib/board.ts";
import type { MapId } from "@/lib/geo.ts";

export type { Loc } from "@/lib/geo.ts";
export type { RoomSummary, RoomView } from "@/lib/rooms.ts";

export type Board = {
  me: { id: string; name: string };
  today: string;
  weekStart: string;
  minRounds: number;
  maps: Record<MapId, MapBoard>;
};

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(
  url: string,
  body?: unknown,
  method?: string,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers:
        body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    throw new ApiError(
      0,
      "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่",
    );
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new ApiError(
      res.status,
      data.error ?? `เกิดข้อผิดพลาด (${res.status})`,
    );
  return data as T;
}

export const fmt = (n: number) => n.toLocaleString("th-TH");

export const km = (n: number) =>
  n < 1 ? `${Math.round(n * 1000)} ม.` : `${fmt(Math.round(n * 10) / 10)} กม.`;

export const message = (e: unknown) =>
  e instanceof Error ? e.message : "เกิดข้อผิดพลาด";

// Unfinished daily games are resumed from this token after a reload.
const tokenKey = (map: MapId) => `bbgeo:daily:${map}`;

export function savedToken(map: MapId, date: string): string | null {
  try {
    const v = JSON.parse(localStorage.getItem(tokenKey(map)) ?? "null");
    return v?.date === date && typeof v.token === "string" ? v.token : null;
  } catch {
    return null;
  }
}

export function saveToken(map: MapId, date: string, token: string | null) {
  if (token)
    localStorage.setItem(tokenKey(map), JSON.stringify({ date, token }));
  else localStorage.removeItem(tokenKey(map));
}
