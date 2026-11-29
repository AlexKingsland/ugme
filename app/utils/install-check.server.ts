/**
 * Is the app installed on this store right now? Asked of Shopify, not guessed.
 *
 * Webhooks can arrive late or be retried for up to 48h, so an app/uninstalled or
 * shop/redact can land after the merchant has already reinstalled. Before resetting
 * or deleting anything, we check whether the store's saved offline token still works:
 *   - Shopify accepts it              → "installed"   (the notice is stale — ignore it)
 *   - 401/403/404 or no token at all  → "uninstalled" (go ahead)
 *   - anything else (network, 5xx…)   → "unknown"     (fail the webhook so Shopify retries)
 *
 * Shopify revokes the token the moment the app is uninstalled, so a genuine uninstall
 * reads as "uninstalled". A store that reinstalled but hasn't opened the app yet has no
 * token, so it also reads as "uninstalled" — for shop/redact that errs on the side of
 * deleting, which is what privacy requires.
 */
import prisma from "../db.server";
import { apiVersion } from "../shopify.server";

export type InstallState = "installed" | "uninstalled" | "unknown";

export async function appInstallState(shopDomain: string): Promise<InstallState> {
  const session = await prisma.session.findFirst({
    where: { shop: shopDomain, isOnline: false },
    select: { accessToken: true },
  });
  if (!session?.accessToken) return "uninstalled";
  try {
    const res = await fetch(`https://${shopDomain}/admin/api/${apiVersion}/graphql.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": session.accessToken },
      body: JSON.stringify({ query: "query AppStillInstalled { shop { id } }" }),
      signal: AbortSignal.timeout(10_000),
    });
    // 401 = token revoked (uninstalled), 403 = no longer allowed, 404 = store closed/gone
    if (res.status === 401 || res.status === 403 || res.status === 404) return "uninstalled";
    if (!res.ok) return "unknown";
    const body: any = await res.json().catch(() => null);
    return body?.data?.shop?.id ? "installed" : "unknown";
  } catch {
    return "unknown";
  }
}
