import { promises as fs } from 'node:fs';
import path from 'node:path';

// Game data is a handful of JSON documents. Production keeps them in Upstash Redis
// (the Vercel Marketplace integration sets KV_REST_API_URL/TOKEN); `npm run dev`
// falls back to .data/kv.json. Set DB=redis|file to override.
const URL_ = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
const MODE = process.env.DB ?? (URL_ && TOKEN ? 'redis' : process.env.NODE_ENV === 'development' ? 'file' : 'none');
const FILE = path.join(process.cwd(), '.data', 'kv.json');

// Optimistic transaction: every key has a version key; write only if none moved.
// '' in place of a value means "unchanged".
const CAS = `
local n = #KEYS / 2
for i = 1, n do
  if (redis.call('GET', KEYS[n + i]) or '0') ~= ARGV[i] then return 0 end
end
for i = 1, n do
  if ARGV[n + i] ~= '' then
    redis.call('SET', KEYS[i], ARGV[n + i])
    redis.call('INCR', KEYS[n + i])
  end
end
return 1`;

async function redis(cmd: (string | number)[]): Promise<unknown> {
  const res = await fetch(URL_!, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(cmd),
    cache: 'no-store',
  });
  const body = (await res.json().catch(() => ({}))) as { result?: unknown; error?: string };
  if (!res.ok || body.error) throw new Error(`Redis: ${body.error ?? res.status}`);
  return body.result;
}

function ensureConfigured() {
  if (MODE === 'none') throw new Error('ยังไม่ได้เชื่อม Upstash Redis (ต้องมี KV_REST_API_URL และ KV_REST_API_TOKEN)');
}

type FileDb = Record<string, { v: number; json: string }>;
let fileQueue: Promise<unknown> = Promise.resolve();

async function readFileDb(): Promise<FileDb> {
  try {
    return JSON.parse(await fs.readFile(FILE, 'utf8'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw e;
  }
}

/** Raw JSON strings and versions for keys, in one round trip. */
async function load(keys: string[]): Promise<{ raw: (string | null)[]; versions: string[] }> {
  ensureConfigured();
  if (MODE === 'file') {
    const db = await readFileDb();
    return { raw: keys.map((k) => db[k]?.json ?? null), versions: keys.map((k) => String(db[k]?.v ?? 0)) };
  }
  const res = (await redis(['MGET', ...keys, ...keys.map((k) => `${k}:v`)])) as (string | null)[];
  return { raw: res.slice(0, keys.length), versions: res.slice(keys.length).map((v) => v ?? '0') };
}

const parse = (s: string | null): unknown => (s === null ? null : JSON.parse(s));

export async function kvGet(keys: string[]): Promise<unknown[]> {
  return (await load(keys)).raw.map(parse);
}

/**
 * Read-modify-write across keys. `fn` gets fresh copies (null for missing keys),
 * may mutate or replace entries, and may run again if another request wrote first,
 * so it must depend only on the docs it receives.
 */
export async function kvTx<R>(keys: string[], fn: (docs: unknown[]) => { value: R; save: boolean }): Promise<R> {
  if (MODE === 'file') {
    const run = fileQueue.then(async () => {
      const db = await readFileDb();
      const docs = keys.map((k) => parse(db[k]?.json ?? null));
      const r = fn(docs);
      if (r.save) {
        keys.forEach((k, i) => {
          const json = JSON.stringify(docs[i] ?? null);
          if (json !== db[k]?.json) db[k] = { v: (db[k]?.v ?? 0) + 1, json };
        });
        await fs.mkdir(path.dirname(FILE), { recursive: true });
        await fs.writeFile(FILE, JSON.stringify(db));
      }
      return r.value;
    });
    fileQueue = run.catch(() => undefined);
    return run;
  }
  for (let attempt = 0; ; attempt++) {
    const { raw, versions } = await load(keys);
    const docs = raw.map(parse);
    const r = fn(docs);
    if (!r.save) return r.value;
    const out = docs.map((d, i) => {
      const json = JSON.stringify(d ?? null);
      return json === raw[i] ? '' : json;
    });
    if (out.every((s) => s === '')) return r.value;
    const ok = await redis(['EVAL', CAS, keys.length * 2, ...keys, ...keys.map((k) => `${k}:v`), ...versions, ...out]);
    if (ok === 1) return r.value;
    if (attempt >= 7) throw new Error('มีคนแก้ข้อมูลพร้อมกันหลายครั้ง ลองใหม่อีกที');
    await new Promise((res) => setTimeout(res, 20 + Math.random() * 60 * (attempt + 1)));
  }
}
