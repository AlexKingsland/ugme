/**
 * Server load test for the wall's data endpoint (no Shopify store needed).
 *
 *   npm run test:load
 *
 * Seeds an isolated database with walls of 1,000 and 10,000 approved posts, then
 * measures building the wall JSON (what approvals publish to the CDN) and the app
 * proxy's /canvas endpoint (the fallback when the CDN copy is missing) under
 * concurrent requests.
 */
import crypto from "node:crypto";
import { isolatedDatabase } from "./test-db";
import { startS3Mock } from "./s3-mock";

const s3 = await startS3Mock();
Object.assign(process.env, {
  R2_ENDPOINT: s3.url, R2_ACCOUNT_ID: "test", R2_ACCESS_KEY_ID: "test", R2_SECRET_ACCESS_KEY: "test", R2_BUCKET_NAME: "test-bucket",
  MEDIA_PUBLIC_BASE_URL: process.env.LOAD_TEST_PRESIGN === "1" ? "" : "https://media.example.test",
  SHOPIFY_API_SECRET: "test-secret",
});
process.env.SHOPIFY_API_KEY ||= "test-api-key";
process.env.SHOPIFY_APP_URL ||= "https://localhost:3458";
process.env.SCOPES ||= "read_orders";
const testDb = isolatedDatabase("load");
const prisma = testDb.prisma;
const SHOP = "load-test.myshopify.com";

const { buildWallPayload } = await import("../app/utils/canvas.server");
const proxy = await import("../app/routes/api.proxy.$");
const signed = (path: string, extra: Record<string, string> = {}) => {
  const params: Record<string, string> = { shop: SHOP, path_prefix: "/apps/social-wall", timestamp: String(Math.floor(Date.now() / 1000)), ...extra };
  const msg = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("");
  params.signature = crypto.createHmac("sha256", "test-secret").update(msg).digest("hex");
  return `https://localhost:3458/api/proxy/${path}?${new URLSearchParams(params)}`;
};
const pct = (xs: number[], p: number) => xs.slice().sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))];

try {
  const shop = await prisma.shop.create({ data: { shopDomain: SHOP, accessToken: "x", planTier: "PRO" } });
  const products = JSON.stringify([{ id: "gid://shopify/Product/1", title: "Thing", handle: "thing", imageUrl: null }]);
  for (const n of [1000, 10000]) {
    const wall = await prisma.campaign.create({ data: { shopId: shop.id, title: `Wall ${n}`, moment: "x", status: "ACTIVE", productScope: "ALL", rewardType: "NONE", contentType: "ANY" } });
    const customer = await prisma.customer.create({ data: { shopId: shop.id, email: `c${n}@example.com`, shopifyCustomerId: String(n) } });
    for (let i = 0; i < n; i += 1000) {
      await prisma.submission.createMany({
        data: Array.from({ length: Math.min(1000, n - i) }, (_, k) => ({
          campaignId: wall.id, customerId: customer.id, status: "APPROVED" as const, contentType: (k % 3 ? "PHOTO" : "VIDEO") as "PHOTO" | "VIDEO",
          contentUrl: `r2://${SHOP}/wall/submissions/s${i + k}/file.jpg`, fileBytes: 1_000_000, rightsAccepted: true, description: "Loving it so far, great quality", displayName: "Sam K.", products,
        })),
      });
    }
    let t = performance.now();
    const payload = await buildWallPayload(shop.id, wall.id);
    const buildMs = Math.round(performance.now() - t);
    const bytes = Buffer.byteLength(JSON.stringify(payload));

    const times: number[] = [];
    let errors = 0;
    const total = 200, concurrency = 25;
    let next = 0;
    t = performance.now();
    await Promise.all(Array.from({ length: concurrency }, async () => {
      while (next < total) {
        next++;
        const s = performance.now();
        const res = (await proxy.loader({ request: new Request(signed("canvas", { wall: wall.id })), params: {}, context: {} } as any)) as Response;
        const body = await res.text();
        if (res.status !== 200) {
          errors++;
          if (errors === 1) console.log("first error", res.status, body.slice(0, 200));
        }
        times.push(performance.now() - s);
      }
    }));
    const wallMs = performance.now() - t;
    const mem = process.memoryUsage();
    console.log(JSON.stringify({
      posts: n, items: payload.items.length, buildWallJsonMs: buildMs, wallJsonKB: Math.round(bytes / 1024),
      canvasRequests: total, concurrency, rps: Math.round((total / wallMs) * 1000), p50ms: Math.round(pct(times, 0.5)), p95ms: Math.round(pct(times, 0.95)), errors,
      rssMB: Math.round(mem.rss / 1048576), heapMB: Math.round(mem.heapUsed / 1048576),
    }));
  }
} finally {
  await testDb.cleanup();
  await s3.close();
}
