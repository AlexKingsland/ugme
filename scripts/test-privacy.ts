/**
 * Privacy webhook checks (customers/data_request, customers/redact, shop/redact).
 *
 *   npm run test:privacy
 *
 * Isolated copy of the database + an in-memory stand-in for the R2 bucket.
 * Requests are HMAC-signed the way Shopify signs them.
 */
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import crypto from "node:crypto";
import { isolatedDatabase } from "./test-db";
import { startS3Mock } from "./s3-mock";

const s3 = await startS3Mock();
process.env.R2_ENDPOINT = s3.url;
process.env.R2_ACCOUNT_ID ||= "test";
process.env.R2_ACCESS_KEY_ID ||= "test";
process.env.R2_SECRET_ACCESS_KEY ||= "test";
process.env.R2_BUCKET_NAME = "test-bucket";
process.env.MEDIA_PUBLIC_BASE_URL = "https://media.test";

process.env.SHOPIFY_API_KEY ||= "test-api-key";
process.env.SHOPIFY_API_SECRET = "test-secret";
process.env.SHOPIFY_APP_URL ||= "https://localhost:3458";
process.env.SCOPES ||= "read_customers,read_orders";
process.env.RESEND_API_KEY = ""; // preview mode — never send real email from tests
const dir = mkdtempSync(join(tmpdir(), "privacy-test-"));
process.env.EMAIL_PREVIEW_DIR = join(dir, "emails");
const testDb = isolatedDatabase("privacy");
const prisma = testDb.prisma;

let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  console.log(`${ok ? "✓" : "✗"} ${name}${ok || detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
  if (!ok) failures++;
};

const { uploadToR2, headObject } = await import("../app/utils/r2.server");
const route = await import("../app/routes/webhooks.compliance");

const SHOP = `privacy-test-${Date.now()}.myshopify.com`;
const send = async (topic: string, body: unknown, sign = true) => {
  const raw = JSON.stringify(body);
  const hmac = crypto.createHmac("sha256", "test-secret").update(raw).digest("base64");
  const req = new Request("https://localhost:3458/webhooks/compliance", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Shopify-Topic": topic,
      "X-Shopify-Shop-Domain": SHOP,
      "X-Shopify-Hmac-Sha256": sign ? hmac : "bad",
      "X-Shopify-Webhook-Id": crypto.randomUUID(),
      "X-Shopify-API-Version": "2026-10",
      "X-Shopify-Event-Id": crypto.randomUUID(),
      "X-Shopify-Triggered-At": new Date().toISOString(),
    },
    body: raw,
  });
  try {
    const res = await route.action({ request: req, params: {}, context: {} } as any);
    return res.status;
  } catch (e) {
    if (e instanceof Response) return e.status;
    throw e;
  }
};

try {
  // ── seed: one store, one wall, two customers with a post each ──
  const shop = await prisma.shop.create({ data: { shopDomain: SHOP, accessToken: "x", supportEmail: "owner@example.com" } });
  const wall = await prisma.campaign.create({ data: { shopId: shop.id, title: "Privacy wall", moment: "x" } });
  const mk = async (email: string, sid: string) => {
    const c = await prisma.customer.create({ data: { shopId: shop.id, email, shopifyCustomerId: sid } });
    const key = `${SHOP}/privacy-wall/submissions/${c.id}/clip.mp4`;
    await uploadToR2(key, "video", "video/mp4");
    await uploadToR2(`public/${key}`, "video", "video/mp4");
    const s = await prisma.submission.create({
      data: { campaignId: wall.id, customerId: c.id, contentUrl: `r2://${key}`, contentType: "VIDEO", status: "APPROVED", description: "love it" },
    });
    return { c, s, key };
  };
  const a = await mk("alice@example.com", "5001");
  const b = await mk("bob@example.com", "5002");
  await prisma.wallDailyStat.create({ data: { shopId: shop.id, day: "2026-11-01", currency: "USD", totalCents: 100 } });

  check("unsigned request rejected", (await send("customers/redact", { shop_domain: SHOP }, false)) === 401);

  // ── data request → report emailed to the store owner ──
  check(
    "data request accepted",
    (await send("customers/data_request", { shop_domain: SHOP, customer: { id: 5001, email: "alice@example.com" }, data_request: { id: 77 } })) === 200,
  );
  const mails = readdirSync(process.env.EMAIL_PREVIEW_DIR!).filter((f) => f.endsWith(".txt"));
  const report = mails.length ? readFileSync(join(process.env.EMAIL_PREVIEW_DIR!, mails[0]), "utf8") : "";
  check("report goes to the store owner", /^To: owner@example\.com/m.test(report), report.slice(0, 80));
  check("report lists the customer's post and caption", /Privacy wall/.test(report) && /love it/.test(report));
  check("report doesn't include other customers", !/bob@example\.com/.test(report));

  // ── customer redact (matched by Shopify customer id only) ──
  check("customer redact accepted", (await send("customers/redact", { shop_domain: SHOP, customer: { id: 5001 }, orders_to_redact: [] })) === 200);
  check("customer row deleted", !(await prisma.customer.findUnique({ where: { id: a.c.id } })));
  check("their submission deleted", !(await prisma.submission.findUnique({ where: { id: a.s.id } })));
  check("their file deleted", !(await headObject(a.key)));
  check("their public copy deleted", !(await headObject(`public/${a.key}`)));
  check("other customer untouched", !!(await prisma.submission.findUnique({ where: { id: b.s.id } })) && !!(await headObject(b.key)));
  check("repeat redact is harmless", (await send("customers/redact", { shop_domain: SHOP, customer: { id: 5001 } })) === 200);

  // ── shop redact → everything gone ──
  check("shop redact accepted", (await send("shop/redact", { shop_domain: SHOP, shop_id: 1 })) === 200);
  check("shop deleted (walls, customers, posts cascade)", !(await prisma.shop.findUnique({ where: { shopDomain: SHOP } })) && (await prisma.campaign.count({ where: { id: wall.id } })) === 0 && (await prisma.customer.count({ where: { id: b.c.id } })) === 0);
  check("store's stats deleted", (await prisma.wallDailyStat.count({ where: { shopId: shop.id } })) === 0);
  check("store's files deleted", !(await headObject(b.key)) && !(await headObject(`public/${b.key}`)));
  check("repeat shop redact is harmless", (await send("shop/redact", { shop_domain: SHOP })) === 200);
} finally {
  await testDb.cleanup();
  await s3.close();
}

console.log(failures ? `\n${failures} check(s) failed` : "\nAll privacy checks passed");
process.exit(failures ? 1 : 0);
