/**
 * Is this a development store (Partner / Dev Dashboard test store)?
 *
 * Development stores can only take test charges, and their orders are test
 * orders — so they get test billing and counted test orders automatically, while
 * real stores get real charges (no BILLING_TEST flag to remember to flip).
 * Cached per store for a day; on any error we assume a real store.
 */

type Graphql = (query: string, opts?: { variables?: Record<string, unknown> }) => Promise<Response>;
const cache = new Map<string, { dev: boolean; at: number }>();
const DAY = 24 * 60 * 60 * 1000;

export async function isDevelopmentStore(shopDomain: string, graphql?: Graphql): Promise<boolean> {
  const hit = cache.get(shopDomain);
  if (hit && Date.now() - hit.at < DAY) return hit.dev;
  try {
    // Imported lazily so code that only sometimes needs it doesn't load the Shopify app config
    const gql = graphql ?? (await (await import("../shopify.server")).unauthenticated.admin(shopDomain)).admin.graphql;
    const res = await gql(`#graphql
      query DevStoreCheck { shop { plan { partnerDevelopment } } }`);
    const body: any = await res.json();
    const dev = body?.data?.shop?.plan?.partnerDevelopment === true;
    cache.set(shopDomain, { dev, at: Date.now() });
    return dev;
  } catch (err) {
    console.warn("[dev-store] check failed; treating as a real store", shopDomain, err);
    return false;
  }
}
