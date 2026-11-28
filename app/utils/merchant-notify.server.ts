/**
 * Emails to the store owner (removal requests, content reports, privacy requests).
 * Goes to Settings → Support email, or the store's contact email in Shopify if
 * that isn't set. Never throws — returns where it went (null = only logged).
 */
import { unauthenticated } from "../shopify.server";
import { sendEmail } from "./email/mailer.server";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export async function merchantEmail(shop: { shopDomain: string; supportEmail?: string | null }): Promise<string | null> {
  if (shop.supportEmail?.trim()) return shop.supportEmail.trim();
  try {
    const { admin } = await unauthenticated.admin(shop.shopDomain);
    const res = await admin.graphql(`#graphql
      query MerchantContactEmail { shop { contactEmail email } }`);
    const body: any = await res.json();
    return body?.data?.shop?.contactEmail || body?.data?.shop?.email || null;
  } catch (err) {
    console.warn("[notify] couldn't look up the store's email", shop.shopDomain, err);
    return null;
  }
}

/** Admin link to a post in the Library (works for both the dev and production app). */
export function adminPostUrl(shopDomain: string, submissionId: string): string {
  return `https://${shopDomain}/admin/apps/${process.env.SHOPIFY_API_KEY}/app/library/${encodeURIComponent(submissionId)}`;
}

export async function notifyMerchant(
  shop: { shopDomain: string; supportEmail?: string | null },
  email: { subject: string; lines: string[]; replyTo?: string | null; tag: string; link?: { url: string; label: string } },
): Promise<string | null> {
  const to = await merchantEmail(shop);
  const text = [...email.lines, ...(email.link ? ["", `${email.link.label}: ${email.link.url}`] : [])].join("\n");
  if (!to) {
    console.warn(`[notify] no email for ${shop.shopDomain}; "${email.subject}"\n${text}`);
    return null;
  }
  const html =
    `<div style="font:14px/1.55 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#111;max-width:560px">` +
    email.lines.map((l) => (l ? `<p style="margin:0 0 10px">${esc(l)}</p>` : "")).join("") +
    (email.link
      ? `<p style="margin:16px 0 0"><a href="${esc(email.link.url)}" style="display:inline-block;background:#111;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-weight:600">${esc(email.link.label)}</a></p>`
      : "") +
    `</div>`;
  try {
    await sendEmail({
      to,
      subject: email.subject,
      text,
      html,
      replyTo: email.replyTo && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.replyTo) ? email.replyTo : undefined,
      tags: { type: email.tag },
    });
    return to;
  } catch (err) {
    console.warn("[notify] email failed", shop.shopDomain, err);
    return null;
  }
}
