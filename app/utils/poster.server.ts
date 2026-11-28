/**
 * Server-side posters for videos.
 *
 * The browser makes a poster (a small JPEG) when a video is uploaded, but that can
 * fail — e.g. an iPhone HEVC video picked in a browser that can't decode it. With
 * no poster, every shopper's browser would have to download part of the video to
 * draw its tile. So when a video post is approved without one, the server makes
 * it with ffmpeg (installed in the Docker image; on a laptop, `brew install ffmpeg`
 * or set FFMPEG_PATH). ffmpeg only reads the bytes it needs via HTTP ranges.
 * Best-effort: never throws, returns whether a poster now exists.
 */
import { spawn } from "node:child_process";
import prisma from "../db.server";
import { extractKeyFromContentUrl, getPresignedDownloadUrl, posterKeyFor, uploadToR2 } from "./r2.server";

const POSTER_MAX = 800; // same as the browser-made posters
let ffmpegMissing = false;

function grabFrame(url: string, at: number): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const bin = process.env.FFMPEG_PATH || "ffmpeg";
    const scale = `scale='if(gt(iw,ih),min(${POSTER_MAX},iw),-2)':'if(gt(iw,ih),-2,min(${POSTER_MAX},ih))'`;
    const args = ["-v", "error", "-ss", String(at), "-i", url, "-frames:v", "1", "-vf", scale, "-q:v", "4", "-f", "image2", "-c:v", "mjpeg", "pipe:1"];
    let proc;
    try {
      proc = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    } catch {
      return resolve(null);
    }
    const chunks: Buffer[] = [];
    let size = 0;
    const timer = setTimeout(() => proc.kill("SIGKILL"), 30_000);
    proc.stdout.on("data", (c: Buffer) => {
      size += c.length;
      if (size > 5 * 1024 * 1024) proc.kill("SIGKILL");
      else chunks.push(c);
    });
    proc.stderr.on("data", () => {});
    proc.on("error", (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      if (err.code === "ENOENT" && !ffmpegMissing) {
        ffmpegMissing = true;
        console.warn("[poster] ffmpeg isn't installed — videos without a poster will show a placeholder tile");
      }
      resolve(null);
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      const buf = Buffer.concat(chunks);
      resolve(code === 0 && buf.length > 100 ? buf : null);
    });
  });
}

/** Make sure a video submission has a poster. Never throws. */
export async function ensureVideoPoster(submissionId: string): Promise<boolean> {
  try {
    const s = await prisma.submission.findUnique({
      where: { id: submissionId },
      select: { id: true, contentType: true, contentUrl: true, thumbnailUrl: true },
    });
    if (!s || s.contentType !== "VIDEO") return false;
    if (s.thumbnailUrl) return true;
    if (ffmpegMissing) return false;
    const key = extractKeyFromContentUrl(s.contentUrl);
    if (!key || key === "pending") return false;
    const url = await getPresignedDownloadUrl(key, 600);
    // 1 s in (skips black first frames); very short clips fall back to the first frame
    const jpeg = (await grabFrame(url, 1)) ?? (await grabFrame(url, 0));
    if (!jpeg) return false;
    const posterKey = posterKeyFor(key);
    await uploadToR2(posterKey, jpeg, "image/jpeg");
    await prisma.submission.update({ where: { id: s.id }, data: { thumbnailUrl: `r2://${posterKey}` } });
    return true;
  } catch (err) {
    console.warn("[poster] couldn't make a poster", submissionId, err);
    return false;
  }
}
