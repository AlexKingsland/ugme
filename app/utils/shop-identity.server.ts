/**
 * The store's name and customer-facing email, copied from Shopify.
 *
 * Customers see the brand name on share pages, the wall and in emails, and the support
 * email in the Submission Terms. There's no setting for these in the app — they follow
 * the store's own details in Shopify, refreshed when the merchant opens the app (throttled):
 *   - name + contact email: Settings → Store details (Admin API)
 *   - logo: Settings → Brand (Storefront API — the Admin API has no brand fields). Read
 *     without a token, so no extra scopes. A password-protected store refuses it ("Online
 *     Store channel is locked"); then the saved logo, if any, stays as it is.
 */
import prisma from "../db.server";

type Graphql = (query: string, opts?: { variables?: Record<string, unknown> }) => Promise<Response>;

const last = new Map<string, number>();
const EVERY_MS = 60 * 60 * 1000;
const STOREFRONT_VERSION = "2026-07";

/** The store's brand logo from Settings → Brand (wide logo, else the square one), or null. */
export async function shopifyBrandLogo(shopDomain: string, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  try {
    const res = await fetchImpl(`https://${shopDomain}/api/${STOREFRONT_VERSION}/graphql.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "query BrandLogo { shop { brand { logo { image { url } } squareLogo { image { url } } } } }" }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const body: any = await res.json();
    const brand = body?.data?.shop?.brand;
    const url = brand?.logo?.image?.url || brand?.squareLogo?.image?.url;
    return typeof url === "string" && url.startsWith("https://") ? url : null;
  } catch {
    return null;
  }
}

export async function syncShopIdentity(graphql: Graphql, shopDomain: string, fetchImpl: typeof fetch = fetch) {
  const res = await graphql(`#graphql
    query ShopIdentity { shop { name contactEmail } }`);
  const body: any = await res.json();
  const name = String(body?.data?.shop?.name || "").trim();
  const email = String(body?.data?.shop?.contactEmail || "").trim();
  const logo = await shopifyBrandLogo(shopDomain, fetchImpl);
  if (!name && !email && !logo) return;
  await prisma.shop.update({
    where: { shopDomain },
    data: {
      ...(name ? { brandName: name.slice(0, 120) } : {}),
      ...(email ? { supportEmail: email } : {}),
      ...(logo ? { logoUrl: logo } : {}),
    },
  });
}

export function maybeSyncShopIdentity(graphql: Graphql, shopDomain: string) {
  if (Date.now() - (last.get(shopDomain) || 0) < EVERY_MS) return;
  last.set(shopDomain, Date.now());
  syncShopIdentity(graphql, shopDomain).catch((err) => console.warn("[shop-identity] sync failed:", err));
}
