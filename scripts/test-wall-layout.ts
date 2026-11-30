/**
 * Wall layout checks (which post goes on which tile).
 *
 *   npm run test:wall-layout
 *
 * - every post on a wall appears somewhere, for any number of posts and any density
 * - a cube never shows the same post twice (when the wall has enough posts)
 * - neighbouring cubes don't repeat each other's posts (when the wall has enough posts)
 */
import { DENSITY_MAX, DENSITY_MIN, pickMediaIndex } from "../packages/canvas/src/utils";

let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) {
    failures++;
    console.log(`✗ ${name}${detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
  }
};
const R = 6; // cubes in each direction from the start: 13 × 13 × 13 region

let combos = 0;
for (let per = DENSITY_MIN; per <= DENSITY_MAX; per++) {
  for (let len = 1; len <= 150; len++) {
    combos++;
    const seen = new Set<number>();
    for (let cx = -R; cx <= R; cx++)
      for (let cy = -R; cy <= R; cy++)
        for (let cz = -R; cz <= R; cz++) {
          const here = new Set<number>();
          for (let s = 0; s < per; s++) {
            const i = pickMediaIndex(cx, cy, cz, s, per, len);
            if (!(i >= 0 && i < len)) check(`index in range (len ${len}, density ${per})`, false, i);
            seen.add(i);
            here.add(i);
          }
          if (len >= per && here.size !== per) check(`a cube shows ${per} different posts (len ${len}, density ${per})`, false, [...here]);
          // face neighbours get different groups when there are at least 3 groups to choose from
          if (Math.floor(len / per) >= 3 && Math.abs(cx) < R) {
            const next = new Set(Array.from({ length: per }, (_, s) => pickMediaIndex(cx + 1, cy, cz, s, per, len)));
            const overlap = [...here].filter((i) => next.has(i)).length;
            if (overlap > len % per) check(`side-by-side cubes don't share posts (len ${len}, density ${per})`, false, { cx, cy, cz, overlap });
          }
        }
    // Bigger walls cycle through their groups over a wider area than the 13×13×13 above:
    // sample cubes across ±400 in each direction (a long exploration) too
    let seed = len * 31 + per;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 800 - 400;
    for (let n = 0; n < 6000 && seen.size < len; n++) {
      const [cx, cy, cz] = [Math.round(rnd()), Math.round(rnd()), Math.round(rnd())];
      for (let s = 0; s < per; s++) seen.add(pickMediaIndex(cx, cy, cz, s, per, len));
    }
    if (seen.size !== len) check(`every post appears (len ${len}, density ${per})`, false, { shown: seen.size, of: len });
  }
}
console.log(failures ? `\n${failures} check(s) failed` : `All wall layout checks passed (${combos} wall sizes × densities)`);
process.exit(failures ? 1 : 0);
