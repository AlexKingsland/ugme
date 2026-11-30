/**
 * The store's name and customer-facing email, copied from Shopify.
 *
 * Customers see the brand name on share pages, the wall and in emails, and the support
 * email in the Submission Terms. There's no setting for these in the app — they follow
 * the store's own Settings → Store details in Shopify, refreshed when the merchant opens
 * the app (throttled). A logo saved by an earlier version of the app is left as it is.
 */
import prisma from "../db.server";

type Graphql = (query: string, opts?: { variables?: Record<string, unknown> }) => Promise<Response>;

const last = new Map<string, number>();
const EVERY_MS = 60 * 60 * 1000;

export async function syncShopIdentity(graphql: Graphql, shopDomain: string) {
  const res = await graphql(`#graphql
    query ShopIdentity { shop { name contactEmail } }`);
  const body: any = await res.json();
  const name = String(body?.data?.shop?.name || "").trim();
  const email = String(body?.data?.shop?.contactEmail || "").trim();
  if (!name && !email) return;
  await prisma.shop.update({
    where: { shopDomain },
    data: {
      ...(name ? { brandName: name.slice(0, 120) } : {}),
      ...(email ? { supportEmail: email } : {}),
    },
  });
}

export function maybeSyncShopIdentity(graphql: Graphql, shopDomain: string) {
  if (Date.now() - (last.get(shopDomain) || 0) < EVERY_MS) return;
  last.set(shopDomain, Date.now());
  syncShopIdentity(graphql, shopDomain).catch((err) => console.warn("[shop-identity] sync failed:", err));
}
