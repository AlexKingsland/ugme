/**
 * Video location stripping checks.
 *
 *   npm run test:video-location
 *
 * Uses tiny fixture videos (scripts/fixtures) with GPS tags written the way
 * Android (©xyz atom) and iPhone (ISO6709 key) write them. If ffprobe is
 * installed it also confirms the cleaned files still parse as video.
 */
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { stripVideoLocation, stripVideoLocationSource } from "../app/utils/video-location";

let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  console.log(`${ok ? "✓" : "✗"} ${name}${ok || detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
  if (!ok) failures++;
};
const fx = (n: string) => join(import.meta.dirname, "fixtures", n);
const asFile = (n: string, type: string) => new File([readFileSync(fx(n))], n, { type });
const bytes = async (f: Blob) => Buffer.from(await f.arrayBuffer());
const hasGps = (b: Buffer) =>
  /\+37\.7749/.test(b.toString("latin1")) || b.includes(Buffer.from([0xa9, 0x78, 0x79, 0x7a])) || b.includes(Buffer.from("loci"));
const out = mkdtempSync(join(tmpdir(), "video-location-"));
let ffprobe = true;
const probe = (path: string) => {
  if (!ffprobe) return "skip";
  try {
    return execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration:format_tags", "-of", "compact", path]).toString();
  } catch (e: any) {
    if (e.code === "ENOENT") {
      ffprobe = false;
      return "skip";
    }
    return "ERROR " + e.message;
  }
};

// The share page gets the function as source text — make sure that copy works too
const injected = new Function(`${stripVideoLocationSource()}; return stripVideoLocation;`)() as typeof stripVideoLocation;

for (const [label, fn] of [["module", stripVideoLocation], ["injected copy", injected]] as const) {
  for (const [name, type] of [["gps-android.mp4", "video/mp4"], ["gps-xyz.mov", "video/quicktime"], ["gps-iphone.mov", "video/quicktime"]]) {
    const src = asFile(name, type);
    check(`${label}: ${name} fixture has GPS`, hasGps(await bytes(src)));
    const cleaned = await fn(src);
    const b = await bytes(cleaned);
    check(`${label}: ${name} GPS removed`, !hasGps(b));
    check(`${label}: ${name} same size, name and type`, b.length === src.size && cleaned.name === name && cleaned.type === type);
    const path = join(out, `${label.replace(/\W/g, "-")}-${name}`);
    writeFileSync(path, b);
    const p = probe(path);
    if (p !== "skip") check(`${label}: ${name} still a valid video, no location tag`, /duration=1\.0/.test(p) && !/location[^|=]*=[^|]*\d/i.test(p), p);
  }
  const clean = asFile("clean.mp4", "video/mp4");
  check(`${label}: file without GPS returned untouched`, (await fn(clean)) === clean);
  const photo = new File([Buffer.from("+37.7749-122.4194/")], "a.jpg", { type: "image/jpeg" });
  check(`${label}: non-videos are ignored`, (await fn(photo)) === photo);
  const junk = new File([Buffer.from("not a video at all")], "x.mp4", { type: "video/mp4" });
  check(`${label}: unreadable video returned untouched`, (await fn(junk)) === junk);
}
if (!ffprobe) console.log("(ffprobe not installed — skipped the playback checks)");
console.log(failures ? `\n${failures} check(s) failed` : "\nAll video location checks passed");
process.exit(failures ? 1 : 0);
