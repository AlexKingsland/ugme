/**
 * Server half of wall campaigns: the verified-buyer check against Shopify.
 * Pure helpers (shared with the admin UI) live in ./wall-campaigns.ts.
 */
import type { AdminGraphqlClient } from "./providers";
import { matchPurchasedProducts, type BuyerCheck, type OrderNode, type ProductScope, type WallProduct } from "./wall-campaigns";

export * from "./wall-campaigns";

const BUYER_ORDERS_QUERY = `#graphql
  query WallBuyerOrders($q: String!, $after: String) {
    orders(first: 50, after: $after, query: $q, sortKey: CREATED_AT, reverse: true) {
      pageInfo { hasNextPage endCursor }
      nodes {
        cancelledAt
        lineItems(first: 50) {
          nodes { currentQuantity product { id title handle featuredMedia { preview { image { url } } } } }
        }
      }
    }
  }`;

/** Pages of 50 orders to look through (newest first) before giving up: 250 orders. */
export const BUYER_ORDER_PAGES = 5;

/**
 * Has this customer bought one of the wall's products? Uses the Admin API
 * (`read_orders` gives the last 60 days; with `read_all_orders` Shopify returns the
 * full history). Reads newest orders first, a page of 50 at a time, and stops at the
 * first page with a match, so regulars who bought the product long ago still verify.
 * Never throws: problems come back as status "error".
 */
export async function verifyBuyer(
  admin: AdminGraphqlClient,
  shopifyCustomerId: string,
  scope: ProductScope,
  wallProducts: WallProduct[],
): Promise<BuyerCheck> {
  const numericId = shopifyCustomerId.replace(/^gid:\/\/shopify\/Customer\//, "");
  if (!/^\d+$/.test(numericId)) return { status: "error", reason: "invalid customer id" };
  if (scope === "SPECIFIC" && !wallProducts.length) return { status: "error", reason: "wall campaign has no products" };
  try {
    const orders: OrderNode[] = [];
    let after: string | null = null;
    for (let page = 0; page < BUYER_ORDER_PAGES; page++) {
      const res = await admin.graphql(BUYER_ORDERS_QUERY, { variables: { q: `customer_id:${numericId}`, after } });
      const body: any = await res.json().catch(() => ({}));
      if (body?.errors?.length) {
        const msg = body.errors.map((e: any) => e.message).join("; ");
        console.error("[wall] buyer check failed:", msg);
        return { status: "error", reason: msg };
      }
      const conn = body?.data?.orders;
      orders.push(...((conn?.nodes ?? []) as OrderNode[]));
      const result = matchPurchasedProducts(orders, scope, wallProducts);
      if (result.status === "eligible" || !conn?.pageInfo?.hasNextPage || !conn.pageInfo.endCursor) return result;
      after = conn.pageInfo.endCursor;
    }
    return matchPurchasedProducts(orders, scope, wallProducts);
  } catch (err) {
    console.error("[wall] buyer check failed:", err);
    return { status: "error", reason: err instanceof Error ? err.message : String(err) };
  }
}

