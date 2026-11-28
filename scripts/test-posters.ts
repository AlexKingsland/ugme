/**
 * Server-made video posters + "no poster" walls.
 *
 *   npm run test:posters
 *
 * A video approved without a browser-made poster gets one from ffmpeg (skipped,
 * with a note, if ffmpeg isn't installed). Uses an isolated database and the
 * in-memory S3 stand-in.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { isolatedDatabase } from "./test-db";
import { startS3Mock } from "./s3-mock";

const s3 = await startS3Mock();
Object.assign(process.env, {
  R2_ENDPOINT: s3.url, R2_ACCOUNT_ID: "test", R2_ACCESS_KEY_ID: "test", R2_SECRET_ACCESS_KEY: "test", R2_BUCKET_NAME: "test-bucket",
  MEDIA_PUBLIC_BASE_URL: "https://media.example.test", SHOPIFY_API_SECRET: "test-secret",
});
process.env.SHOPIFY_API_KEY ||= "test-api-key";
process.env.SHOPIFY_APP_URL ||= "https://localhost:3458";
process.env.SCOPES ||= "read_orders";
const testDb = isolatedDatabase("posters");
const prisma = testDb.prisma;

let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  console.log(`${ok ? "✓" : "✗"} ${name}${ok || detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
  if (!ok) failures++;
};
let hasFfmpeg = true;
try {
  execFileSync(process.env.FFMPEG_PATH || "ffmpeg", ["-version"], { stdio: "ignore" });
} catch {
  hasFfmpeg = false;
}

const { uploadToR2, headObject } = await import("../app/utils/r2.server");
const { ensureVideoPoster } = await import("../app/utils/poster.server");
const { onSubmissionApproved } = await import("../app/utils/public-media.server");
const SHOP = "posters-test.myshopify.com";

try {
  const shop = await prisma.shop.create({ data: { shopDomain: SHOP, accessToken: "x" } });
  const wall = await prisma.campaign.create({ data: { shopId: shop.id, title: "Posters", moment: "x", status: "ACTIVE", productScope: "ALL", rewardType: "NONE", contentType: "ANY" } });
  const customer = await prisma.customer.create({ data: { shopId: shop.id, email: "v@example.com", shopifyCustomerId: "1" } });
  const key = `${SHOP}/posters/submissions/v1/clip.mov`;
  await uploadToR2(key, readFileSync(join(import.meta.dirname, "fixtures", "gps-xyz.mov")), "video/quicktime");
  const sub = await prisma.submission.create({
    data: { campaignId: wall.id, customerId: customer.id, status: "APPROVED", contentType: "VIDEO", contentUrl: `r2://${key}`, rightsAccepted: true },
  });
  const photo = await prisma.submission.create({
    data: { campaignId: wall.id, customerId: customer.id, status: "APPROVED", contentType: "PHOTO", contentUrl: `r2://${SHOP}/posters/submissions/p1/a.jpg`, rightsAccepted: true },
  });

  check("photos are left alone", (await ensureVideoPoster(photo.id)) === false && !(await prisma.submission.findUnique({ where: { id: photo.id } }))?.thumbnailUrl);

  if (!hasFfmpeg) {
    check("without ffmpeg: no poster, no crash", (await ensureVideoPoster(sub.id)) === false);
    console.log("(ffmpeg not installed — skipped the poster checks; `brew install ffmpeg` to run them)");
  } else {
    await onSubmissionApproved(sub.id); // what approval runs
    const after = await prisma.submission.findUnique({ where: { id: sub.id } });
    const posterKey = `${SHOP}/posters/submissions/v1/poster.jpg`;
    check("approving a video without a poster makes one", after?.thumbnailUrl === `r2://${posterKey}`, after?.thumbnailUrl);
    const obj = s3.objects.get(posterKey);
    check("…and it's a JPEG", !!obj && obj.body[0] === 0xff && obj.body[1] === 0xd8 && obj.type === "image/jpeg");
    check("…published for the wall", !!(await headObject(`public/${posterKey}`)));
    const wallJson = s3.objects.get(`public/walls/${wall.id}.json`);
    const items = wallJson ? JSON.parse(wallJson.body.toString()).items : [];
    const item = items.find((i: { id: string }) => i.id === sub.id);
    check("…and the wall uses it as the tile", !!item?.thumb && /poster\.jpg$/.test(item.thumb), item);
    check("a video that already has a poster isn't redone", (await ensureVideoPoster(sub.id)) === true);
  }
} finally {
  await testDb.cleanup();
  await s3.close();
}
console.log(failures ? `\n${failures} check(s) failed` : "\nAll poster checks passed");
process.exit(failures ? 1 : 0);
