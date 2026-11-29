/**
 * Shopify's mandatory privacy (GDPR / CCPA) webhooks.
 *
 * - customers/data_request → email the store owner what we hold on that customer
 * - customers/redact       → delete that customer's submissions, media, rewards and emails log
 * - shop/redact            → (48h after uninstall) delete everything we hold for the store
 *
 * Everything here is idempotent: Shopify may send the same request more than once.
 */
import { appInstallState } from "./install-check.server";
import prisma from "../db.server";
import { deleteObject, deletePrefix, extractKeyFromContentUrl } from "./r2.server";
import { publicKeyFor, refreshWall, wallJsonKey } from "./public-media.server";
import { sendEmail } from "./email/mailer.server";
import { merchantEmail } from "./merchant-notify.server";

export type CustomerRef = { email?: string | null; shopifyCustomerId?: string | number | null };

/** Folder an uploaded file lives in ("shop/wall/submissions/<id>/"), or null. */
function folderOf(contentUrl: string | null | undefined): string | null {
  const key = contentUrl ? extractKeyFromContentUrl(contentUrl) : null;
  if (!key || key === "pending") return null;
  const slash = key.lastIndexOf("/");
  const folder = slash > 0 ? key.slice(0, slash + 1) : null;
  // Only a per-submission folder (".../submissions/<id>/") is safe to delete as a whole
  return folder && /\/submissions\/[^/]+\/$/.test(folder) ? folder : null;
}

async function findCustomers(shopId: string, ref: CustomerRef) {
  const or: Array<Record<string, unknown>> = [];
  const email = ref.email?.trim().toLowerCase();
  if (email) or.push({ email: { equals: email, mode: "insensitive" } });
  if (ref.shopifyCustomerId != null && String(ref.shopifyCustomerId) !== "") {
    const id = String(ref.shopifyCustomerId);
    or.push({ shopifyCustomerId: id }, { shopifyCustomerId: `gid://shopify/Customer/${id}` });
  }
  if (!or.length) return [];
  return prisma.customer.findMany({ where: { shopId, OR: or }, select: { id: true, email: true } });
}

/** Delete a submission's files (upload, poster, and public copies). Never throws. */
export async function deleteSubmissionFiles(s: { contentUrl: string; thumbnailUrl: string | null }) {
  for (const url of [s.contentUrl, s.thumbnailUrl]) {
    const folder = folderOf(url);
    if (folder) {
      await deletePrefix(folder).catch((e) => console.warn("[privacy] delete failed", folder, e));
      await deletePrefix(publicKeyFor(folder)).catch((e) => console.warn("[privacy] delete failed", folder, e));
    } else {
      const key = url ? extractKeyFromContentUrl(url) : null;
      if (key && key !== "pending") await deleteObject(key).catch(() => {});
    }
  }
}

/** Delete one submission everywhere: its files (private + public), its row, and refresh the wall. */
export async function deleteSubmissionCompletely(submissionId: string): Promise<boolean> {
  const s = await prisma.submission.findUnique({
    where: { id: submissionId },
    select: { id: true, contentUrl: true, thumbnailUrl: true, campaignId: true },
  });
  if (!s) return false;
  await deleteSubmissionFiles(s);
  await prisma.submission.delete({ where: { id: s.id } }).catch(() => {}); // reward row cascades
  await refreshWall(s.campaignId).catch(() => {});
  return true;
}

export async function redactCustomer(shopDomain: string, ref: CustomerRef): Promise<{ customers: number; submissions: number }> {
  const shop = await prisma.shop.findUnique({ where: { shopDomain }, select: { id: true } });
  if (!shop) return { customers: 0, submissions: 0 };
  const customers = await findCustomers(shop.id, ref);
  if (!customers.length) return { customers: 0, submissions: 0 };
  const ids = customers.map((c) => c.id);
  const subs = await prisma.submission.findMany({
    where: { customerId: { in: ids } },
    select: { id: true, contentUrl: true, thumbnailUrl: true, campaignId: true },
  });
  for (const s of subs) await deleteSubmissionFiles(s);
  // Cascades remove their submissions, rewards and email log
  await prisma.customer.deleteMany({ where: { id: { in: ids } } });
  for (const campaignId of new Set(subs.map((s) => s.campaignId))) {
    await refreshWall(campaignId).catch(() => {});
  }
  return { customers: ids.length, submissions: subs.length };
}

