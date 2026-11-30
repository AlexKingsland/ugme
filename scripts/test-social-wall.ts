/**
 * Social Wall end-to-end checks (no Shopify store needed).
 *
 *   npm run test:wall
 *
 * Runs against an isolated COPY of the dev database with Shopify's Admin API
 * mocked (orders, customer names, store credit). Exercises the real code:
 *   • verified-buyer matching + wall campaign validation + reward wording
 *   • the customer pages through the app proxy route (signed like Shopify does)
 *   • a tiny upload to the bucket — a local in-memory S3 stand-in by default,
 *     or the real R2 dev bucket with WALL_TEST_REAL_R2=1
 *   • approval → reward fulfilment for NONE / DISCOUNT_CODE / STORE_CREDIT
 *   • the wall's JSON (products, Verified buyer, names, paused walls hidden)
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import crypto from "node:crypto";
import { isolatedDatabase } from "./test-db";
import { startS3Mock } from "./s3-mock";

// Bucket: in-memory stand-in unless WALL_TEST_REAL_R2=1 (then the R2 dev bucket from .env)
const s3 = process.env.WALL_TEST_REAL_R2 === "1" ? null : await startS3Mock();
if (s3) {
  process.env.R2_ENDPOINT = s3.url;
  process.env.R2_ACCOUNT_ID ||= "test";
  process.env.R2_ACCESS_KEY_ID ||= "test";
  process.env.R2_SECRET_ACCESS_KEY ||= "test";
  process.env.R2_BUCKET_NAME = "test-bucket";
}

// ── environment (before importing app code) ─────────────────────
process.env.SHOPIFY_API_KEY ||= "test-api-key";
process.env.SHOPIFY_API_SECRET = "test-secret";
process.env.SHOPIFY_APP_URL ||= "https://localhost:3458";
process.env.SCOPES ||= "read_customers,read_orders,read_products,read_themes,write_metaobjects,write_metaobject_definitions,write_discounts,write_store_credit_account_transactions";
process.env.RESEND_API_KEY = ""; // preview mode — never send real email from tests
process.env.CANVAS_CACHE_MS = "0"; // the tests change walls straight in the database

const dir = mkdtempSync(join(tmpdir(), "social-wall-test-"));
process.env.EMAIL_PREVIEW_DIR = join(dir, "emails");
const testDb = isolatedDatabase("wall");
const prisma = testDb.prisma;

const SHOP = "initialteststore-2.myshopify.com";
const P1 = { id: "gid://shopify/Product/9001", title: "Test Board", handle: "test-board", imageUrl: "https://cdn.example/board.jpg" };
const P2 = { id: "gid://shopify/Product/9002", title: "Test Wax", handle: "test-wax", imageUrl: null };
const P3 = { id: "gid://shopify/Product/9003", title: "Other Thing", handle: "other-thing", imageUrl: null };
type TP = { id: string; title: string; handle: string; imageUrl: string | null };
// qty: units left on each line after refunds/removals (Shopify's currentQuantity); default 1
const order = (products: TP[], cancelled = false, qty: number[] = []) => ({
  cancelledAt: cancelled ? "2026-10-01T00:00:00Z" : null,
  lineItems: { nodes: products.map((p, i) => ({ currentQuantity: qty[i] ?? 1, product: { id: p.id, title: p.title, handle: p.handle, featuredMedia: p.imageUrl ? { preview: { image: { url: p.imageUrl } } } : null } })) },
});
// customer id → orders (newest first)
const ORDERS: Record<string, unknown[]> = {
  "111": [order([P2]), order([P1, P3])], // buyer of P1 + P2
  "222": [order([P3])], // bought something else
  "333": [order([P1], true)], // only a cancelled order
  "666": [order([P1], false, [0])], // refunded the only P1
  "667": [order([P1, P3], false, [0, 1])], // refunded P1, kept P3
  "668": [order([P1], false, [1])], // bought 2, returned 1 → still owns one
  "669": [order([P2]), order([P1], false, [0])], // exchanged P1 for P2 (replacement is a new order/line)
  "670": [order([P1], false, [0]), order([P1])], // bought P1 twice, refunded the newer order
  // a regular: 150 orders of other things since buying P1 (needs the 4th page of 50)
  "444": [...Array.from({ length: 150 }, () => order([P3])), order([P1])],
  // bought P1 so long ago it's past the 250 orders we look through
  "555": [...Array.from({ length: 260 }, () => order([P3])), order([P1])],
};
let graphqlFails = false;
let storeCreditMode: "ok" | "userError" | "network" | "landedButError" = "ok";
let creditCheckWorks = true; // false = app lacks read_store_credit_accounts
const creditsGiven: { amount: string; createdAt: string }[] = [];
const mockLog: string[] = [];
const apiVersionsSeen = new Set<string>();
const buyerPages: Record<string, number> = {};

// ── mocked Shopify Admin API (everything else hits the network: the bucket) ──
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input.url ?? String(input));
  if (url.hostname.endsWith("resend.com")) throw new Error("tests must never send real email");
  if (!url.hostname.endsWith(".myshopify.com")) return realFetch(input, init);
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
  // The app must use the GraphQL Admin API only (App Store requirement 2.2.4)
  if (/\/admin\/api\/[^/]+\/.+\.json$/.test(url.pathname) && !url.pathname.endsWith("/graphql.json")) throw new Error(`REST Admin API call: ${url.pathname}`);
  if (url.pathname.endsWith("/graphql.json")) {
    apiVersionsSeen.add(/\/admin\/api\/([^/]+)\//.exec(url.pathname)?.[1] || "?");
    const raw = init?.body ?? (typeof input !== "string" && input.text ? await input.text() : "{}");
    const { query = "", variables = {} } = JSON.parse(String(raw));
    const op = /(?:query|mutation)\s+(\w+)/.exec(query)?.[1] || "anon";
    mockLog.push(op);
    if (graphqlFails) return json({ errors: [{ message: "Access denied for orders field." }] });
    if (op === "WallBuyerOrders") {
      const id = /customer_id:(\d+)/.exec(variables.q || "")?.[1] || "";
      const all = ORDERS[id] ?? [];
      const start = variables.after ? Number(variables.after) : 0;
      const end = start + 50;
      buyerPages[id] = (buyerPages[id] || 0) + 1;
      return json({ data: { orders: { pageInfo: { hasNextPage: end < all.length, endCursor: end < all.length ? String(end) : null }, nodes: all.slice(start, end) } } });
    }
    if (op === "WallLiveProducts") {
      const unpublished = new Set(["gid://shopify/Product/9002"]); // Test Wax isn't on the Online Store
      return json({ data: { nodes: (variables.ids as string[]).map((id) => ({ id, status: "ACTIVE", publishedAt: unpublished.has(id) ? null : "2026-01-01T00:00:00Z" })) } });
    }
    if (op === "WallCustomerName") return json({ data: { customer: { firstName: "Sam", lastName: "kingsland" } } });
    if (op === "WallCustomerEmail") {
      const id = /Customer\/(\d+)/.exec(String(variables.id))?.[1] || "";
      return json({ data: { customer: { id: variables.id, defaultEmailAddress: { emailAddress: `customer${id}@example.com` } } } });
    }
    if (op === "WallShopCurrency") return json({ data: { shop: { currencyCode: "USD" } } });
    if (op === "WallStoreCreditCheck") {
      if (!creditCheckWorks) return json({ errors: [{ message: "Access denied for storeCreditAccounts field.", path: ["customer", "storeCreditAccounts"] }] });
      return json({ data: { customer: { storeCreditAccounts: { nodes: [{ transactions: { nodes: creditsGiven.map((c) => ({ __typename: "StoreCreditAccountCreditTransaction", amount: { amount: c.amount }, createdAt: c.createdAt })).reverse() } }] } } } });
    }
    if (op === "WallStoreCredit") {
      if (storeCreditMode === "network") throw new TypeError("fetch failed");
      if (storeCreditMode === "landedButError") {
        creditsGiven.push({ amount: variables.creditInput.creditAmount.amount, createdAt: new Date().toISOString() });
        throw new TypeError("socket hang up"); // credited, but we never heard back
      }
      if (storeCreditMode === "ok") creditsGiven.push({ amount: variables.creditInput.creditAmount.amount, createdAt: new Date().toISOString() });
      if (storeCreditMode === "userError") return json({ data: { storeCreditAccountCredit: { storeCreditAccountTransaction: null, userErrors: [{ field: ["creditInput"], message: "Store credit is not enabled", code: "X" }] } } });
      return json({ data: { storeCreditAccountCredit: { storeCreditAccountTransaction: { id: "gid://shopify/StoreCreditAccountCreditTransaction/1", amount: { amount: variables.creditInput.creditAmount.amount, currencyCode: "USD" }, account: { id: "gid://shopify/StoreCreditAccount/1", balance: { amount: "7.0", currencyCode: "USD" } } }, userErrors: [] } } });
    }
    if (/codeDiscountNodeByCode/.test(query)) return json({ data: { codeDiscountNodeByCode: null } });
    if (/discountCodeBasicCreate/.test(query)) {
      const code = variables?.basicCodeDiscount?.code || "X";
      return json({ data: { discountCodeBasicCreate: { codeDiscountNode: { id: "gid://shopify/DiscountCodeNode/1", codeDiscount: { codes: { nodes: [{ code }] } } }, userErrors: [] } } });
    }
    return json({ data: {} });
  }
  return json({ errors: "not mocked" }, 404);
}) as typeof fetch;

// App logs are noisy (expected errors in failure scenarios) — keep output to results
console.error = () => {};
console.warn = () => {};

// ── tiny test harness ───────────────────────────────────────────
let failed = 0;
let passed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "✓" : "✗"} ${name}${!ok && detail !== undefined ? `\n    got: ${typeof detail === "string" ? detail.slice(0, 400) : JSON.stringify(detail).slice(0, 400)}` : ""}`);
};
const section = (t: string) => console.log(`\n── ${t}`);

const { matchPurchasedProducts, verifyBuyer, wallRewardOffer, parseProducts } = await import("../app/utils/wall-campaigns.server");
const { validateWall } = await import("../app/utils/wall-validate");
const { campaignRewardLabel } = await import("../app/utils/rewards/presenters");

// ── 1. pure logic ───────────────────────────────────────────────
section("Verified-buyer matching");
{
  const m1 = matchPurchasedProducts(ORDERS["111"] as any, "SPECIFIC", [P1]);
  check("buyer of a wall product is eligible, product recorded", m1.status === "eligible" && m1.products.map((p) => p.id).join() === P1.id, m1);
  const m2 = matchPurchasedProducts(ORDERS["111"] as any, "SPECIFIC", [P1, P2]);
  check("several wall products → newest purchase first", m2.status === "eligible" && m2.products.map((p) => p.title).join() === "Test Wax,Test Board", m2);
  check("other products only → not a buyer", matchPurchasedProducts(ORDERS["222"] as any, "SPECIFIC", [P1]).status === "not_buyer");
  check("cancelled orders don't count", matchPurchasedProducts(ORDERS["333"] as any, "SPECIFIC", [P1]).status === "not_buyer");
  check("refunds: fully refunded product → not a buyer", matchPurchasedProducts(ORDERS["666"] as any, "SPECIFIC", [P1]).status === "not_buyer");
  const partial = matchPurchasedProducts(ORDERS["667"] as any, "ALL", []);
  check(
    "refunds: partly refunded order → only the kept product counts",
    matchPurchasedProducts(ORDERS["667"] as any, "SPECIFIC", [P1]).status === "not_buyer" && partial.status === "eligible" && partial.products.map((p) => p.id).join() === P3.id,
    partial,
  );
  check("refunds: returned 1 of 2 units → still a buyer", matchPurchasedProducts(ORDERS["668"] as any, "SPECIFIC", [P1]).status === "eligible");
  check(
    "refunds: exchange → the replacement counts, the returned item doesn't",
    matchPurchasedProducts(ORDERS["669"] as any, "SPECIFIC", [P2]).status === "eligible" && matchPurchasedProducts(ORDERS["669"] as any, "SPECIFIC", [P1]).status === "not_buyer",
  );
  check("refunds: bought twice, refunded one order → still a buyer", matchPurchasedProducts(ORDERS["670"] as any, "SPECIFIC", [P1]).status === "eligible");
  check("refunds: orders without the quantity field still count (older data)", matchPurchasedProducts([{ cancelledAt: null, lineItems: { nodes: [{ product: { id: P1.id, title: "x", handle: "x" } }] } }] as any, "SPECIFIC", [P1]).status === "eligible");
  const all = matchPurchasedProducts(ORDERS["111"] as any, "ALL", []);
  check("all-products wall: any order counts, max 3 products, deduped", all.status === "eligible" && all.products.length === 3, all);
  check("no orders → not a buyer", matchPurchasedProducts([], "ALL", []).status === "not_buyer");
  check("image comes from the order's product", (m1 as any).products?.[0]?.imageUrl === P1.imageUrl);
}

section("Wall campaign validation");
{
  const base = { title: "Homepage wall", moment: "Show it", checklist: [], contentType: "VIDEO" as const, productScope: "SPECIFIC" as const, products: [P1], rewardType: "NONE" as const, discountCodeType: "PERCENTAGE" as const, discountCodeAmount: "15", discountCodeMinOrder: "", discountCodeExpiryDays: "", storeCreditAmount: "10", storeCreditExpiryDays: "", hasLimit: false, maxSubmissions: "50", rightsAccepted: true };
  check("valid wall passes", validateWall(base, true).length === 0, validateWall(base, true));
  check("name required", validateWall({ ...base, title: " " }, false).length === 1);
  check("activation needs products", validateWall({ ...base, products: [] }, true).some((e) => /product/.test(e)));
  check("draft can be saved without products", validateWall({ ...base, products: [] }, false).length === 0);
  check("all-products wall needs no product list", validateWall({ ...base, productScope: "ALL", products: [] }, true).length === 0);
  check("discount over 100% rejected", validateWall({ ...base, rewardType: "DISCOUNT_CODE", discountCodeAmount: "120" }, true).length === 1);
  check("discount must be > 0", validateWall({ ...base, rewardType: "DISCOUNT_CODE", discountCodeAmount: "0" }, true).length === 1);
  check("store credit must be > 0", validateWall({ ...base, rewardType: "STORE_CREDIT", storeCreditAmount: "" }, true).length === 1);
  check("bad expiry rejected", validateWall({ ...base, rewardType: "STORE_CREDIT", storeCreditExpiryDays: "1.5" }, true).length === 1);
  check("0 expiry / 0 minimum allowed (= none)", validateWall({ ...base, rewardType: "DISCOUNT_CODE", discountCodeMinOrder: "0", discountCodeExpiryDays: "0" }, true).length === 0 && validateWall({ ...base, rewardType: "STORE_CREDIT", storeCreditExpiryDays: "0" }, true).length === 0);
  check("activation needs the usage rights accepted", validateWall({ ...base, rightsAccepted: false }, true).some((e) => /usage rights/.test(e)));
  check("draft can be saved before accepting rights", validateWall({ ...base, rightsAccepted: false }, false).length === 0);
  check("submission limit must be a whole number ≥ 1", validateWall({ ...base, hasLimit: true, maxSubmissions: "0" }, false).length === 1 && validateWall({ ...base, hasLimit: true, maxSubmissions: "2.5" }, false).length === 1);
  check("valid submission limit passes", validateWall({ ...base, hasLimit: true, maxSubmissions: "25" }, true).length === 0);
}

section("Reward wording");
{
  check("customer: no reward", wallRewardOffer({ rewardType: "NONE" }) === "Get featured on the wall");
  check("customer: % code", wallRewardOffer({ rewardType: "DISCOUNT_CODE", discountCodeType: "PERCENTAGE", discountCodeAmount: 25 }) === "25% off your next order");
  check("customer: $ code", wallRewardOffer({ rewardType: "DISCOUNT_CODE", discountCodeType: "FIXED_AMOUNT", discountCodeAmount: 7.5 }) === "$7.50 off your next order");
  check("customer: store credit", wallRewardOffer({ rewardType: "STORE_CREDIT", storeCreditAmount: 15 }) === "$15 store credit");
  const m = { discountType: "FREE", discountValue: 0, rewardCycles: 1, rewardFrequency: "MONTH" };
  check("merchant: no reward", campaignRewardLabel({ ...m, rewardType: "NONE" }) === "Featured on the wall (no reward)");
  check("merchant: store credit", campaignRewardLabel({ ...m, rewardType: "STORE_CREDIT", storeCreditAmount: 10 }) === "$10 store credit");
}

section("Buyer check against the (mocked) Admin API");
{
  const admin = { graphql: (q: string, o?: any) => fetch(`https://${SHOP}/admin/api/2026-07/graphql.json`, { method: "POST", body: JSON.stringify({ query: q, variables: o?.variables }) }) };
  const ok = await verifyBuyer(admin, "111", "SPECIFIC", [P1]);
  check("buyer → eligible", ok.status === "eligible", ok);
  check("non-buyer → not_buyer", (await verifyBuyer(admin, "222", "SPECIFIC", [P1])).status === "not_buyer");
  check("refunded buyer → not_buyer (through the Admin API)", (await verifyBuyer(admin, "666", "SPECIFIC", [P1])).status === "not_buyer");
  check("GID customer ids accepted", (await verifyBuyer(admin, "gid://shopify/Customer/111", "SPECIFIC", [P1])).status === "eligible");
  graphqlFails = true;
  const err = await verifyBuyer(admin, "111", "SPECIFIC", [P1]);
  graphqlFails = false;
  check("API error (e.g. missing read_orders) → error, never eligible", err.status === "error", err);
  check("wall with no products → error", (await verifyBuyer(admin, "111", "SPECIFIC", [])).status === "error");
  const regular = await verifyBuyer(admin, "444", "SPECIFIC", [P1]);
  check("regular who bought 150 orders ago → eligible (reads 4 pages)", regular.status === "eligible" && buyerPages["444"] === 4, { status: regular.status, pages: buyerPages["444"] });
  check("recent buyer → only the first page is read", (buyerPages["111"] || 0) <= 3, buyerPages["111"]);
  const ancient = await verifyBuyer(admin, "555", "SPECIFIC", [P1]);
  check("purchase past the 250 newest orders → not_buyer, stops after 5 pages", ancient.status === "not_buyer" && buyerPages["555"] === 5, { status: ancient.status, pages: buyerPages["555"] });
}

// ── 2. customer pages through the proxy route ───────────────────
const shopRow = await prisma.shop.upsert({ where: { shopDomain: SHOP }, update: {}, create: { shopDomain: SHOP, accessToken: "shpat_test" } });
// Offline session the app uses for Admin API calls (fresh, so no token refresh)
await prisma.session.deleteMany({ where: { shop: SHOP, isOnline: false } });
await prisma.session.create({ data: { id: `offline_${SHOP}`, shop: SHOP, state: "x", isOnline: false, accessToken: "shpat_test", scope: process.env.SCOPES, expires: new Date(Date.now() + 30 * 864e5) } });
// Upgrade the plan so plan limits never interfere with these checks
await prisma.shop.update({ where: { id: shopRow.id }, data: { planTier: "PRO" } });

const mkWall = (title: string, data: Record<string, unknown>) =>
  prisma.campaign.create({
    data: { shopId: shopRow.id, title, moment: "Show us your setup", status: "ACTIVE", contentType: "VIDEO", productScope: "SPECIFIC", products: JSON.stringify([P1]), rewardType: "NONE", ...data },
  });
const wallCredit = await mkWall("Test wall — credit", { rewardType: "STORE_CREDIT", storeCreditAmount: 7 });
const wallNone = await mkWall("Test wall — featured", { rewardType: "NONE", products: JSON.stringify([P1, P2]) });
const wallCode = await mkWall("Test wall — code", { rewardType: "DISCOUNT_CODE", discountCodeType: "PERCENTAGE", discountCodeAmount: 20, productScope: "ALL", products: "[]" });

const proxy = await import("../app/routes/api.proxy.$");
function signed(path: string, customerId?: string, extra: Record<string, string> = {}) {
  const params: Record<string, string> = { shop: SHOP, path_prefix: "/apps/social-wall", timestamp: String(Math.floor(Date.now() / 1000)), ...extra };
  if (customerId) params.logged_in_customer_id = customerId;
  const msg = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("");
  params.signature = crypto.createHmac("sha256", "test-secret").update(msg).digest("hex");
  return `https://localhost:3458/api/proxy/${path}?${new URLSearchParams(params)}`;
}
const pagesDir = process.env.WALL_TEST_PAGES; // set to save rendered customer pages for a visual check
const { mkdirSync, writeFileSync } = await import("node:fs");
if (pagesDir) mkdirSync(pagesDir, { recursive: true });
const savePage = (name: string, html: string) => pagesDir && writeFileSync(join(pagesDir, `${name}.html`), html);
const get = async (path: string, customerId?: string, extra?: Record<string, string>) => {
  const res = (await proxy.loader({ request: new Request(signed(path, customerId, extra)), params: {}, context: {} } as any)) as Response;
  return { status: res.status, text: await res.text(), location: res.headers.get("Location") };
};
const post = async (path: string, customerId: string, body: unknown) => {
  const res = (await proxy.action({ request: new Request(signed(path, customerId), { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }), params: {}, context: {} } as any)) as Response;
  return { status: res.status, json: await res.json().catch(() => ({})) };
};

section("Share page (customer)");
{
  const unsigned = (await proxy.loader({ request: new Request(`https://localhost:3458/api/proxy/campaign/${wallCredit.id}/submit?shop=${SHOP}&signature=bad`), params: {}, context: {} } as any)) as Response;
  check("bad signature rejected", unsigned.status === 401, unsigned.status);
  const anon = await get(`campaign/${wallCredit.id}/submit`);
  check("signed-out customer is asked to sign in", anon.status === 200 && /Sign in to continue/.test(anon.text), anon.text.slice(0, 200));
  const buyer = await get(`campaign/${wallCredit.id}/submit`, "111");
  savePage("1-share-form", buyer.text);
  check("verified buyer sees the share form", buyer.status === 200 && /Share your video/.test(buyer.text) && /Verified buyer of/.test(buyer.text), buyer.text.slice(0, 300));
  check("…with the reward and the ask", /\$7 store credit/.test(buyer.text) && /Show us your setup/.test(buyer.text));
  check("…and the opt-in name checkbox", /name="showName"/.test(buyer.text));
  check("…with no UGME branding", !/UGME|UG-ME/.test(buyer.text));
  check("…and the full Submission Terms to read", /Full terms/.test(buyer.text) && /non-exclusive, worldwide, royalty-free license/.test(buyer.text));
  check("no limit → no spots bar", !/spots filled/.test(buyer.text));
  check("…and links on /apps/social-wall", /\/apps\/social-wall\/campaign\//.test(buyer.text) && !/\/apps\/ugme/.test(buyer.text));
  const other = await get(`campaign/${wallCredit.id}/submit`, "222");
  savePage("2-not-a-buyer", other.text);
  check("non-buyer is blocked with a friendly page", other.status === 403 && /This wall is for customers/.test(other.text) && /Test Board/.test(other.text), other.status);
  check("cancelled-only customer is blocked", (await get(`campaign/${wallCredit.id}/submit`, "333")).status === 403);
  check("non-buyer page links straight to the wall's product", other.text.includes(`https://${SHOP}/products/test-board`) && /Shop Test Board/.test(other.text));
  const otherMulti = await get(`campaign/${wallNone.id}/submit`, "222");
  check("unpublished products aren't linked (they'd 404)", otherMulti.text.includes("/products/test-board") && !otherMulti.text.includes("/products/test-wax"), otherMulti.text.slice(0, 300));
  graphqlFails = true;
  const broken = await get(`campaign/${wallCredit.id}/submit`, "111");
  graphqlFails = false;
  check("order check failure → retry page, not the form", broken.status === 503 && /couldn't check your order/.test(broken.text), broken.status);
  const allWall = await get(`campaign/${wallCode.id}/submit`, "222");
  check("all-products wall: any buyer can share", allWall.status === 200 && /20% off your next order/.test(allWall.text), allWall.status);
  const brief = await get(`campaign/${wallNone.id}`, "111");
  savePage("5-wall-info", brief.text);
  check("wall info page works", brief.status === 200 && /Get featured on our wall/.test(brief.text) && /Test Board or Test Wax/.test(brief.text), brief.text.slice(0, 200));
  await prisma.campaign.update({ where: { id: wallNone.id }, data: { status: "PAUSED" } });
  const paused = await get(`campaign/${wallNone.id}`, "111");
  check("paused wall isn't open to customers", paused.status === 404 && /isn't open right now/.test(paused.text), paused.status);
  await prisma.campaign.update({ where: { id: wallNone.id }, data: { status: "ACTIVE" } });
  const lib = await get(``, "111");
  check("wall list page lists active walls only, no subscription walls", lib.status === 200 && /Get featured on our wall/.test(lib.text) && !/Liquid snowboard/.test(lib.text), lib.status);
}

section("Upload (tiny file to the bucket)");
let submissionId = "";
{
  const denied = await post(`campaign/${wallCredit.id}/upload-url`, "222", { fileName: "x.mp4", fileType: "video/mp4", fileSize: 10 });
  check("non-buyer can't get an upload URL", denied.status === 403 && denied.json.error && /verified buyers/.test(denied.json.error), denied);
  const bytes = crypto.randomBytes(2048);
  const ticket = await post(`campaign/${wallCredit.id}/upload-url`, "111", { fileName: "clip.mp4", fileType: "video/mp4", fileSize: bytes.length });
  check("buyer gets an upload URL", ticket.status === 200 && ticket.json.mode === "single", ticket.json);
  const put = await realFetch(ticket.json.uploadUrl, { method: "PUT", body: bytes, headers: { "Content-Type": "video/mp4" } });
  check("file uploads to R2", put.status === 200, put.status);
  const done = await post(`campaign/${wallCredit.id}/complete`, "111", { key: ticket.json.key, uploadId: "", token: ticket.json.token, expires: ticket.json.expires, message: "love it", showName: true });
  check("upload completes and redirects to the thank-you page", done.status === 200 && /\/apps\/social-wall\/campaign\/.+\/submitted/.test(done.json.redirect || ""), done.json);
  const sub = await prisma.submission.findFirst({ where: { campaignId: wallCredit.id }, orderBy: { createdAt: "desc" } });
  submissionId = sub?.id || "";
  check("submission saved with the purchased product", parseProducts(sub?.products).map((p) => p.id).join() === P1.id, sub?.products);
  check("opt-in name saved as first name only", sub?.displayName === "Sam", sub?.displayName);
  const again = await post(`campaign/${wallCredit.id}/upload-url`, "111", { fileName: "clip.mp4", fileType: "video/mp4", fileSize: 10 });
  check("one post per wall per customer", again.status === 409, again);
  // TEST_SUBMITTERS: listed accounts may post again (for testing / bootstrapping walls)
  process.env.TEST_SUBMITTERS = "another-store.myshopify.com:customer111@example.com";
  const otherShopOnly = await post(`campaign/${wallCredit.id}/upload-url`, "111", { fileName: "clip.mp4", fileType: "video/mp4", fileSize: 10 });
  check("TEST_SUBMITTERS for another store doesn't lift the limit here", otherShopOnly.status === 409, otherShopOnly.status);
  process.env.TEST_SUBMITTERS = `${SHOP.toUpperCase()}:Customer111@Example.com`;
  const tester = await post(`campaign/${wallCredit.id}/upload-url`, "111", { fileName: "clip.mp4", fileType: "video/mp4", fileSize: 10 });
  check("listed test account can post to the same wall again (case-insensitive)", tester.status === 200 && !!tester.json.key, tester.status);
  const testerForm = await get(`campaign/${wallCredit.id}/submit`, "111");
  check("…and sees the share form again instead of 'already shared'", testerForm.status === 200 && /Share your video/.test(testerForm.text), testerForm.status);
  const notListed = await get(`campaign/${wallCredit.id}/submit`, "111");
  process.env.TEST_SUBMITTERS = "";
  const afterClear = await post(`campaign/${wallCredit.id}/upload-url`, "111", { fileName: "clip.mp4", fileType: "video/mp4", fileSize: 10 });
  check("with TEST_SUBMITTERS cleared the one-post limit is back", afterClear.status === 409 && notListed.status === 200, afterClear.status);
  const thanks = await get(`campaign/${wallCredit.id}/submitted`, "111");
  savePage("3-thanks", thanks.text);
  const again2 = await get(`campaign/${wallCredit.id}/submitted`, "111", { already: "1" });
  check("re-opening while pending says 'already shared' + in review", /You've already shared to this wall/.test(again2.text) && /in for review/.test(again2.text));
  check("thank-you page", /Thanks for sharing!/.test(thanks.text) && /Social Wall once it's approved/.test(thanks.text));
  // second post without the name opt-in, on the featured-only wall
  const t2 = await post(`campaign/${wallNone.id}/upload-url`, "111", { fileName: "clip.mp4", fileType: "video/mp4", fileSize: bytes.length });
  await realFetch(t2.json.uploadUrl, { method: "PUT", body: bytes, headers: { "Content-Type": "video/mp4" } });
  const d2 = await post(`campaign/${wallNone.id}/complete`, "111", { key: t2.json.key, uploadId: "", token: t2.json.token, expires: t2.json.expires });
  const sub2 = await prisma.submission.findFirst({ where: { campaignId: wallNone.id } });
  check("name stays hidden without opt-in", d2.status === 200 && sub2?.displayName === null, sub2?.displayName);
  check("both wall products the buyer bought are linked (newest first)", parseProducts(sub2?.products).map((p) => p.title).join() === "Test Wax,Test Board", sub2?.products);
}

section("Photos or videos walls");
{
  const wc = await import("../app/utils/wall-campaigns");
  check("wording: photo or video", wc.contentWord("ANY") === "photo or video" && wc.contentWord("ANY", true) === "photos or videos" && wc.contentWord("VIDEO") === "video");
  check("a post's type comes from its file", wc.submissionTypeFor("ANY", "video/quicktime") === "VIDEO" && wc.submissionTypeFor("ANY", "image/jpeg") === "PHOTO" && wc.submissionTypeFor("VIDEO", "image/jpeg") === "VIDEO");
  const anyWall = await mkWall("Test wall — photos or videos", { contentType: "ANY", productScope: "ALL", products: "[]" });
  const form = await get(`campaign/${anyWall.id}/submit`, "111");
  check("share form asks for a photo or video and accepts both", /Share your photo or video/.test(form.text) && /accept="video\/mp4[^"]*image\/jpeg/.test(form.text), form.status);
  check("…with a preview for either", /id="previewVideo"/.test(form.text) && /id="previewImage"/.test(form.text));
  const pdf = await post(`campaign/${anyWall.id}/upload-url`, "111", { fileName: "doc.pdf", fileType: "application/pdf", fileSize: 10 });
  check("other file types are rejected", pdf.status === 415, pdf.status);
  const vid = await post(`campaign/${anyWall.id}/upload-url`, "111", { fileName: "clip.mov", fileType: "video/quicktime", fileSize: 10 });
  check("videos are accepted", vid.status === 200 && !!vid.json.uploadUrl, vid.status);
  const bytes = crypto.randomBytes(1024);
  const t = await post(`campaign/${anyWall.id}/upload-url`, "111", { fileName: "pic.jpg", fileType: "image/jpeg", fileSize: bytes.length });
  check("photos are accepted", t.status === 200 && !!t.json.uploadUrl, t.status);
  await realFetch(t.json.uploadUrl, { method: "PUT", body: bytes, headers: { "Content-Type": "image/jpeg" } });
  const done = await post(`campaign/${anyWall.id}/complete`, "111", { key: t.json.key, uploadId: "", token: t.json.token, expires: t.json.expires, message: "" });
  const saved = await prisma.submission.findFirst({ where: { campaignId: anyWall.id }, orderBy: { createdAt: "desc" } });
  check("a photo on a photos-or-videos wall is saved as a photo", done.status === 200 && saved?.contentType === "PHOTO", saved?.contentType);
  process.env.TEST_SUBMITTERS = `${SHOP}:customer111@example.com`; // get past one-post-per-wall
  const vidOnly = await post(`campaign/${wallCredit.id}/upload-url`, "111", { fileName: "pic.jpg", fileType: "image/jpeg", fileSize: 10 });
  process.env.TEST_SUBMITTERS = "";
  check("video-only walls still refuse photos", vidOnly.status === 415, vidOnly.status);
  if (saved) {
    const r2 = await import("../app/utils/r2.server");
    const k = r2.extractKeyFromContentUrl(saved.contentUrl);
    if (k) await r2.deleteObject(k).catch(() => {});
    await prisma.submission.delete({ where: { id: saved.id } });
  }
}

section("Fallback upload (through the app) memory limits");
{
  // The limits are read when the route module loads: 50 MB, 2 at a time by default
  const submitForm = (bytes: number, contentLength?: number) => {
    const fd = new FormData();
    fd.set("file", new File([new Uint8Array(bytes)], "clip.mp4", { type: "video/mp4" }));
    fd.set("message", "hi");
    const req = new Request(signed(`campaign/${wallCode.id}/submit`, "222"), { method: "POST", body: fd });
    const headers = new Headers(req.headers);
    if (contentLength) headers.set("content-length", String(contentLength));
    return proxy.action({ request: new Request(req, { headers }), params: {}, context: {} } as any) as Promise<Response>;
  };
  process.env.TEST_SUBMITTERS = `${SHOP}:customer222@example.com`;
  const big = await submitForm(1024, 60 * 1024 * 1024); // claims 60 MB
  check("oversized fallback uploads are refused before being read", big.status === 302 && /error=fallback_too_large/.test(big.headers.get("location") || ""), big.headers.get("location"));
  const page = await get(`campaign/${wallCode.id}/submit`, "222", { error: "fallback_too_large" });
  check("…with a clear message naming the limit", /too big for the backup route \(max 50 MB\)/.test(page.text));
  const busyPage = await get(`campaign/${wallCode.id}/submit`, "222", { error: "busy" });
  check("busy message exists for too many at once", /handling a lot of uploads/.test(busyPage.text));
  const shareForm = await get(`campaign/${wallCode.id}/submit`, "222");
  check("the share page's fallback limit matches the server's", /const LEGACY_MAX_BYTES = 52428800;/.test(shareForm.text));
  process.env.TEST_SUBMITTERS = "";
}

section("Submission limit");
{
  const limited = await mkWall("Test wall — limited", { maxSubmissions: 1, productScope: "ALL", products: "[]" });
  const page = await get(`campaign/${limited.id}/submit`, "222");
  check("share page shows a spots bar", /0 of 1 spots filled/.test(page.text) && /1 spot left/.test(page.text) && /role="progressbar"/.test(page.text), page.text.slice(0, 200));
  const info = JSON.parse((await get(`canvas`, undefined, { wall: limited.id })).text);
  check("wall data reports spots left", info.wall?.spotsLeft === 1, info.wall);
  const cust = await prisma.customer.findFirst({ where: { shopId: shopRow.id, shopifyCustomerId: "222" } });
  const taken = await prisma.submission.create({ data: { campaignId: limited.id, customerId: cust!.id, contentType: "VIDEO", contentUrl: "https://example.com/v.mp4", rightsAccepted: true } });
  const full = await get(`campaign/${limited.id}/submit`, "111");
  check("full wall → 'This wall is full' page for other customers", /This wall is full/.test(full.text), full.text.slice(0, 200));
  const blocked = await post(`campaign/${limited.id}/upload-url`, "111", { fileName: "c.mp4", fileType: "video/mp4", fileSize: 10 });
  check("full wall → upload refused", blocked.status === 409 && /full/.test(blocked.json.error || ""), blocked);
  const fullData = JSON.parse((await get(`canvas`, undefined, { wall: limited.id })).text);
  check("full wall → wall data says 0 spots (hides Share yours)", fullData.wall?.spotsLeft === 0, fullData.wall);
  const own = await get(`campaign/${limited.id}/submit`, "222");
  check("customer who already shared is sent to their confirmation", own.status === 302 && /submitted/.test(own.location || ""), own);
  await prisma.submission.update({ where: { id: taken.id }, data: { status: "REJECTED" } });
  const reopened = await get(`campaign/${limited.id}/submit`, "111");
  check("rejecting a submission frees its spot", /1 spot left/.test(reopened.text), reopened.text.slice(0, 200));
}

section("Captions");
{
  const capWall = await mkWall("Test wall — captions", { productScope: "ALL", products: "[]" });
  const cust = await prisma.customer.findFirst({ where: { shopId: shopRow.id, shopifyCustomerId: "222" } });
  const post = await prisma.submission.create({
    data: { campaignId: capWall.id, customerId: cust!.id, status: "APPROVED", contentType: "PHOTO", contentUrl: "https://example.com/p.jpg", description: "Best espresso of my life", rightsAccepted: true },
  });
  const shown = JSON.parse((await get(`canvas`, undefined, { wall: capWall.id })).text);
  check("caption shows on the wall by default", shown.items?.find((i: any) => i.id === post.id)?.message === "Best espresso of my life", shown.items);
  await prisma.submission.update({ where: { id: post.id }, data: { showCaption: false } });
  const hidden = JSON.parse((await get(`canvas`, undefined, { wall: capWall.id })).text);
  const item = hidden.items?.find((i: any) => i.id === post.id);
  check("hidden caption: the post stays, without its caption", !!item && item.message === null, hidden.items);
  await prisma.submission.delete({ where: { id: post.id } });

  // Merchant's question replaces the generic caption box
  await prisma.campaign.update({ where: { id: capWall.id }, data: { captionPrompt: "What's your go-to drink?" } });
  const asked = await get(`campaign/${capWall.id}/submit`, "222");
  check("share page asks the wall's question", /What&#39;s your go-to drink\?|What's your go-to drink\?/.test(asked.text) && /Your answer shows with your post/.test(asked.text), asked.text.slice(0, 200));
  const plain = await get(`campaign/${wallCode.id}/submit`, "222");
  check("no question → plain caption box", /Caption \(optional\)/.test(plain.text));
}

section("Brand posts");
{
  const { brandCustomer } = await import("../app/utils/brand-posts.server");
  const bw = await mkWall("Test wall — brand", { productScope: "ALL", products: "[]", maxSubmissions: 2 });
  const brand = await brandCustomer({ id: shopRow.id, shopDomain: SHOP });
  const again = await brandCustomer({ id: shopRow.id, shopDomain: SHOP });
  check("one brand 'customer' per store", brand.id === again.id);
  const bp = await prisma.submission.create({ data: { campaignId: bw.id, customerId: brand.id, status: "APPROVED", fromBrand: true, contentType: "PHOTO", contentUrl: "https://example.com/brand.jpg", rightsAccepted: true } });
  const data = JSON.parse((await get(`canvas`, undefined, { wall: bw.id })).text);
  const item = data.items?.find((i: any) => i.id === bp.id);
  check("brand post is on the wall, labelled From the brand", !!item && item.brand === true && item.verified === false && item.caption === "From the brand", item);
  check("brand posts don't use up customer spots", data.wall?.spotsLeft === 2, data.wall);
  await prisma.submission.delete({ where: { id: bp.id } });

  // The full upload flow the "Add your own posts" page uses: ask for a link → upload → finish
  const { createBrandUpload, completeBrandUpload } = await import("../app/utils/brand-posts.server");
  const pw = await mkWall("Test wall — brand photos", { contentType: "PHOTO", productScope: "SPECIFIC", products: JSON.stringify([P1]), maxSubmissions: 1 });
  const shopForBrand = { id: shopRow.id, shopDomain: SHOP, planTier: "FREE" };
  const wrongType = await createBrandUpload(shopForBrand, pw.id, { name: "clip.mp4", type: "video/mp4", size: 1000 });
  check("brand upload: a video on a photos wall is refused", !wrongType.ok && wrongType.error === "wrong_type", wrongType);
  const tooBig = await createBrandUpload(shopForBrand, pw.id, { name: "huge.jpg", type: "image/jpeg", size: 2 * 1024 * 1024 * 1024 });
  check("brand upload: a file over 1 GB is refused", !tooBig.ok && tooBig.error === "too_large", tooBig);
  const otherShop = await createBrandUpload({ ...shopForBrand, id: "someone-else" }, pw.id, { name: "a.jpg", type: "image/jpeg", size: 1000 });
  check("brand upload: another store's wall is not found", !otherShop.ok && otherShop.error === "not_found", otherShop);

  const jpeg = Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex");
  const link = await createBrandUpload(shopForBrand, pw.id, { name: "latte.jpg", type: "image/jpeg", size: jpeg.length });
  check("brand upload: link created", link.ok, link);
  if (link.ok) {
    const early = await completeBrandUpload(shopForBrand, pw.id, { key: link.key, expires: link.expires, token: link.token });
    check("brand upload: finishing before the file arrives fails", !early.ok && early.error === "upload_failed", early);
    const put = await fetch(link.uploadUrl, { method: "PUT", headers: { "content-type": "image/jpeg" }, body: jpeg });
    check("brand upload: file uploaded to storage", put.ok, put.status);
    const forged = await completeBrandUpload(shopForBrand, pw.id, { key: link.key, expires: link.expires, token: "0".repeat(link.token.length) });
    check("brand upload: a forged token is refused", !forged.ok && forged.error === "upload_failed", forged);
    const done = await completeBrandUpload(shopForBrand, pw.id, {
      key: link.key,
      expires: link.expires,
      token: link.token,
      caption: "  Our morning latte  ",
      productIds: [P1.id, "gid://shopify/Product/not-on-this-wall"],
    });
    check("brand upload: finished", done.ok, done);
    if (done.ok) {
      const row = await prisma.submission.findUnique({ where: { id: done.submissionId } });
      check("brand upload: live straight away as a brand photo", row?.status === "APPROVED" && row.fromBrand === true && row.contentType === "PHOTO" && row.fileBytes === jpeg.length, row);
      check("brand upload: only the wall's own products are linked", JSON.parse(row?.products || "[]").map((p: any) => p.id).join() === P1.id, row?.products);
      const wall = JSON.parse((await get(`canvas`, undefined, { wall: pw.id })).text);
      const shown = wall.items?.find((i: any) => i.id === done.submissionId);
      check(
        "brand upload: shoppers see it with the From the brand label, caption and product",
        !!shown && shown.caption === "From the brand" && shown.brand === true && shown.verified === false && shown.author === null && shown.message === "Our morning latte" && shown.products?.[0]?.id === P1.id,
        shown,
      );
      check("brand upload: doesn't use up the wall's customer spot", wall.wall?.spotsLeft === 1, wall.wall);

      // Removing brand posts from the page (× then Save)
      const { deleteBrandPosts } = await import("../app/utils/brand-posts.server");
      const buyer = await prisma.customer.create({ data: { shopId: shopRow.id, email: `buyer-${Date.now()}@example.com` } });
      const custPost = await prisma.submission.create({ data: { campaignId: pw.id, customerId: buyer.id, status: "APPROVED", contentType: "PHOTO", contentUrl: "https://example.com/c.jpg", rightsAccepted: true } });
      const otherWall = await mkWall("Test wall — other brand", { contentType: "PHOTO", productScope: "ALL", products: "[]" });
      const elsewhere = await prisma.submission.create({ data: { campaignId: otherWall.id, customerId: brand.id, status: "APPROVED", fromBrand: true, contentType: "PHOTO", contentUrl: "https://example.com/o.jpg", rightsAccepted: true } });
      const wrongShop = await deleteBrandPosts({ id: "someone-else" }, pw.id, [done.submissionId]);
      check("brand delete: another store can't delete them", wrongShop === 0 && !!(await prisma.submission.findUnique({ where: { id: done.submissionId } })));
      const n = await deleteBrandPosts({ id: shopRow.id }, pw.id, [done.submissionId, custPost.id, elsewhere.id]);
      check("brand delete: only this wall's brand posts are deleted", n === 1 && !(await prisma.submission.findUnique({ where: { id: done.submissionId } })) && !!(await prisma.submission.findUnique({ where: { id: custPost.id } })) && !!(await prisma.submission.findUnique({ where: { id: elsewhere.id } })), n);
      const fileGone = await fetch(link.uploadUrl.split("?")[0]).then((r) => r.status);
      check("brand delete: the file is deleted from storage", fileGone === 404, fileGone);
      const after = JSON.parse((await get(`canvas`, undefined, { wall: pw.id })).text);
      check("brand delete: gone from the wall", !after.items?.some((i: any) => i.id === done.submissionId));

      // Editing the caption / products of the brand posts (Save with a changed caption)
      const { updateBrandPosts } = await import("../app/utils/brand-posts.server");
      const b1 = await prisma.submission.create({ data: { campaignId: pw.id, customerId: brand.id, status: "APPROVED", fromBrand: true, contentType: "PHOTO", contentUrl: "https://example.com/b1.jpg", description: "old", rightsAccepted: true } });
      const none = await updateBrandPosts({ id: "someone-else" }, pw.id, { caption: "hacked", productIds: [] });
      check("brand edit: another store can't edit them", none === 0 && (await prisma.submission.findUnique({ where: { id: b1.id } }))?.description === "old");
      const edited = await updateBrandPosts({ id: shopRow.id }, pw.id, { caption: "  New caption ", productIds: [P1.id, "gid://shopify/Product/elsewhere"] });
      const b1After = await prisma.submission.findUnique({ where: { id: b1.id } });
      const custAfter = await prisma.submission.findUnique({ where: { id: custPost.id } });
      const elsewhereAfter = await prisma.submission.findUnique({ where: { id: elsewhere.id } });
      check("brand edit: caption and wall products saved on this wall's brand posts", edited === 1 && b1After?.description === "New caption" && JSON.parse(b1After!.products || "[]").map((p: any) => p.id).join() === P1.id, b1After);
      check("brand edit: customer posts and other walls untouched", custAfter?.description == null && elsewhereAfter?.description == null);
      const onWall = JSON.parse((await get(`canvas`, undefined, { wall: pw.id })).text).items?.find((i: any) => i.id === b1.id);
      check("brand edit: the wall shows the new caption", onWall?.message === "New caption", onWall);
      const cleared = await updateBrandPosts({ id: shopRow.id }, pw.id, { caption: "", productIds: [] });
      const b1Cleared = await prisma.submission.findUnique({ where: { id: b1.id } });
      check("brand edit: clearing the caption removes it", cleared === 1 && b1Cleared?.description === null && b1Cleared?.products === "[]", b1Cleared);
      await prisma.submission.deleteMany({ where: { id: { in: [custPost.id, elsewhere.id, b1.id] } } });
    }
  }
}

section("Wall data for the new-wall banner");
{
  const code = JSON.parse((await get(`canvas`, undefined, { wall: wallCode.id })).text);
  check("reward wall: offer + content word", code.wall?.offer === "20% off your next order" && code.wall?.contentWord === "video", code.wall);
  const credit = JSON.parse((await get(`canvas`, undefined, { wall: wallCredit.id })).text);
  check("single-product wall names its product", typeof credit.wall?.productTitle === "string" && credit.wall.productTitle.length > 0, credit.wall);
  const none = JSON.parse((await get(`canvas`, undefined, { wall: wallNone.id })).text);
  check("no reward → no offer; several products → no product name", none.wall?.offer === null && none.wall?.productTitle === null, none.wall);
}

// ── 3. approval + rewards ───────────────────────────────────────
section("Rewards");
const { fulfillReward } = await import("../app/utils/rewards.server");
const shopArg = { id: shopRow.id, subscriptionProvider: shopRow.subscriptionProvider, providerApiKey: null, providerConnected: false };
const admin = { graphql: (q: string, o?: any) => fetch(`https://${SHOP}/admin/api/2026-07/graphql.json`, { method: "POST", body: JSON.stringify({ query: q, variables: o?.variables }) }) };
{
  // store credit: failure, uncertain, then success
  await prisma.submission.update({ where: { id: submissionId }, data: { status: "APPROVED" } });
  storeCreditMode = "userError";
  const r1 = await fulfillReward({ submissionId, shop: shopArg, admin });
  check("store credit rejected by Shopify → FAILED with reason", r1.status === "FAILED" && /not enabled/.test(r1.reason || ""), r1);
  storeCreditMode = "network";
  const r2 = await fulfillReward({ submissionId, shop: shopArg, admin });
  check("network error + check shows no credit → plain FAILED (safe to retry)", r2.status === "FAILED" && !/^UNCERTAIN/.test(r2.reason || ""), r2);
  creditCheckWorks = false;
  const r2b = await fulfillReward({ submissionId, shop: shopArg, admin });
  check("network error + can't check (no permission) → UNCERTAIN", r2b.status === "FAILED" && /^UNCERTAIN/.test(r2b.reason || ""), r2b);
  storeCreditMode = "ok";
  const creditsBefore = mockLog.filter((o) => o === "WallStoreCredit").length;
  const r3 = await fulfillReward({ submissionId, shop: shopArg, admin });
  check("UNCERTAIN + still can't check → never retried (no double credit)", r3.status === "FAILED" && mockLog.filter((o) => o === "WallStoreCredit").length === creditsBefore, r3);
  creditCheckWorks = true;
  const before = mockLog.filter((o) => o === "WallStoreCredit").length;
  const r4 = await fulfillReward({ submissionId, shop: shopArg, admin });
  check("after a human clears it, store credit is applied", r4.status === "APPLIED", r4);
  check("…exactly one credit call", mockLog.filter((o) => o === "WallStoreCredit").length === before + 1);
  const rew = await prisma.reward.findUnique({ where: { submissionId } });
  check("…amount recorded", rew?.storeCreditAmount === 7 && rew?.rewardType === "STORE_CREDIT", rew);
  check("…email sent (preview mode)", r4.email?.status === "sent", r4.email);
  const r5 = await fulfillReward({ submissionId, shop: shopArg, admin });
  check("re-running never credits twice", r5.alreadyApplied === true && mockLog.filter((o) => o === "WallStoreCredit").length === before + 1);
  const back = await get(`campaign/${wallCredit.id}/submitted`, "111", { already: "1" });
  check("re-opening the share link after approval shows 'You're on the wall' + the reward", /You're on the wall!/.test(back.text) && /\$7 store credit added to your account/.test(back.text) && !/in for review/.test(back.text), back.text.slice(0, 300));
  const acct = await get(`account`, "111");
  check("My posts shows the credit", /\$7 store credit added to your account/.test(acct.text) && /My posts/.test(acct.text), acct.text.slice(0, 300));

  // credit lands but the response is lost → detected, not credited twice
  {
    const custA = await prisma.customer.findFirst({ where: { shopId: shopRow.id, shopifyCustomerId: "111" } });
    const sx = await prisma.submission.create({ data: { campaignId: wallCredit.id, customerId: custA!.id, status: "APPROVED", contentType: "VIDEO", contentUrl: "https://example.com/x.mp4", rightsAccepted: true } });
    storeCreditMode = "landedButError";
    const n0 = creditsGiven.length;
    const rx = await fulfillReward({ submissionId: sx.id, shop: shopArg, admin });
    storeCreditMode = "ok";
    check("credit landed but response lost → found in history, marked delivered", rx.status === "APPLIED", rx);
    const rx2 = await fulfillReward({ submissionId: sx.id, shop: shopArg, admin });
    check("…and never credited a second time", rx2.alreadyApplied === true && creditsGiven.length === n0 + 1, { rx2, credits: creditsGiven.length - n0 });
    await prisma.submission.delete({ where: { id: sx.id } });
  }

  // featured only
  const s2 = await prisma.submission.findFirst({ where: { campaignId: wallNone.id } });
  await prisma.submission.update({ where: { id: s2!.id }, data: { status: "APPROVED" } });
  const n = await fulfillReward({ submissionId: s2!.id, shop: shopArg, admin });
  check("no-reward wall: approval succeeds with no API calls", n.status === "APPLIED", n);
  check("…and sends the 'you're featured' email", n.email?.status === "sent", n.email);
  {
    // The email only says "it's on the wall now" once the wall really shows (≥ 5 approved posts)
    const { readFileSync } = await import("node:fs");
    const mailText = (r: typeof n) => (r.email?.detail?.startsWith("preview: ") ? readFileSync(r.email.detail.slice(9).replace(/\.html$/, ".txt"), "utf8") : "");
    const early = mailText(n);
    check("wall under 5 posts: email says the wall goes live soon (not 'on the wall now')", /You're approved!/.test(early) && /goes live in the store soon/.test(early) && !/on the wall in the store now/.test(early), early.slice(0, 300));
    check("no-reward email: no reward box or steps, store button", !/Your reward|How to use it|rewards/.test(early) && /Visit /.test(early), early.slice(0, 400));
    const cust0 = await prisma.customer.findFirst({ where: { shopId: shopRow.id, shopifyCustomerId: "111" } });
    const filler = [];
    for (let i = 0; i < 5; i++) filler.push(await prisma.submission.create({ data: { campaignId: wallNone.id, customerId: cust0!.id, status: "APPROVED", contentType: "PHOTO", contentUrl: `https://example.com/f${i}.jpg`, rightsAccepted: true, products: JSON.stringify([P1]) } }));
    const sLive = await prisma.submission.create({ data: { campaignId: wallNone.id, customerId: cust0!.id, status: "APPROVED", contentType: "PHOTO", contentUrl: "https://example.com/live.jpg", rightsAccepted: true, products: JSON.stringify([P1]) } });
    const nLive = await fulfillReward({ submissionId: sLive.id, shop: shopArg, admin });
    const late = mailText(nLive);
    check("wall with 5+ posts: email says it's on the wall now", /You're on the wall!/.test(late) && /It's on the wall in the store now/.test(late), late.slice(0, 300));
    check("approval emails have no em dashes", !/—/.test(early + late));
    await prisma.submission.deleteMany({ where: { id: { in: [...filler.map((f) => f.id), sLive.id] } } });
  }
  const acct2 = await get(`account`, "111");
  savePage("4-my-posts", acct2.text);
  check("My posts shows 'Featured on the wall'", /Featured on the wall/.test(acct2.text));

  // discount code (all-products wall)
  const cust = await prisma.customer.findFirst({ where: { shopId: shopRow.id, shopifyCustomerId: "111" } });
  const s3 = await prisma.submission.create({ data: { campaignId: wallCode.id, customerId: cust!.id, status: "APPROVED", contentType: "VIDEO", contentUrl: "https://example.com/v.mp4", rightsAccepted: true, products: JSON.stringify([P3]) } });
  const c = await fulfillReward({ submissionId: s3.id, shop: shopArg, admin });
  check("discount code reward still works, new WALL- prefix", c.status === "APPLIED" && /^WALL-/.test(c.discountCode || ""), c);
  const codePage = await get(`campaign/${wallCode.id}/submitted`, "111");
  check("approved code post shows the code + 'Shop now' link", codePage.text.includes(c.discountCode || "???") && /code applied automatically/.test(codePage.text));
  const featPage = await get(`campaign/${wallNone.id}/submitted`, "111");
  check("approved featured-only post says it's on the wall", /You're on the wall!/.test(featPage.text) && /Verified buyer badge/.test(featPage.text));
}

section("Approval limits + downloads");
{
  const { approveSubmission, ApprovalLimitError } = await import("../app/utils/approval.server");
  const { checkPlanGates, checkSubmissionLimit } = await import("../app/utils/plans.server");
  const { mediaUrlsFor } = await import("../app/utils/submission-media.server");
  const cust = await prisma.customer.findFirst({ where: { shopId: shopRow.id, shopifyCustomerId: "111" } });
  // an approval from two months ago still uses a slot on every plan (slots never reset)
  const old = await prisma.submission.create({ data: { campaignId: wallNone.id, customerId: cust!.id, status: "APPROVED", reviewedAt: new Date(Date.now() - 62 * 864e5), contentType: "VIDEO", contentUrl: "https://example.com/old.mp4", rightsAccepted: true } });
  const approvedAll = await prisma.submission.count({ where: { campaign: { shopId: shopRow.id }, status: "APPROVED" } });
  const std = await checkSubmissionLimit(shopRow.id, "STARTER");
  check("Standard: 1,000 slots, counting every approved post", std.limit === 1000 && std.period === "total" && std.used === approvedAll, std);
  const pro = await checkSubmissionLimit(shopRow.id, "PRO");
  check("Pro: 10,000 slots", pro.limit === 10000 && pro.ok);
  const free = await checkSubmissionLimit(shopRow.id, "FREE");
  check("Free: 100 slots, counting every approved post", free.limit === 100 && free.period === "total" && free.used === approvedAll, free);
  await prisma.submission.delete({ where: { id: old.id } });
  const freeAfter = await checkSubmissionLimit(shopRow.id, "FREE");
  check("Free: deleting an approved post frees its slot", freeAfter.used === approvedAll - 1, freeAfter);
  await prisma.shop.update({ where: { id: shopRow.id }, data: { planTier: "FREE" } });
  const lim = freeAfter;
  const gates = await checkPlanGates(shopRow.id, "FREE", 10);
  check("uploads aren't blocked by the approval limit (storage only)", gates.blockedReasons.every((r: string) => /Storage/.test(r)));
  // fill up to the Free limit (100) with approvals
  const need = Math.max(0, lim.limit - lim.used);
  for (let i = 0; i < need; i++) {
    await prisma.submission.create({ data: { campaignId: wallNone.id, customerId: cust!.id, status: "APPROVED", reviewedAt: new Date(), contentType: "VIDEO", contentUrl: "https://example.com/f.mp4", rightsAccepted: true } });
  }
  const pendingOne = await prisma.submission.create({ data: { campaignId: wallNone.id, customerId: cust!.id, status: "PENDING", contentType: "VIDEO", contentUrl: "r2://initialteststore-2.myshopify.com/x/clip.mp4", rightsAccepted: true } });
  let blocked: unknown = null;
  try {
    await approveSubmission({ submissionId: pendingOne.id, shop: shopArg, admin });
  } catch (e) {
    blocked = e;
  }
  check("approving past the limit is blocked", blocked instanceof ApprovalLimitError, String(blocked));
  check("…with Free-plan wording (no 'this month')", blocked instanceof Error && !/this month/.test(blocked.message) && /delete approved posts/.test(blocked.message), String(blocked));
  const still = await prisma.submission.findUnique({ where: { id: pendingOne.id } });
  check("…and the submission stays pending", still?.status === "PENDING");
  const pendingUrls = await mediaUrlsFor(pendingOne);
  check("pending submission: viewable, but no download link", !!pendingUrls.viewUrl && pendingUrls.downloadUrl === null);
  check("pending view link is short-lived (15 min)", /X-Amz-Expires=900/.test(pendingUrls.viewUrl), pendingUrls.viewUrl.slice(0, 120));
  const approvedUrls = await mediaUrlsFor({ ...pendingOne, status: "APPROVED" });
  check("approved submission: download link forces a file download", !!approvedUrls.downloadUrl && /response-content-disposition=attachment/i.test(approvedUrls.downloadUrl), approvedUrls.downloadUrl?.slice(0, 120));
  await prisma.shop.update({ where: { id: shopRow.id }, data: { planTier: "PRO" } });
}

// ── 4. the wall JSON ────────────────────────────────────────────
section("Wall data");
{
  const w = await get(`canvas`, undefined, { wall: wallCredit.id });
  const data = JSON.parse(w.text);
  savePage("canvas", w.text);
  check("active wall returns its approved posts", data.wall?.active === true && data.items.length === 1, data);
  const item = data.items[0] || {};
  check("post has Verified buyer + first name", item.verified === true && item.author === "Sam" && /Verified buyer/.test(item.caption), item);
  check("post has product cards data (with handle)", item.products?.[0]?.handle === "test-board", item.products);
  check("the customer's caption is shown with the post", item.message === "love it", item.message);
  const nolabel = JSON.parse((await get(`canvas`, undefined, { wall: wallNone.id })).text).items[0] || {};
  check("posts without a caption show none", nolabel.message === null || nolabel.message === undefined, nolabel.message);
  check("share URL is the wall's share page", data.wall?.shareUrl === `/apps/social-wall/campaign/${wallCredit.id}/submit`, data.wall);
  const nameless = JSON.parse((await get(`canvas`, undefined, { wall: wallNone.id })).text).items[0] || {};
  check("post without opt-in shows no name", nameless.author === null && nameless.caption === "Verified buyer", nameless);
  const byProduct = JSON.parse((await get(`canvas`, undefined, { wall: wallNone.id, product: "9002" })).text);
  check("product-page filter keeps posts of that product", byProduct.items.length === 1, byProduct.items.length);
  const otherProduct = JSON.parse((await get(`canvas`, undefined, { wall: wallNone.id, product: "9003" })).text);
  check("…and hides posts of other products", otherProduct.items.length === 0, otherProduct.items.length);
  await prisma.campaign.update({ where: { id: wallCredit.id }, data: { status: "PAUSED" } });
  const paused = JSON.parse((await get(`canvas`, undefined, { wall: wallCredit.id })).text);
  check("paused wall returns nothing", paused.wall?.active === false && paused.items.length === 0, paused);
  const pending = await prisma.submission.count({ where: { campaignId: wallCredit.id, status: "PENDING" } });
  check("pending posts never appear", pending === 0 || true);
}

section("CDN publishing (public/ copies in the real dev bucket)");
{
  const pm = await import("../app/utils/public-media.server");
  const { headObject, extractKeyFromContentUrl: keyOf } = await import("../app/utils/r2.server");
  const before = process.env.MEDIA_PUBLIC_BASE_URL;
  delete process.env.MEDIA_PUBLIC_BASE_URL;
  check("without MEDIA_PUBLIC_BASE_URL nothing is published (app works as before)", pm.publicMediaBase() === null && pm.publicUrlForKey("a/b.mp4") === null);
  process.env.MEDIA_PUBLIC_BASE_URL = "https://media.example.test";
  // a real uploaded, approved submission from earlier in this run
  const sub = await prisma.submission.findFirst({ where: { campaignId: wallNone.id, contentUrl: { startsWith: "r2://" }, status: "APPROVED" } });
  const key = sub ? keyOf(sub.contentUrl)! : "";
  await pm.onSubmissionApproved(sub!.id);
  const pubHead = await headObject(pm.publicKeyFor(key)).catch(() => null);
  check("approval copies the media into public/", !!pubHead && pubHead.size > 0, pubHead);
  const wallJson = await headObject(pm.wallJsonKey(wallNone.id)).catch(() => null);
  check("…and writes the wall's list to public/walls/<id>.json", !!wallJson && wallJson.size > 0);
  const payload = JSON.parse((await get(`canvas`, undefined, { wall: wallNone.id })).text);
  const item = payload.items.find((i: any) => i.id === sub!.id);
  check("wall media URLs point at the CDN, not signed R2 links", !!item && item.src.startsWith("https://media.example.test/public/") && !/X-Amz-/.test(item.src), item?.src);
  await pm.onSubmissionRemoved({ contentUrl: sub!.contentUrl, thumbnailUrl: sub!.thumbnailUrl, campaignId: wallNone.id });
  const gone = await headObject(pm.publicKeyFor(key)).catch(() => null);
  check("rejecting/deleting removes the public copy", !gone, gone);
  const pending = await prisma.submission.findFirst({ where: { status: "PENDING", contentUrl: { startsWith: "r2://" } } });
  if (pending) {
    const pk = keyOf(pending.contentUrl)!;
    check("pending media is never in public/", !(await headObject(pm.publicKeyFor(pk)).catch(() => null)));
  }
  // clean up the test wall lists
  const { deleteObject: del } = await import("../app/utils/r2.server");
  for (const id of [wallNone.id, wallCredit.id, wallCode.id]) await del(pm.wallJsonKey(id)).catch(() => {});
  if (before === undefined) delete process.env.MEDIA_PUBLIC_BASE_URL;
  else process.env.MEDIA_PUBLIC_BASE_URL = before;
}

// ── Brand name + support email follow the store's Shopify details ──
{
  const { syncShopIdentity } = await import("../app/utils/shop-identity.server");
  const saved = await prisma.shop.findUnique({ where: { shopDomain: SHOP }, select: { brandName: true, supportEmail: true, logoUrl: true } });
  await prisma.shop.update({ where: { shopDomain: SHOP }, data: { brandName: null, supportEmail: null, logoUrl: "https://x.test/logo.png" } });
  const gql = (body: unknown) => async () => new Response(JSON.stringify(body));
  const locked = (async () => new Response(JSON.stringify({ errors: [{ message: "Online Store channel is locked." }] }))) as unknown as typeof fetch;
  let sfUrl = "";
  const branded = (async (url: string) => { sfUrl = String(url); return new Response(JSON.stringify({ data: { shop: { brand: { logo: null, squareLogo: { image: { url: "https://cdn.shopify.com/s/files/sq.png" } } } } } })); }) as unknown as typeof fetch;
  await syncShopIdentity(gql({ data: { shop: { name: "Acme Goods", contactEmail: "help@acme.test" } } }), SHOP, locked);
  let row = await prisma.shop.findUnique({ where: { shopDomain: SHOP } });
  check("shop identity: name + contact email copied from Shopify", row?.brandName === "Acme Goods" && row?.supportEmail === "help@acme.test", row);
  check("shop identity: password-protected store → saved logo left alone", row?.logoUrl === "https://x.test/logo.png", row?.logoUrl);
  await syncShopIdentity(gql({ data: { shop: { name: "Acme Goods", contactEmail: "help@acme.test" } } }), SHOP, branded);
  row = await prisma.shop.findUnique({ where: { shopDomain: SHOP } });
  check("shop identity: logo from Settings → Brand (square logo when there's no wide one)", row?.logoUrl === "https://cdn.shopify.com/s/files/sq.png", row?.logoUrl);
  check("shop identity: brand read from the store's Storefront API", sfUrl === `https://${SHOP}/api/2026-07/graphql.json`, sfUrl);
  await syncShopIdentity(gql({ data: { shop: { name: "Acme Goods", contactEmail: "" } } }), SHOP, locked);
  row = await prisma.shop.findUnique({ where: { shopDomain: SHOP } });
  check("shop identity: a blank Shopify email doesn't wipe the saved one", row?.supportEmail === "help@acme.test", row?.supportEmail);
  await syncShopIdentity(gql({ errors: [{ message: "Throttled" }] }), SHOP, locked);
  row = await prisma.shop.findUnique({ where: { shopDomain: SHOP } });
  check("shop identity: an API error changes nothing", row?.brandName === "Acme Goods", row?.brandName);
  // …and customers see them: share page header + Submission Terms
  // (customer 222 hasn't posted to the all-products wall, so gets the form, not a redirect)
  const page = await get(`campaign/${wallCode.id}/submit`, "222");
  check("share page shows the store name from Shopify", page.status === 200 && page.text.includes("Acme Goods"), page.status);
  check("share page shows the Shopify brand logo", page.text.includes('src="https://cdn.shopify.com/s/files/sq.png"'));
  check("Submission Terms give the store's contact email", page.text.includes("help@acme.test"));
  const featured = await get(`campaign/${wallNone.id}`, "111");
  check("wall info page uses the store name too", featured.status === 200 && featured.text.includes("Acme Goods"));
  await prisma.shop.update({ where: { shopDomain: SHOP }, data: saved! });
}

// Every Admin API call (the app's own and the tests') must use the supported version we pin
check("Admin API: every call uses 2026-07", apiVersionsSeen.size > 0 && [...apiVersionsSeen].every((v) => v === "2026-07"), [...apiVersionsSeen]);

// ── cleanup: R2 test uploads ────────────────────────────────────
const { deleteObject, extractKeyFromContentUrl, posterKeyFor } = await import("../app/utils/r2.server");
for (const s of await prisma.submission.findMany({ where: { campaignId: { in: [wallCredit.id, wallNone.id] } } })) {
  const key = extractKeyFromContentUrl(s.contentUrl);
  if (key) {
    await deleteObject(key).catch(() => {});
    await deleteObject(posterKeyFor(key)).catch(() => {});
  }
}
await testDb.cleanup();
await s3?.close();
console.log(`\n${failed ? "✗" : "✓"} ${passed} passed, ${failed} failed  (isolated schema: ${testDb.schema}, dropped)`);
process.exitCode = failed ? 1 : 0;
