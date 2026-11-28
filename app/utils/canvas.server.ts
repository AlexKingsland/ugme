/**
 * Social Wall (UGME Canvas) — server helpers.
 *
 * 1. getCanvasMedia(): the JSON the storefront canvas loads via the app proxy
 *    (/apps/ugme/canvas?campaigns=id1,id2). Only APPROVED submissions with
 *    rights accepted are ever returned. Media is served from R2 via presigned
 *    GET URLs (CORS must be enabled on the bucket — see scripts/r2-cors.ts).
 *
 * 2. syncCampaignMetaobjects(): mirrors the shop's wall campaigns into an
 *    app-owned metaobject type ($app:ugme_campaign, declared in shopify.app.toml)
 *    so the merchant can pick one in the Social Wall block settings. The entry's
 *    `status` field lets the block render nothing unless the wall is ACTIVE.
 */
import prisma from "../db.server";
import { extractKeyFromContentUrl, getCacheableDownloadUrl } from "./r2.server";
import { MAX_POST_PRODUCTS, parseProducts } from "./wall-campaigns.server";
import { contentWord, hasReward, wallRewardOffer } from "./wall-campaigns";
import { PROXY_BASE } from "./proxy-path";
import { publicUrlForKey, wallJsonUrl } from "./public-media.server";

export const CANVAS_METAOBJECT_TYPE = "$app:ugme_campaign";
// Newest posts a wall shows. The wall only loads the tiles near the viewer, so this
// only sizes the wall's JSON (~350 B a post, gzipped to ~20%).
const MAX_ITEMS = 1000;

export type CanvasProduct = { id: string; title: string; handle: string | null; imageUrl: string | null };

export type CanvasItem = {
  id: string;
  /** Wall campaign id — lets the storefront tag add-to-cart lines for sales attribution */
  wall: string;
  type: "image" | "video";
  src: string;
  thumb: string | null;
  width: number | null;
  height: number | null;
  caption: string | null;
  /** First name ("Sam") when the customer opted in to showing their name */
  author: string | null;
  /** The customer's caption, shown with the post */
  message: string | null;
  /** Customer posts come from verified buyers; brand posts don't */
  verified: boolean;
  /** The merchant's own post ("From the brand") */
  brand?: boolean;
  /** Products this buyer purchased (product cards in the viewer) */
  products: CanvasProduct[];
};

export type CanvasWall = {
  id: string;
  title: string;
  active: boolean;
  /** Customer submit page for the "Get featured" button */
  shareUrl: string;
  /** Spots left under the wall's submission limit (null = no limit). 0 → hide "Get featured". */
  spotsLeft: number | null;
  /** The reward in words ("10% off your next order"); null when posts only get featured */
  offer?: string | null;
  /** "photo" | "video" | "photo or video" */
  contentWord?: string;
  /** The wall's product when it has exactly one (for "Bought <product>?") */
  productTitle?: string | null;
};

async function resolveUrl(url: string | null | undefined): Promise<string | null> {
  if (!url) return null;
  if (url === "r2://pending" || url.includes("placeholder.ugme.app")) return null;
  const key = extractKeyFromContentUrl(url);
  // Public CDN copy (approved media only ever reaches this function)
  if (key) {
    const pub = publicUrlForKey(key);
    if (pub) return pub;
  }
  // Stable-per-window URLs → browsers/CDN cache thumbnails & videos across page views
  if (key) return getCacheableDownloadUrl(key);
  return url.startsWith("http") ? url : null;
}

