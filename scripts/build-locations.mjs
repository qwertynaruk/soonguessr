// Builds data/world.json and data/thailand.json from a local clone of
// https://github.com/codergautam/worldguessr (PolyForm Noncommercial 1.0.0,
// see data/NOTICE.md). Run once: node scripts/build-locations.mjs /path/to/worldguessr
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const src = process.argv[2];
if (!src) {
  console.error('usage: node scripts/build-locations.mjs <path-to-worldguessr-repo>');
  process.exit(1);
}
const read = (f) => JSON.parse(fs.readFileSync(path.join(src, 'data', f), 'utf8'));
// [lat, lng, heading, panoId]: compact rows, ~1 m precision is plenty.
const row = (l) => [+l.lat.toFixed(6), +l.lng.toFixed(6), Math.round(l.heading ?? 0), l.panoId];

// Seeded shuffle so re-running produces the same world sample.
let seed = 20261229;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const main = read('world-main.json').filter((l) => l.panoId);
for (let i = main.length - 1; i > 0; i--) {
  const j = Math.floor(rand() * (i + 1));
  [main[i], main[j]] = [main[j], main[i]];
}
const world = main.slice(0, 10000).map(row);

const seen = new Set();
const thailand = [];
for (const f of ['world-main.json', 'world-arbitrary.json', 'world-pinpointable.json']) {
  for (const l of read(f)) {
    if (l.country !== 'TH' || !l.panoId || seen.has(l.panoId)) continue;
    seen.add(l.panoId);
    thailand.push(row(l));
  }
}

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'world.json'), JSON.stringify(world));
fs.writeFileSync(path.join(out, 'thailand.json'), JSON.stringify(thailand));
console.log(`world: ${world.length}, thailand: ${thailand.length}`);
