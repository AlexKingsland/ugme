/**
 * Social Wall's public pages: Privacy Policy, Merchant Terms (with the data
 * processing terms), Copyright & Content Policy, and Security.
 *
 * Served by the app itself (social-wall.cloverkitstudio.com/privacy etc.), so
 * there's no separate website to host. Company details come from SW_LEGAL_NAME,
 * SW_ADDRESS and SW_PRIVACY_EMAIL. Have a lawyer review before relying on them.
 *
 * Update LEGAL_UPDATED when the wording changes.
 */
import { REMOVAL_DAYS, socialWallDetails } from "./submission-terms";

export const LEGAL_UPDATED = "November 28, 2026";

export type LegalPageId = "privacy" | "terms" | "content-policy" | "security";
export const LEGAL_PAGES: Record<LegalPageId, { path: string; title: string }> = {
  privacy: { path: "/privacy", title: "Privacy Policy" },
  terms: { path: "/terms", title: "Merchant Terms of Service" },
  "content-policy": { path: "/content-policy", title: "Copyright & Content Policy" },
  security: { path: "/security", title: "Security" },
};

/** Absolute URL of a legal page (for links in emails, the share page and the listing). */
export function legalUrl(id: LegalPageId): string {
  const base = (process.env.SHOPIFY_APP_URL || "").replace(/\/+$/, "");
  return `${base}${LEGAL_PAGES[id].path}`;
}

type Block = { p: string } | { ul: string[] } | { h: string };
type Page = { title: string; intro: string; blocks: Block[] };

/** "Name, address, email" — empty until SW_ADDRESS or SW_PRIVACY_EMAIL is set */
function contactLine() {
  const sw = socialWallDetails();
  if (!sw.address && !sw.privacyEmail) return "";
  return [sw.legalName, sw.address, sw.privacyEmail].filter(Boolean).join(", ");
}

function contactEmailOr(fallback: string) {
  return socialWallDetails().privacyEmail || fallback;
}

