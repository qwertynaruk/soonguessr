import { randomInt } from "node:crypto";
import thailand from "../data/thailand.json";
import world from "../data/world.json";
import { pickDistinct } from "./daily.ts";
import { ROUNDS, type Loc, type MapId } from "./geo.ts";
import { hmac } from "./secure.ts";

type Row = [lat: number, lng: number, heading: number, pano: string];

const POOLS: Record<MapId, Row[]> = {
  world: world as unknown as Row[],
  thailand: thailand as unknown as Row[],
};

const toLoc = ([lat, lng, heading, pano]: Row): Loc => ({
  lat,
  lng,
  heading,
  pano,
});

/** Same 5 spots for everyone on a given day; keyed with the secret so they can't be predicted. */
export function dailyLocation(map: MapId, date: string, round: number): Loc {
  const pool = POOLS[map];
  const picks = pickDistinct(ROUNDS, pool.length, (i) =>
    hmac(`daily|${map}|${date}|${i}`).readUInt32BE(0),
  );
  return toLoc(pool[picks[round]]);
}

export function randomLocation(map: MapId): Loc {
  const pool = POOLS[map];
  return toLoc(pool[randomInt(pool.length)]);
}

/** n different spots for one room game. */
export function randomLocations(map: MapId, n: number): Loc[] {
  const pool = POOLS[map];
  return pickDistinct(n, pool.length, () => randomInt(pool.length)).map((i) =>
    toLoc(pool[i]),
  );
}
