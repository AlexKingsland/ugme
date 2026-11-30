// Layout + math helpers adapted from edoardolunardi/infinite-canvas (MIT).
import * as THREE from "three";
import type { PlaneData } from "./types";

export const CHUNK_SIZE = 110;
export const RENDER_DISTANCE = 2;
export const CHUNK_FADE_MARGIN = 1;
export const MAX_VELOCITY = 3.2;
export const DEPTH_FADE_START = 140;
export const DEPTH_FADE_END = 260;
export const INVIS_THRESHOLD = 0.01;
export const KEYBOARD_SPEED = 0.18;
export const VELOCITY_LERP = 0.16;
export const VELOCITY_DECAY = 0.9;
export const INITIAL_CAMERA_Z = 50;
export const ITEMS_PER_CHUNK = 5;
/**
 * The largest a tile may look before it fades out, as a share of the wall's height
 * (or width, whichever it fills more). Tiles drifting right up to the camera used to
 * cover the whole wall; 0.44 is about the biggest tile in the default view.
 */
export const NEAR_FADE_START = 0.44;
export const NEAR_FADE_END = 0.56;
/**
 * Posts per chunk the "Density" block setting can choose (default ITEMS_PER_CHUNK).
 * Caps come from the density benchmark (Nov 2026) on a 1,000-post wall (the wall's max),
 * with a software-rendered GPU as the worst case:
 *  - desktop 7: ~149 textures in use (budget 160), no frames over 50 ms while flying;
 *    8 went to 173 textures and dropped frames.
 *  - phones 5 (4x CPU throttle): with posts spread out (pickMediaIndex) a 1,000-post wall
 *    holds well under the 90-texture budget; kept at the default so phones never go denser.
 */
export const DENSITY_MIN = 2;
export const DENSITY_MAX = 7;
export const DENSITY_MAX_TOUCH = 5;
export const clampDensity = (v: unknown, touch = false) => {
  const max = touch ? DENSITY_MAX_TOUCH : DENSITY_MAX;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.max(DENSITY_MIN, Math.min(max, n)) : Math.min(ITEMS_PER_CHUNK, max);
};

/**
 * Is a tile at (x, y, z) in front of the camera and close enough to be seen soon?
 * Tiles only load their texture once this is true, so big walls (thousands of
 * posts) never download or decode more than what's around the viewer.
 * Generous margins: the camera looks down -z with a 60° vertical field of view.
 */
export const isNearView = (x: number, y: number, z: number, camX: number, camY: number, camZ: number) => {
  const ahead = camZ - z;
  if (ahead < -20 || ahead > DEPTH_FADE_START + 60) return false;
  const d = Math.max(ahead, 0);
  return Math.abs(x - camX) < d * 1.6 + 60 && Math.abs(y - camY) < d * 0.8 + 60;
};

export const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

const seededRandom = (seed: number) => {
  const x = Math.sin(seed * 9999) * 10000;
  return x - Math.floor(x);
};

const hashString = (str: string) => {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = ((h << 5) - h + str.charCodeAt(i)) | 0;
  return Math.abs(h);
};

export type ChunkOffset = { dx: number; dy: number; dz: number; dist: number };

export const CHUNK_OFFSETS: ChunkOffset[] = (() => {
  const maxDist = RENDER_DISTANCE + CHUNK_FADE_MARGIN;
  const offsets: ChunkOffset[] = [];
  for (let dx = -maxDist; dx <= maxDist; dx++)
    for (let dy = -maxDist; dy <= maxDist; dy++)
      for (let dz = -maxDist; dz <= maxDist; dz++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz));
        if (dist <= maxDist) offsets.push({ dx, dy, dz, dist });
      }
  return offsets;
})();

const MAX_PLANE_CACHE = 256;
const planeCache = new Map<string, PlaneData[]>();

