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
 * Posts per chunk the "Density" block setting can choose (default ITEMS_PER_CHUNK).
 * Caps come from the density benchmark (Nov 2026, software-rendered GPU as the worst case):
 *  - desktop 8: ~135 textures in use (budget 160), no frames over 50 ms while flying;
 *    9 went to 149 textures and dropped frames.
 *  - phones 5: already ~92 textures (budget 90); 6+ went over and fell below 30 fps
 *    with 4x CPU throttling. So phones never go denser than the default.
 */
export const DENSITY_MIN = 2;
export const DENSITY_MAX = 8;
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
      mediaIndex: Math.floor(r(5) * 1_000_000),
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

export const getChunkUpdateThrottleMs = (isZooming: boolean, zoomSpeed: number) =>
  zoomSpeed > 1.0 ? 500 : isZooming ? 400 : 100;

export const isTouchDevice = () =>
  typeof window !== "undefined" &&
  ("ontouchstart" in window || navigator.maxTouchPoints > 0 || !!window.matchMedia?.("(pointer: coarse)").matches);
