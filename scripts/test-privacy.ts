/**
 * Privacy checks: the privacy webhooks (customers/data_request, customers/redact,
 * shop/redact), "Report" on wall posts, and customers removing their own posts.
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

// What Shopify says when the app asks "is the app still installed?" (install-check.server)
let shopifySays: "installed" | "uninstalled" | "down" = "uninstalled";
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input.url ?? String(input));
  if (url.hostname === SHOP && url.pathname.endsWith("/graphql.json") && String(init?.body || "").includes("AppStillInstalled")) {
    if (shopifySays === "down") return new Response("upstream error", { status: 503 });
    if (shopifySays === "uninstalled") return new Response(JSON.stringify({ errors: "[API] Invalid API key or access token" }), { status: 401 });
    return new Response(JSON.stringify({ data: { shop: { id: "gid://shopify/Shop/1" } } }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  return realFetch(input, init);
}) as typeof fetch;
const uninstallRoute = await import("../app/routes/webhooks.app.uninstalled");
const send = async (topic: string, body: unknown, sign = true) => {
  const raw = JSON.stringify(body);
  const hmac = crypto.createHmac("sha256", "test-secret").update(raw).digest("base64");
  const path = topic === "app/uninstalled" ? "app/uninstalled" : "compliance";
  const req = new Request(`https://localhost:3458/webhooks/${path}`, {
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
    const res = await (topic === "app/uninstalled" ? uninstallRoute : route).action({ request: req, params: {}, context: {} } as any);
    return res.status;
  } catch (e) {
    if (e instanceof Response) return e.status;
    return 500; // an error thrown by the handler → Shopify gets a 500 and retries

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
  const c3 = await mk("carol@example.com", "5003");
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

  // ── "Report" on the wall + customer removes an approved post (app proxy) ──
  const proxy = await import("../app/routes/api.proxy.$");
  const signed = (path: string, customerId?: string) => {
    const params: Record<string, string> = { shop: SHOP, path_prefix: "/apps/social-wall", timestamp: String(Math.floor(Date.now() / 1000)) };
    if (customerId) params.logged_in_customer_id = customerId;
    const msg = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("");
    params.signature = crypto.createHmac("sha256", "test-secret").update(msg).digest("hex");
    return `https://localhost:3458/api/proxy/${path}?${new URLSearchParams(params)}`;
  };
  const proxyPost = async (path: string, body: unknown, opts: { customerId?: string; ip?: string } = {}) => {
    const res = (await proxy.action({
      request: new Request(signed(path, opts.customerId), {
        method: "POST",
        body: typeof body === "string" ? body : JSON.stringify(body),
        headers: { "Content-Type": "application/json", "X-Forwarded-For": opts.ip || "203.0.113.9" },
      }),
      params: {},
      context: {},
    } as any)) as Response;
    return { status: res.status, text: await res.text() };
  };
  const mailsNow = () => readdirSync(process.env.EMAIL_PREVIEW_DIR!).filter((f) => f.endsWith(".txt")).map((f) => readFileSync(join(process.env.EMAIL_PREVIEW_DIR!, f), "utf8"));

  const rep1 = await proxyPost("report", { submissionId: b.s.id, reason: "my_content", details: "That's my dog", email: "dog@example.com" });
  check("report accepted", rep1.status === 200, rep1);
  const repMail = mailsNow().find((m) => /was reported/.test(m)) || "";
  check("report emailed to the store with reason, details and a link", /owner@example\.com/.test(repMail) && /without my permission/.test(repMail) && /That's my dog/.test(repMail) && /\/app\/library\//.test(repMail), repMail.slice(0, 300));
  check("report needs a reason", (await proxyPost("report", { submissionId: b.s.id }, { ip: "203.0.113.10" })).status === 400);
  check("report on an unknown post → 404", (await proxyPost("report", { submissionId: "nope", reason: "other" }, { ip: "203.0.113.11" })).status === 404);
  let limited = 0;
  for (let i = 0; i < 6; i++) if ((await proxyPost("report", { submissionId: b.s.id, reason: "other" }, { ip: "198.51.100.7" })).status === 429) limited++;
  check("reports are rate limited per shopper", limited === 1, limited);

  const removed = await proxyPost(`account/submission/${b.s.id}/delete`, "", { customerId: "5002" });
  check("customer can remove an approved post", removed.status === 200 && /deleted=1/.test(removed.text), removed.status);
  check("…post and files gone", !(await prisma.submission.findUnique({ where: { id: b.s.id } })) && !(await headObject(b.key)) && !(await headObject(`public/${b.key}`)));
  const rmMail = mailsNow().find((m) => /removed their post/.test(m)) || "";
  check("…store told to take it down within 30 days", /bob@example\.com/.test(rmMail) && /within 30 days/.test(rmMail), rmMail.slice(0, 200));
  check("another customer can't remove it", (await proxyPost(`account/submission/${c3.s.id}/delete`, "", { customerId: "5002" })).status === 404);

  // ── uninstall → Free plan, and sales tracking set up again on the next install ──
  await prisma.shop.update({ where: { id: shop.id }, data: { planTier: "STARTER", shopifySubscriptionId: "gid://shopify/AppSubscription/1", pixelActivatedAt: new Date(), pixelActivatedApp: "test" } });
  const un = await send("app/uninstalled", { id: 1, myshopify_domain: SHOP });
  const afterUninstall = await prisma.shop.findUnique({ where: { id: shop.id } });
  check(
    "uninstall: plan back to Free and pixel forgotten (so a reinstall turns tracking on again)",
    un === 200 && afterUninstall?.planTier === "FREE" && !afterUninstall.shopifySubscriptionId && !afterUninstall.pixelActivatedAt && !afterUninstall.pixelActivatedApp,
    { un, afterUninstall: afterUninstall && { planTier: afterUninstall.planTier, pixel: afterUninstall.pixelActivatedAt } },
  );
  check("uninstall: posts and files kept until shop/redact", !!(await headObject(c3.key)));

  // ── a late app/uninstalled (Shopify retried it) arriving after the store reinstalled ──
  const paidAgain = { planTier: "STARTER" as const, shopifySubscriptionId: "gid://shopify/AppSubscription/2", pixelActivatedAt: new Date(), pixelActivatedApp: "test" };
  await prisma.session.create({ data: { id: `offline_${SHOP}`, shop: SHOP, state: "x", accessToken: "new-token" } });
  await prisma.shop.update({ where: { id: shop.id }, data: paidAgain });
  shopifySays = "installed";
  const late = await send("app/uninstalled", { id: 1, myshopify_domain: SHOP });
  const afterLate = await prisma.shop.findUnique({ where: { id: shop.id } });
  check(
    "late uninstall after a reinstall is ignored (login, plan and tracking kept)",
    late === 200 && (await prisma.session.count({ where: { shop: SHOP } })) === 1 && afterLate?.planTier === "STARTER" && !!afterLate.pixelActivatedAt,
    { late, plan: afterLate?.planTier },
  );

  // ── uninstall while Shopify can't be reached → retried later, nothing changed ──
  shopifySays = "down";
  const unsure = await send("app/uninstalled", { id: 1, myshopify_domain: SHOP });
  check("uninstall when Shopify can't confirm → 503 so it's retried, nothing changed", unsure === 503 && (await prisma.session.count({ where: { shop: SHOP } })) === 1 && (await prisma.shop.findUnique({ where: { id: shop.id } }))?.planTier === "STARTER", unsure);

  // ── the real uninstall (token revoked) with a login on file → reset ──
  shopifySays = "uninstalled";
  const real = await send("app/uninstalled", { id: 1, myshopify_domain: SHOP });
  const afterReal = await prisma.shop.findUnique({ where: { id: shop.id } });
  check("real uninstall (token revoked) → login removed, Free, tracking forgotten", real === 200 && (await prisma.session.count({ where: { shop: SHOP } })) === 0 && afterReal?.planTier === "FREE" && !afterReal.pixelActivatedAt, real);

  // ── shop redact for a store that reinstalled → nothing deleted ──
  await prisma.session.create({ data: { id: `offline_${SHOP}`, shop: SHOP, state: "x", accessToken: "t" } });
  shopifySays = "installed";
  // The store's record hasn't changed for 3 days — the old "updated in the last 47h" rule deleted this store
  await prisma.$executeRawUnsafe(`UPDATE "Shop" SET "updatedAt" = NOW() - INTERVAL '3 days' WHERE id = $1`, shop.id);
  check("shop redact after a reinstall is skipped (even if nothing changed for days)", (await send("shop/redact", { shop_domain: SHOP })) === 200 && !!(await prisma.shop.findUnique({ where: { shopDomain: SHOP } })) && !!(await headObject(c3.key)));
  // Shopify unreachable during shop/redact → fail so it's retried; nothing deleted
  shopifySays = "down";
  check("shop redact when Shopify can't confirm → error (retried), nothing deleted", (await send("shop/redact", { shop_domain: SHOP })) === 500 && !!(await prisma.shop.findUnique({ where: { shopDomain: SHOP } })) && !!(await headObject(c3.key)));
  await prisma.session.deleteMany({ where: { shop: SHOP } }); // uninstalled again
  shopifySays = "uninstalled";

  // ── shop redact → everything gone ──
  check("shop redact accepted", (await send("shop/redact", { shop_domain: SHOP, shop_id: 1 })) === 200);
  check("shop deleted (walls, customers, posts cascade)", !(await prisma.shop.findUnique({ where: { shopDomain: SHOP } })) && (await prisma.campaign.count({ where: { id: wall.id } })) === 0 && (await prisma.customer.count({ where: { id: c3.c.id } })) === 0);
  check("store's stats deleted", (await prisma.wallDailyStat.count({ where: { shopId: shop.id } })) === 0);
  check("store's files deleted", !(await headObject(c3.key)) && !(await headObject(`public/${c3.key}`)));
  check("repeat shop redact is harmless", (await send("shop/redact", { shop_domain: SHOP })) === 200);
} finally {
  await testDb.cleanup();
  await s3.close();
}

console.log(failures ? `\n${failures} check(s) failed` : "\nAll privacy checks passed");
process.exit(failures ? 1 : 0);
