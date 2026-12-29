import { BlobPreconditionFailedError, get, put } from '@vercel/blob';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { emptyDb, type Db } from './model.ts';

// The whole game state is one JSON document: a private Vercel Blob in
// production, a local file under `next dev` (set DB=blob|file to override).
const BLOB_PATH = 'bb-geo/db.json';
const FILE_PATH = path.join(process.cwd(), '.data', 'db.json');
const useFile = (process.env.DB ?? (process.env.NODE_ENV === 'development' ? 'file' : 'blob')) === 'file';

type Loaded = { db: Db; etag: string | null };

async function load(): Promise<Loaded> {
  if (useFile) {
    try {
      return { db: JSON.parse(await fs.readFile(FILE_PATH, 'utf8')), etag: null };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { db: emptyDb(), etag: null };
      throw e;
    }
  }
  // useCache: false — an overwrite takes up to 60 s to reach the CDN cache.
  const res = await get(BLOB_PATH, { access: 'private', useCache: false });
  if (!res || res.statusCode !== 200 || !res.stream) return { db: emptyDb(), etag: null };
  return { db: JSON.parse(await new Response(res.stream).text()), etag: res.blob.etag };
}

async function save(db: Db, etag: string | null): Promise<void> {
  const body = JSON.stringify(db);
  if (useFile) {
    await fs.mkdir(path.dirname(FILE_PATH), { recursive: true });
    await fs.writeFile(FILE_PATH, body);
    return;
  }
  await put(BLOB_PATH, body, {
    access: 'private',
    contentType: 'application/json',
    allowOverwrite: etag !== null,
    ...(etag ? { ifMatch: etag } : {}),
  });
}

export async function readDb(): Promise<Db> {
  return (await load()).db;
}

let fileQueue: Promise<unknown> = Promise.resolve();

/**
 * Read-modify-write. `fn` may run more than once (on a concurrent write), so it
 * must derive everything from the db it receives. Return save: false to skip
 * the write (writes are the scarce Blob resource on the Hobby plan).
 */
export async function updateDb<T>(fn: (db: Db) => { save: boolean; value: T }): Promise<T> {
  if (useFile) {
    const run = fileQueue.then(async () => {
      const { db } = await load();
      const r = fn(db);
      if (r.save) await save(db, null);
      return r.value;
    });
    fileQueue = run.catch(() => undefined);
    return run;
  }
  for (let attempt = 0; ; attempt++) {
    const { db, etag } = await load();
    const r = fn(db);
    if (!r.save) return r.value;
    try {
      await save(db, etag);
      return r.value;
    } catch (e) {
      // Another request wrote first (ETag moved, or it created the file first): re-read and re-apply.
      const conflict = e instanceof BlobPreconditionFailedError || etag === null;
      if (!conflict || attempt >= 4) throw e;
    }
  }
}