export async function getCanvasMedia(
  shopId: string,
  campaignIds: string[],
  opts: { productId?: string | null } = {},
): Promise<CanvasItem[]> {
  const ids = campaignIds.map((s) => s.trim()).filter(Boolean).slice(0, 50);

  const submissions = await prisma.submission.findMany({
    where: {
      status: "APPROVED",
      rightsAccepted: true,
      campaign: ids.length
        ? { shopId, id: { in: ids }, status: "ACTIVE" }
        : { shopId, status: "ACTIVE" },
      // "This product only" (product pages): posts linked to that product
      ...(opts.productId ? { products: { contains: `"${opts.productId}"` } } : {}),
    },
    select: {
      id: true,
      campaignId: true,
      contentType: true,
      contentUrl: true,
      thumbnailUrl: true,
      displayName: true,
      products: true,
      description: true,
      showCaption: true,
      fromBrand: true,
    },
    orderBy: { createdAt: "desc" },
    take: MAX_ITEMS,
  });

  const items = await Promise.all(
    submissions.map(async (s): Promise<CanvasItem | null> => {
      const src = await resolveUrl(s.contentUrl);
      if (!src) return null;
      const thumb = await resolveUrl(s.thumbnailUrl);
      const products = parseProducts(s.products).slice(0, MAX_POST_PRODUCTS);
      return {
        id: s.id,
        wall: s.campaignId,
        type: s.contentType === "VIDEO" ? "video" : "image",
        src,
        thumb,
        width: null,
        height: null,
        caption: s.fromBrand ? "From the brand" : s.displayName ? `${s.displayName} · Verified buyer` : "Verified buyer",
        author: s.fromBrand ? null : s.displayName || null,
        message: s.description && s.showCaption ? s.description.slice(0, 300) : null,
        verified: !s.fromBrand,
        brand: s.fromBrand || undefined,
        products,
      };
    }),
  );

  return items.filter((i): i is CanvasItem => i !== null);
}

/** Normalise a product reference from the theme ("123" or a GID) to a GID. */
function productGid(v: string | null): string | null {
  if (!v) return null;
  const t = v.trim();
  if (/^gid:\/\/shopify\/Product\/\d+$/.test(t)) return t;
  if (/^\d+$/.test(t)) return `gid://shopify/Product/${t}`;
  return null;
}

/** Everything one wall shows: its status + approved posts. Also written to public/walls/<id>.json. */
export async function buildWallPayload(shopId: string, wallId: string, opts: { productId?: string | null } = {}) {
  let wall: CanvasWall | null = null;
  const c = await prisma.campaign.findFirst({
    where: { id: wallId, shopId },
    select: {
      id: true, title: true, status: true, maxSubmissions: true, contentType: true, productScope: true, products: true,
      rewardType: true, discountCodeType: true, discountCodeAmount: true, storeCreditAmount: true,
    },
  });
  if (c) {
    // Brand posts don't use up customer spots
    const used = c.maxSubmissions == null ? 0 : await prisma.submission.count({ where: { campaignId: c.id, status: { not: "REJECTED" }, fromBrand: false } });
    wall = {
      id: c.id,
      title: c.title,
      active: c.status === "ACTIVE",
      shareUrl: `${PROXY_BASE}/campaign/${c.id}/submit`,
      spotsLeft: c.maxSubmissions == null ? null : Math.max(0, c.maxSubmissions - used),
      offer: hasReward(c) ? wallRewardOffer(c) : null,
      contentWord: contentWord(c.contentType),
      productTitle: (() => {
        const ps = c.productScope === "ALL" ? [] : parseProducts(c.products);
        return ps.length === 1 ? ps[0].title : null;
      })(),
    };
  }
  const items = wall?.active ? await getCanvasMedia(shopId, [wallId], opts) : [];
  return { wall, items, generatedAt: new Date().toISOString() };
}

// The /canvas endpoint is the fallback when a wall's CDN copy can't be read. Under load
// (many shoppers at once) the same JSON is built over and over — keep it for a few seconds.
const CANVAS_CACHE_MS = Number(process.env.CANVAS_CACHE_MS ?? 20_000); // tests set 0
const canvasCache = new Map<string, { body: string; at: number; walls: string[] }>();

/** Drop cached /canvas responses for a wall (after approvals, removals, edits). */
export function invalidateCanvasCache(campaignId?: string | null) {
  for (const [k, v] of canvasCache) if (!campaignId || v.walls.includes(campaignId) || !v.walls.length) canvasCache.delete(k);
}

