export type LatLng = { lat: number; lng: number };
/** A Street View spot: where it is, which way the camera starts and the panorama id. */
export type Loc = LatLng & { heading: number; pano: string };

export const ROUNDS = 5;

// maxKm sets how fast points drop: world uses GeoGuessr's world scale,
// Thailand its longest north-south span.
export const MAPS = {
  world: { label: 'ทั่วโลก', maxKm: 14916.862, center: { lat: 20, lng: 10 }, zoom: 1 },
  thailand: { label: 'ประเทศไทย', maxKm: 1657.708, center: { lat: 13.2, lng: 101 }, zoom: 5 },
} as const;

export type MapId = keyof typeof MAPS;
export const MAP_IDS = Object.keys(MAPS) as MapId[];

export function isMapId(v: unknown): v is MapId {
  return typeof v === 'string' && Object.hasOwn(MAPS, v);
}

export function isLatLng(v: unknown): v is LatLng {
  const p = v as LatLng | null;
  return (
    typeof p?.lat === 'number' && typeof p.lng === 'number' &&
    Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180
  );
}

export function distanceKm(a: LatLng, b: LatLng): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function points(km: number, maxKm: number): number {
  if (km < 0.025) return 5000;
  return Math.round(5000 * Math.exp((-10 * km) / maxKm));
}
