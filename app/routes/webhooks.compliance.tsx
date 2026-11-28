import type { ActionFunctionArgs } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import { redactCustomer, redactShop, reportCustomerData } from "../utils/privacy.server";

/**
 * Mandatory privacy webhooks (customers/data_request, customers/redact, shop/redact).
 * authenticate.webhook verifies Shopify's HMAC and answers 401 for anything forged.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload } = await authenticate.webhook(request);
  const p = (payload ?? {}) as {
    customer?: { id?: number | string; email?: string };
    data_request?: { id?: number | string };
  };
  const ref = { email: p.customer?.email ?? null, shopifyCustomerId: p.customer?.id ?? null };

  switch (topic) {
    case "CUSTOMERS_DATA_REQUEST": {
      const r = await reportCustomerData(shop, ref, p.data_request?.id);
      console.log(`[privacy] data request for ${shop}: ${r.found} record(s), sent to ${r.sentTo ?? "logs"}`);
      break;
    }
    case "CUSTOMERS_REDACT": {
      const r = await redactCustomer(shop, ref);
      console.log(`[privacy] customer redact for ${shop}: ${r.customers} customer(s), ${r.submissions} submission(s) deleted`);
      break;
    }
    case "SHOP_REDACT": {
      const r = await redactShop(shop);
      console.log(`[privacy] shop redact for ${shop}: ${r.deletedFiles} file(s) deleted`);
      break;
    }
    default:
      console.warn(`[privacy] unexpected topic ${topic} for ${shop}`);
  }
  return new Response();
};