const generateChunkPlanes = (cx: number, cy: number, cz: number, perChunk: number): PlaneData[] => {
  const planes: PlaneData[] = [];
  const seed = hashString(`${cx},${cy},${cz}`);
  for (let i = 0; i < perChunk; i++) {
    const s = seed + i * 1000;
    const r = (n: number) => seededRandom(s + n);
    const size = 12 + r(4) * 8;
    planes.push({
      id: `${cx}-${cy}-${cz}-${i}`,
      position: new THREE.Vector3(
        cx * CHUNK_SIZE + r(0) * CHUNK_SIZE,
        cy * CHUNK_SIZE + r(1) * CHUNK_SIZE,
        cz * CHUNK_SIZE + r(2) * CHUNK_SIZE,
      ),
      scale: new THREE.Vector3(size, size, 1),
      cx,
      cy,
      cz,
      slot: i,
    });
  }
  return planes;
};

export const generateChunkPlanesCached = (cx: number, cy: number, cz: number, perChunk: number = ITEMS_PER_CHUNK) => {
  const key = `${cx},${cy},${cz},${perChunk}`;
  const cached = planeCache.get(key);
  if (cached) {
    planeCache.delete(key);
    planeCache.set(key, cached);
    return cached;
  }
  const planes = generateChunkPlanes(cx, cy, cz, perChunk);
  planeCache.set(key, planes);
  while (planeCache.size > MAX_PLANE_CACHE) {
    const first = planeCache.keys().next().value as string | undefined;
    if (!first) break;
    planeCache.delete(first);
  }
  return planes;
};

// ── which post goes on which tile ────────────────────────────────────────────
// Tiles used to pick a random post each, so the same post often sat right next to
// itself. Now each chunk shows a block of different posts, and neighbouring chunks
// (sides, edges and corners) get different blocks whenever the wall has enough posts.
// The post list is shuffled first, so posts uploaded together (several photos of
// the same thing) don't end up side by side.

const permCache = new Map<number, number[]>();
function shuffled(len: number): number[] {
  let p = permCache.get(len);
  if (p) return p;
  p = Array.from({ length: len }, (_, i) => i);
  for (let i = len - 1; i > 0; i--) {
    const j = Math.floor(seededRandom(i * 7919 + len) * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  if (permCache.size > 8) permCache.clear();
  permCache.set(len, p);
  return p;
}

const NEIGHBOURS: Array<[number, number, number]> = [];
for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) NEIGHBOURS.push([dx, dy, dz]);
const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Multipliers so a chunk's block number differs from as many of its 26 neighbours as possible. */
const coeffCache = new Map<number, [number, number, number]>();
function blockCoeffs(blocks: number): [number, number, number] {
  let c = coeffCache.get(blocks);
  if (c) return c;
  c = [1, 3, 9];
  let best = -1;
  const lim = Math.min(blocks, 16);
  for (let a = 1; a < lim && best < 26; a++)
    for (let b = 1; b < lim && best < 26; b++)
      for (let k = 1; k < lim && best < 26; k++) {
        let distinct = 0;
        for (const [dx, dy, dz] of NEIGHBOURS) if ((dx || dy || dz) && mod(a * dx + b * dy + k * dz, blocks) !== 0) distinct++;
        if (distinct > best) {
          best = distinct;
          c = [a, b, k];
        }
      }
  coeffCache.set(blocks, c);
  return c;
}

/** Index into the post list for one tile. */
export function pickMediaIndex(cx: number, cy: number, cz: number, slot: number, perChunk: number, len: number): number {
  if (len <= 0) return 0;
  const perm = shuffled(len);
  if (len <= perChunk) return perm[mod(hashString(`${cx},${cy},${cz}`) + slot, len)];
  const blocks = Math.floor(len / perChunk);
  const [a, b, k] = blockCoeffs(blocks);
  const n = a * cx + b * cy + k * cz;
  const block = mod(n, blocks);
  // len rarely divides evenly by perChunk. Shift the groups by the leftover each time the
  // pattern wraps around, so every post gets a turn (otherwise up to perChunk-1 never show).
  const shift = Math.floor(n / blocks) * (len - blocks * perChunk);
  return perm[mod(block * perChunk + slot + shift, len)];
}

export const getChunkUpdateThrottleMs = (isZooming: boolean, zoomSpeed: number) =>
  zoomSpeed > 1.0 ? 500 : isZooming ? 400 : 100;

export const isTouchDevice = () =>
  typeof window !== "undefined" &&
  ("ontouchstart" in window || navigator.maxTouchPoints > 0 || !!window.matchMedia?.("(pointer: coarse)").matches);