export function legalPage(id: LegalPageId, order = { retentionDays: 60 }): Page {
  const sw = socialWallDetails();
  const who = sw.legalName === "Social Wall" ? "Social Wall" : `Social Wall (operated by ${sw.legalName})`;
  const email = contactEmailOr("the contact listed in the app's App Store listing");

  if (id === "privacy") {
    return {
      title: "Privacy Policy",
      intro: `This policy explains what personal information ${who} ("Social Wall", "we") handles when stores use the Social Wall app for Shopify, and when their customers share photos or videos with it.`,
      blocks: [
        { h: "Our role" },
        { p: "For information about a store's customers, the store is in charge (the \"controller\") and Social Wall processes it on the store's behalf (as a \"processor\" or \"service provider\"). For information about the merchants who install the app, Social Wall is in charge." },
        { h: "What we collect" },
        { p: "From merchants (stores that install the app):" },
        { ul: [
          "Store details from Shopify: store domain, store name, and the contact or support email you give us.",
          "Your settings: brand name, logo link, wall campaigns, and which plan you're on (billing itself is handled by Shopify).",
          "Order information needed for sales analytics: order number, date, currency, products and amounts. We don't store customers' names, addresses or payment details from orders.",
        ] },
        { p: "From customers who share content with a store:" },
        { ul: [
          "Email address and Shopify customer ID, to confirm they bought from the store (verified buyers only) and to send them emails about their post.",
          "The products on their orders, to check they bought a wall's products and to link their post to those products.",
          "The photos and videos they upload, and the caption they write. We remove location data (such as GPS coordinates) from uploads.",
          "Their first name and last initial, only if they choose to show their name with their post.",
          "Which version of the Submission Terms they agreed to, and any reward sent to them (discount code or store credit amount).",
        ] },
        { p: "From people browsing a store with a Social Wall:" },
        { ul: [
          "Which wall posts were viewed or used to add a product to the cart, linked to the order if they buy — this is how stores see the sales a wall drives. We don't use it to identify or track people across sites.",
          "IP addresses, briefly, to prevent abuse (rate limiting) and in our server logs.",
        ] },
        { h: "How we use it" },
        { ul: [
          "To run the app for the store: verify buyers, collect and display posts, send emails about posts and rewards, and show the store its analytics.",
          "To keep the service secure and working, and to answer support requests.",
        ] },
        { p: "We don't sell personal information, use it for advertising, or use one store's customer information for another store." },
        { h: "Who we share it with" },
        { p: "Only with the service providers we use to run Social Wall, under contracts that require them to protect it:" },
        { ul: [
          "Shopify — the platform the app runs on, and billing.",
          "Render — application hosting and database.",
          "Cloudflare (R2) — storage and delivery of photos and videos.",
          "Resend — sending emails.",
        ] },
        { p: "Approved posts are shown publicly on the store's website, and the store may use them in its own marketing under the Submission Terms. We may also disclose information when the law requires it." },
        { h: "How long we keep it" },
        { ul: [
          `Posts, captions and the information that goes with them: until the customer removes the post, the store deletes it, or the store uninstalls the app.`,
          `Order records for analytics: ${order.retentionDays} days. Daily sales totals (no personal information) are kept while the app is installed.`,
          "Records of which posts a browser viewed: about a day, unless they're linked to an order.",
          "When a store uninstalls the app, Shopify asks us to delete the store's data 48 hours later, and we delete it — including all uploaded files.",
        ] },
        { h: "Your rights" },
        { p: `Customers can remove their own post at any time from their account on the store (My posts), and the store must stop using it within ${REMOVAL_DAYS} days. Depending on where you live, you may have the right to access, correct, delete or export your information, or to object to how it's used. Because the store is in charge of its customers' information, please contact the store first; we act on requests the store and Shopify send us, including Shopify's data request and deletion requests. You can also contact us at ${email}.` },
        { h: "Security" },
        { p: "Information is encrypted in transit and at rest, uploads awaiting review are private, and access is limited to the people who run Social Wall. See our Security page for more." },
        { h: "International transfers" },
        { p: "Our service providers may process information in the United States and other countries. Where required, we rely on appropriate safeguards such as standard contractual clauses." },
        { h: "Children" },
        { p: "Social Wall isn't directed at children, and we don't knowingly collect information from children under 13 (or the minimum age where you live)." },
        { h: "Changes" },
        { p: "We'll update this page when our practices change, and tell merchants in the app about significant changes." },
        { h: "Contact" },
        { p: contactLine() ? `Questions about privacy: ${contactLine()}.` : "Questions about privacy: contact us through the app's App Store listing." },
      ],
    };
  }

  if (id === "terms") {
    return {
      title: "Merchant Terms of Service",
      intro: `These terms are an agreement between you (the store installing the app) and ${who} ("Social Wall", "we"). By installing or using the app you agree to them.`,
      blocks: [
        { h: "1. The service" },
        { p: "Social Wall lets your verified customers share photos and videos of your products, lets you review them, reward customers, show approved posts on an interactive wall in your store, and see the sales your wall drives." },
        { h: "2. Plans and billing" },
        { p: "Plans and prices are shown in the app and on our App Store listing. Paid plans are billed through Shopify every 30 days. Each plan includes a number of slots (approved posts on your walls) and storage; when either runs out, approvals pause until you free space or upgrade. You can change or cancel your plan anytime in the app; Shopify handles prorating and refunds under its billing rules." },
        { h: "3. Your responsibilities" },
        { ul: [
          "Review content before approving it, and only use content the way the Submission Terms allow.",
          `Honor removal requests: when a customer removes a post or asks you to, take it down from your website, social media and ads within ${REMOVAL_DAYS} days.`,
          "Keep a working support email in Settings so customers can reach you.",
          "Deliver any rewards you promise, follow the advertising and endorsement rules that apply to you (for example, disclosing when a post was rewarded), and comply with privacy laws for your customers.",
          "Don't use Social Wall for unlawful, harmful or misleading content.",
        ] },
        { h: "4. Content" },
        { p: "Customers keep ownership of what they share and grant you a license under the Submission Terms. You're responsible for how you use approved content. We may remove content or suspend a wall if we receive a valid legal complaint or the content breaks the law or our Copyright & Content Policy." },
        { h: "5. Data processing" },
        { p: "For your customers' personal information, you are the controller and Social Wall is your processor (or service provider). We will:" },
        { ul: [
          "Process it only to provide the service, following your instructions given through the app.",
          "Keep it confidential, and limit access to people who need it to run the service.",
          "Protect it with appropriate security measures (see our Security page).",
          "Use only the sub-processors listed in our Privacy Policy, and tell you about changes to that list.",
          "Help you respond to your customers' privacy requests, including Shopify's data request and deletion webhooks.",
          "Tell you without undue delay after becoming aware of a personal data breach affecting your data.",
          "Delete your data after you uninstall (Shopify asks us to 48 hours after uninstall), unless the law requires us to keep it.",
        ] },
        { p: "Our Privacy Policy describes what we process and why." },
        { h: "6. Availability and changes" },
        { p: "We work to keep Social Wall available and fast, but the service is provided \"as is\" without guarantees of uninterrupted availability. We may change features; we'll give notice in the app before changes that significantly affect paid plans." },
        { h: "7. Liability" },
        { p: "To the extent the law allows, Social Wall isn't liable for indirect or consequential losses, and our total liability for any claim is limited to the fees you paid us in the 12 months before the claim. You'll cover claims arising from content you approve and use, or from breaking these terms." },
        { h: "8. Ending the agreement" },
        { p: "You can stop anytime by uninstalling the app. We may suspend or end the service for serious or repeated breaches of these terms. After uninstall, your data is deleted as described above." },
        { h: "9. Changes to these terms" },
        { p: "We may update these terms and will post the new version here with its date. Continuing to use the app after a change means you accept it." },
        { h: "Contact" },
        { p: contactLine() ? `${contactLine()}.` : "Contact us through the app's App Store listing." },
      ],
    };
  }

  if (id === "content-policy") {
    return {
      title: "Copyright & Content Policy",
      intro: "Social Wall shows photos and videos that stores' customers share. This policy covers what isn't allowed and how to report a problem.",
      blocks: [
        { h: "What isn't allowed" },
        { ul: [
          "Content you don't have the right to share, including other people's photos, videos, music or artwork.",
          "Content showing people who haven't agreed to be featured.",
          "Nudity, sexual content, violence, hate, harassment, or anything illegal.",
          "Personal information such as addresses, phone numbers or ID documents.",
          "Misleading content, spam, or content unrelated to the store's products.",
        ] },
        { h: "Report a post" },
        { p: "Every post on a Social Wall has a \"Report\" link. Choose a reason, add details if you'd like, and the store is notified with a link to review the post. Stores can hide or delete a post at any time." },
        { h: "If it's you, or your content" },
        { p: `If a post shows you, or uses your photo, video or other work without permission, report it on the wall or contact the store. If you shared it yourself, you can remove it anytime from your account on the store (My posts); it comes off the wall right away, and the store must stop using it within ${REMOVAL_DAYS} days.` },
        { h: "Copyright notices" },
        { p: `To send a formal copyright notice (for example under the DMCA), email ${email} with: your contact details; the work you own; a link to or description of the post; a statement that you believe in good faith the use isn't authorized; a statement that your notice is accurate and, under penalty of perjury, that you're the owner or authorized to act for them; and your signature. We'll forward valid notices to the store and remove the content where appropriate. If your content was removed and you believe that was a mistake, you can send a counter-notice with the same details.` },
        { h: "Repeat issues" },
        { p: "We may suspend walls or stores that repeatedly show infringing or prohibited content." },
      ],
    };
  }

  return {
    title: "Security",
    intro: "How Social Wall protects stores' and customers' information, and what we do if something goes wrong.",
    blocks: [
      { h: "How we protect data" },
      { ul: [
        "Encryption in transit (HTTPS/TLS) everywhere, and at rest in our database and file storage.",
        "Every request from Shopify (app pages, the customer pages and webhooks) is verified with Shopify's signatures.",
        "Uploads waiting for review are private and only reachable through short-lived links; only approved posts are public.",
        "Location data is removed from photos and videos before upload.",
        "Rate limits on public endpoints, and automatic alerts on server errors.",
        "Access to production systems is limited to the people who run Social Wall, with strong passwords and two-factor authentication.",
        "Separate test and production apps, databases and storage.",
        "Managed database backups, and deletion of a store's data after it uninstalls.",
      ] },
      { h: "Incident response" },
      { p: "If we learn of a security incident that may affect personal information, we:" },
      { ul: [
        "Contain it: stop the cause, revoke or rotate affected credentials, and preserve logs.",
        "Assess what data and which stores are affected.",
        "Notify affected stores without undue delay — and within 72 hours of confirming a breach where the law requires — with what happened, what data was involved, and what we're doing. We notify Shopify where its terms require.",
        "Fix the root cause and review what we can improve.",
      ] },
      { h: "Report a security issue" },
      { p: `Found a vulnerability? Email ${email}. Please give us reasonable time to fix it before sharing details publicly.` },
    ],
  };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** A complete, standalone HTML page (no app chrome, works without JavaScript). */
export function renderLegalPage(id: LegalPageId, order?: { retentionDays: number }): string {
  const page = legalPage(id, order);
  const body = page.blocks
    .map((b) =>
      "h" in b ? `<h2>${esc(b.h)}</h2>` : "p" in b ? `<p>${esc(b.p)}</p>` : `<ul>${b.ul.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>`,
    )
    .join("\n");
  const nav = (Object.keys(LEGAL_PAGES) as LegalPageId[])
    .map((k) => (k === id ? `<span aria-current="page">${esc(LEGAL_PAGES[k].title)}</span>` : `<a href="${LEGAL_PAGES[k].path}">${esc(LEGAL_PAGES[k].title)}</a>`))
    .join(" · ");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(page.title)} — Social Wall</title>
<meta name="description" content="${esc(page.intro)}">
<style>
:root{--fg:#111;--muted:#5c5f62;--bg:#fff;--line:#e3e3e3;--link:#2c6ecb}
@media (prefers-color-scheme:dark){:root{--fg:#ececec;--muted:#a6a6a6;--bg:#141414;--line:#2a2a2a;--link:#7fb0ff}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
main{max-width:720px;margin:0 auto;padding:40px 16px 64px}
header{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:28px}
.brand{font-weight:700;color:var(--fg);text-decoration:none}
h1{font-size:30px;line-height:1.2;margin:0 0 6px}h2{font-size:19px;margin:28px 0 8px}
.updated{color:var(--muted);font-size:14px;margin:0 0 20px}
p,li{color:var(--fg)}ul{padding-left:20px}li{margin:4px 0}
a{color:var(--link)}nav{font-size:14px;color:var(--muted);border-top:1px solid var(--line);margin-top:40px;padding-top:16px;line-height:2}
</style></head>
<body><main>
<header><a class="brand" href="/">Social Wall</a></header>
<h1>${esc(page.title)}</h1>
<p class="updated">Last updated ${esc(LEGAL_UPDATED)}</p>
<p>${esc(page.intro)}</p>
${body}
<nav>${nav}</nav>
</main></body></html>`;
}

/** Response for a legal page route (cached for an hour at the edge). */
export function legalPageResponse(id: LegalPageId, order?: { retentionDays: number }): Response {
  return new Response(renderLegalPage(id, order), {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}
