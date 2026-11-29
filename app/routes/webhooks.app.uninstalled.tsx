import type { ActionFunctionArgs } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { appInstallState } from "../utils/install-check.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, session, topic } = await authenticate.webhook(request);

  console.log(`Received ${topic} webhook for ${shop}`);

  // Shopify retries webhooks for up to 48h, so this can arrive after the merchant has
  // already reinstalled. Ask Shopify before wiping the new install's login and plan.
  if (session) {
    const state = await appInstallState(shop);
    if (state === "installed") {
      console.log(`[uninstall] ${shop} has the app installed again — ignoring a late app/uninstalled`);
      return new Response();
    }
    if (state === "unknown") {
      console.warn(`[uninstall] couldn't confirm ${shop} is uninstalled — asking Shopify to retry`);
      return new Response("retry", { status: 503 });
    }
  }

  // Webhook requests can trigger multiple times and after an app has already been uninstalled.
  // If this webhook already ran, the session may have been deleted previously.
  if (session) {
    await db.session.deleteMany({ where: { shop } });
  }

  // Shopify cancels the app's subscription on uninstall. Drop to Free now, so a
  // reinstall starts on Free and the merchant can subscribe again (the plan is
  // also re-checked with Shopify whenever the app opens).
  // Shopify also removes the app's web pixel, so forget it was set up: a reinstall
  // turns sales tracking back on (ensurePixelOnce) instead of leaving it off.
  await db.shop
    .update({
      where: { shopDomain: shop },
      data: { planTier: "FREE", shopifySubscriptionId: null, pixelActivatedAt: null, pixelActivatedApp: null },
    })
    .catch(() => {}); // no Shop row yet — nothing to reset

  return new Response();
};