export async function redactShop(shopDomain: string): Promise<{ deletedFiles: number; skipped?: "reinstalled" }> {
  let deletedFiles = 0;
  const shop = await prisma.shop.findUnique({
    where: { shopDomain },
    select: { id: true, campaigns: { select: { id: true } } },
  });
  // shop/redact comes 48h after an uninstall. If the store has reinstalled since, keep
  // its data — asked of Shopify (does the saved token still work?), not guessed from
  // timestamps. If Shopify can't be reached, throw so the webhook fails and is retried.
  const state = await appInstallState(shopDomain);
  if (state === "installed") {
    console.log(`[privacy] shop/redact for ${shopDomain} skipped — the store reinstalled the app`);
    return { deletedFiles: 0, skipped: "reinstalled" };
  }
  if (state === "unknown") throw new Error(`[privacy] couldn't confirm ${shopDomain} is uninstalled — retry shop/redact later`);
  // Every upload for the store sits under "<shopDomain>/" (and "public/<shopDomain>/" once approved)
  for (const prefix of [`${shopDomain}/`, publicKeyFor(`${shopDomain}/`)]) {
    deletedFiles += await deletePrefix(prefix).catch((e) => {
      console.warn("[privacy] shop delete failed", prefix, e);
      return 0;
    });
  }
  if (shop) {
    for (const c of shop.campaigns) await deleteObject(wallJsonKey(c.id)).catch(() => {});
    await prisma.$transaction([
      prisma.wallOrder.deleteMany({ where: { shopId: shop.id } }), // lines cascade
      prisma.wallDailyStat.deleteMany({ where: { shopId: shop.id } }),
      prisma.wallPostDailyStat.deleteMany({ where: { shopId: shop.id } }),
      prisma.wallPixelView.deleteMany({ where: { shopId: shop.id } }),
      prisma.wallRefund.deleteMany({ where: { shopId: shop.id } }),
      prisma.shop.delete({ where: { id: shop.id } }), // walls, customers, submissions, rewards cascade
    ]);
  }
  await prisma.session.deleteMany({ where: { shop: shopDomain } });
  return { deletedFiles };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Build a plain report of everything we hold on the customer and email it to the store owner. */
export async function reportCustomerData(
  shopDomain: string,
  ref: CustomerRef,
  requestId?: string | number | null,
): Promise<{ found: number; sentTo: string | null }> {
  const shop = await prisma.shop.findUnique({
    where: { shopDomain },
    select: { id: true, shopDomain: true, supportEmail: true, brandName: true },
  });
  if (!shop) return { found: 0, sentTo: null };
  const customers = await findCustomers(shop.id, ref);
  const rows = customers.length
    ? await prisma.customer.findMany({
        where: { id: { in: customers.map((c) => c.id) } },
        select: {
          email: true,
          shopifyCustomerId: true,
          createdAt: true,
          submissions: {
            select: {
              createdAt: true,
              status: true,
              contentType: true,
              description: true,
              displayName: true,
              termsVersion: true,
              campaign: { select: { title: true } },
              reward: { select: { rewardType: true, discountCode: true, storeCreditAmount: true, status: true } },
            },
            orderBy: { createdAt: "asc" },
          },
          emailLogs: { select: { type: true, sentAt: true }, orderBy: { sentAt: "asc" } },
        },
      })
    : [];

  const lines: string[] = [
    `Customer data request${requestId ? ` #${requestId}` : ""} for ${shopDomain}`,
    `Requested for: ${ref.email || "(no email)"}${ref.shopifyCustomerId ? ` (customer ${ref.shopifyCustomerId})` : ""}`,
    "",
  ];
  if (!rows.length) lines.push("Social Wall holds no data for this customer.");
  for (const c of rows) {
    lines.push(`Email: ${c.email}`, `Shopify customer: ${c.shopifyCustomerId || "-"}`, `First seen: ${c.createdAt.toISOString()}`, "");
    lines.push(`Submissions (${c.submissions.length}):`);
    for (const s of c.submissions) {
      lines.push(
        `- ${s.createdAt.toISOString()} · ${s.campaign.title} · ${s.contentType} · ${s.status}` +
          (s.description ? ` · caption: "${s.description}"` : "") +
          (s.displayName ? ` · name shown: ${s.displayName}` : "") +
          (s.termsVersion ? ` · terms ${s.termsVersion}` : "") +
          (s.reward
            ? ` · reward ${s.reward.rewardType}${s.reward.discountCode ? ` ${s.reward.discountCode}` : ""}${s.reward.storeCreditAmount ? ` ${s.reward.storeCreditAmount}` : ""} (${s.reward.status})`
            : ""),
      );
    }
    lines.push("", `Emails sent (${c.emailLogs.length}):`);
    for (const e of c.emailLogs) lines.push(`- ${e.sentAt.toISOString()} · ${e.type}`);
    lines.push("");
  }
  lines.push("The photos and videos themselves are in Social Wall → Library. Send this to the customer to complete their request.");
  const text = lines.join("\n");

  const to = await merchantEmail(shop);
  if (!to) {
    console.warn(`[privacy] data request for ${shopDomain}: no support email set; report follows\n${text}`);
    return { found: rows.length, sentTo: null };
  }
  await sendEmail({
    to,
    subject: `Customer data request${requestId ? ` #${requestId}` : ""} — Social Wall`,
    text,
    html: `<pre style="font:13px/1.5 ui-monospace,Menlo,monospace;white-space:pre-wrap">${esc(text)}</pre>`,
    tags: { type: "customer_data_request" },
  });
  return { found: rows.length, sentTo: to };
}