export async function canvasJsonResponse(shopId: string, url: URL): Promise<Response> {
  // New: one wall campaign per block (?wall=<id>). Legacy: ?campaigns=a,b
  const wallId = (url.searchParams.get("wall") || "").trim();
  const productId = productGid(url.searchParams.get("product"));
  const campaigns = url.searchParams.get("campaigns") || "";
  const key = `${shopId}|${wallId}|${campaigns}|${productId ?? ""}`;
  const now = Date.now();
  const cached = canvasCache.get(key);
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    // short cache: approvals show up within a minute
    "Cache-Control": "public, max-age=60",
  };
  if (cached && now - cached.at < CANVAS_CACHE_MS) return new Response(cached.body, { headers });
  try {
    const payload = wallId
      ? await buildWallPayload(shopId, wallId, { productId })
      : { wall: null, items: await getCanvasMedia(shopId, campaigns.split(","), { productId }) };
    const body = JSON.stringify(payload);
    if (canvasCache.size > 500) canvasCache.clear();
    canvasCache.set(key, { body, at: now, walls: wallId ? [wallId] : campaigns.split(",").map((c) => c.trim()).filter(Boolean) });
    return new Response(body, { headers });
  } catch (err) {
    console.error("[canvas] failed to load media", err);
    return new Response(JSON.stringify({ items: [], error: "failed" }), {
      status: 500,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }
}

// ── Campaign → metaobject sync ──────────────────────────────────

type AdminGraphql = (query: string, options?: { variables?: Record<string, unknown> }) => Promise<Response>;

const SYNC_BATCH = 20;
const lastSync = new Map<string, { at: number; signature: string }>();
const MIN_INTERVAL_MS = 30_000;
const MAX_STALE_MS = 10 * 60_000;

/**
 * The definition normally comes from shopify.app.toml, but Shopify doesn't
 * always provision it (e.g. after an uninstall/reinstall on a dev store).
 * Create it ourselves if it's missing, so the theme block's picker never ends
 * up empty. Fields/access mirror the TOML.
 */
export async function ensureWallMetaobjectDefinition(graphql: AdminGraphql): Promise<string | null> {
  const res = await graphql(
    `#graphql
    query WallDefinition($type: String!) { metaobjectDefinitionByType(type: $type) { id } }`,
    { variables: { type: CANVAS_METAOBJECT_TYPE } },
  );
  const body: any = await res.json().catch(() => ({}));
  if (body?.data?.metaobjectDefinitionByType?.id) return null;
  const create = await graphql(
    `#graphql
    mutation WallDefinitionCreate($definition: MetaobjectDefinitionCreateInput!) {
      metaobjectDefinitionCreate(definition: $definition) { metaobjectDefinition { id } userErrors { field message code } }
    }`,
    {
      variables: {
        definition: {
          type: CANVAS_METAOBJECT_TYPE,
          name: "Wall campaign",
          description: "A Social Wall campaign, selectable in the Social Wall theme block",
          displayNameKey: "title",
          access: { admin: "MERCHANT_READ", storefront: "PUBLIC_READ" },
          fieldDefinitions: [
            { key: "title", name: "Title", type: "single_line_text_field", required: true },
            { key: "campaign_id", name: "Campaign ID", type: "single_line_text_field", required: true },
            { key: "status", name: "Status", type: "single_line_text_field" },
            { key: "data_url", name: "Data URL", type: "single_line_text_field" },
          ],
        },
      },
    },
  );
  const cb: any = await create.json().catch(() => ({}));
  const errs = [...(cb?.errors ?? []), ...(cb?.data?.metaobjectDefinitionCreate?.userErrors ?? [])].map((e: any) => e.message);
  if (errs.length) {
    console.warn("[canvas] couldn't create the wall campaign definition", errs);
    return errs.join("; ");
  }
  console.log("[canvas] created missing wall campaign metaobject definition");
  return null;
}

export async function syncCampaignMetaobjects(graphql: AdminGraphql, shopDomain: string) {
  const shop = await prisma.shop.findUnique({ where: { shopDomain }, select: { id: true } });
  if (!shop) return { synced: 0, errors: [] as string[] };

  const campaigns = await prisma.campaign.findMany({
    where: { shopId: shop.id, rewardType: { not: "SUBSCRIPTION_DISCOUNT" } },
    select: { id: true, title: true, status: true },
    orderBy: { createdAt: "desc" },
  });

  const errors: string[] = [];
  const defError = await ensureWallMetaobjectDefinition(graphql).catch((e) => String(e));
  if (defError) errors.push(defError);
  for (let i = 0; i < campaigns.length; i += SYNC_BATCH) {
    const batch = campaigns.slice(i, i + SYNC_BATCH);
    const varDefs = batch.map((_, n) => `$h${n}: MetaobjectHandleInput!, $m${n}: MetaobjectUpsertInput!`).join(", ");
    const body = batch
      .map(
        (_, n) =>
          `c${n}: metaobjectUpsert(handle: $h${n}, metaobject: $m${n}) { metaobject { id } userErrors { field message } }`,
      )
      .join("\n");
    const variables: Record<string, unknown> = {};
    batch.forEach((c, n) => {
      variables[`h${n}`] = { type: CANVAS_METAOBJECT_TYPE, handle: `wall-${c.id}`.toLowerCase() };
      variables[`m${n}`] = {
        fields: [
          { key: "title", value: c.title },
          { key: "campaign_id", value: c.id },
          { key: "status", value: c.status },
          // Where the theme block loads this wall's posts from (CDN), when configured
          ...(wallJsonUrl(c.id) ? [{ key: "data_url", value: wallJsonUrl(c.id)! }] : []),
        ],
      };
    });

    const res = await graphql(`mutation UgmeSyncCampaigns(${varDefs}) {\n${body}\n}`, { variables });
    const json = (await res.json()) as {
      data?: Record<string, { userErrors: { message: string }[] }>;
      errors?: { message: string }[];
    };
    if (json.errors?.length) errors.push(...json.errors.map((e) => e.message));
    for (const r of Object.values(json.data ?? {})) {
      if (r?.userErrors?.length) errors.push(...r.userErrors.map((e) => e.message));
    }
  }

  if (errors.length) console.warn("[canvas] metaobject sync errors", errors);
  if (errors.length) lastSync.delete(shopDomain);
  else lastSync.set(shopDomain, { at: Date.now(), signature: signatureOf(campaigns) });
  return { synced: campaigns.length, errors };
}

function signatureOf(campaigns: { id: string; title: string; status: string }[]) {
  return campaigns.map((c) => `${c.id}:${c.status}:${c.title}`).join("|");
}

/**
 * Cheap, throttled sync for the admin layout loader. Fire-and-forget: never
 * blocks or breaks page loads. Re-syncs when campaigns changed or every 10 min.
 */
export function maybeSyncCampaignMetaobjects(graphql: AdminGraphql, shopDomain: string) {
  const prev = lastSync.get(shopDomain);
  const now = Date.now();
  if (prev && now - prev.at < MIN_INTERVAL_MS) return;

  (async () => {
    if (prev && now - prev.at < MAX_STALE_MS) {
      const shop = await prisma.shop.findUnique({ where: { shopDomain }, select: { id: true } });
      if (!shop) return;
      const campaigns = await prisma.campaign.findMany({
        where: { shopId: shop.id, rewardType: { not: "SUBSCRIPTION_DISCOUNT" } },
        select: { id: true, title: true, status: true },
        orderBy: { createdAt: "desc" },
      });
      if (signatureOf(campaigns) === prev.signature) return;
    }
    await syncCampaignMetaobjects(graphql, shopDomain);
  })().catch((err) => console.warn("[canvas] background sync failed", err));
}

/** Sync right away (after create / activate / pause / rename) — bypasses the throttle. */
export async function syncWallCampaignsNow(graphql: AdminGraphql, shopDomain: string) {
  try {
    return await syncCampaignMetaobjects(graphql, shopDomain);
  } catch (err) {
    console.warn("[canvas] immediate sync failed", err);
    return { synced: 0, errors: [String(err)] };
  }
}
