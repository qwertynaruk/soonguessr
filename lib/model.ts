import type { MapId } from './geo.ts';

export type User = { id: string; name: string; pin: string; createdAt: string };

/** One daily-challenge attempt. Created at start so a restart is visible. */
export type Play = {
  user: string;
  date: string;
  map: MapId;
  startedAt: string;
  restarts?: number;
  finishedAt?: string;
  score?: number;
  rounds?: { points: number; guess: [number, number] | null }[];
};

export type Db = { users: User[]; plays: Record<string, Play> };

export const emptyDb = (): Db => ({ users: [], plays: {} });

export const playKey = (date: string, map: MapId, user: string) => `${date}|${map}|${user}`;
