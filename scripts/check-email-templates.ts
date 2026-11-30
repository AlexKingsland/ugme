/**
 * Renders the approval email for every reward type × value type × billing
 * period and checks for broken output (undefined/NaN/[object …], empty
 * sections, over-long subjects). Writes previews to .email-previews/matrix/.
 *
 *   npm run test:emails
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { submissionApprovedEmail, type RewardDetails } from "../app/utils/email/templates";

const base = {
  brandName: "Acme Coffee",
  shopDomain: "acme-coffee.myshopify.com",
  customerEmail: "sam@example.com",
  campaignTitle: "Morning routine",
  contentType: "VIDEO" as const,
  productTitle: "The House Blend",
};
const cases: [string, RewardDetails][] = [];
for (const valueType of ["PERCENTAGE", "FIXED_AMOUNT"] as const) {
  cases.push([`code-${valueType}`, { kind: "DISCOUNT_CODE", code: "WALL-TEST-ABC123", valueType, amount: valueType === "PERCENTAGE" ? 20 : 7.5 }]);
  cases.push([`code-${valueType}-min-expiry`, { kind: "DISCOUNT_CODE", code: "WALL-TEST-ABC123", valueType, amount: 15, minimumSubtotal: 50, expiresAt: new Date("2026-12-01") }]);
}
for (const discountType of ["FREE", "PERCENTAGE", "FIXED_AMOUNT"] as const)
  for (const frequency of ["DAY", "WEEK", "MONTH"] as const)
    for (const cycles of [1, 3])
      cases.push([`sub-${discountType}-${cycles}x${frequency}`, { kind: "SUBSCRIPTION_DISCOUNT", discountType, value: discountType === "PERCENTAGE" ? 25 : 10, cycles, frequency, code: cycles > 1 ? "WALL-SUB-XYZ" : null }]);
cases.push(["featured", { kind: "FEATURED" }]);
cases.push(["featured-not-live", { kind: "FEATURED" }]);
cases.push(["code-PERCENTAGE-not-live", { kind: "DISCOUNT_CODE", code: "WALL-TEST-ABC123", valueType: "PERCENTAGE", amount: 20 }]);
cases.push(["store-credit", { kind: "STORE_CREDIT", amount: 15 }]);
cases.push(["store-credit-expiry", { kind: "STORE_CREDIT", amount: 12.5, expiresAt: new Date("2027-01-31") }]);

mkdirSync(".email-previews/matrix", { recursive: true });
let failures = 0;
for (const [name, reward] of cases) {
  const wallLive = !name.endsWith("not-live");
  const e = submissionApprovedEmail({ ...base, reward, wallLive });
  const problems: string[] = [];
  for (const [part, body] of [["subject", e.subject], ["html", e.html], ["text", e.text]] as const) {
    if (/undefined|NaN|\[object |null(?![a-z])/.test(body)) problems.push(`${part} contains undefined/NaN/null`);
  }
  if (e.subject.length > 78) problems.push(`subject too long (${e.subject.length})`);
  const all = e.html + e.text + e.subject;
  if (reward.kind === "FEATURED") {
    if (/Your reward|How to use it|What happens next|#ecfdf5/.test(e.html)) problems.push("no-reward email has a reward card or steps");
    if (/rewards/.test(e.html)) problems.push("no-reward email mentions rewards");
    if (!e.html.includes("Visit Acme Coffee")) problems.push("no-reward email missing the store button");
  } else if (!/How to use it/.test(e.html)) problems.push("missing how-to section");
  if (/—|–/.test(all)) problems.push("contains an em/en dash");
  if (!all.includes("Verified buyer")) problems.push("doesn't mention the Verified buyer badge");
  if (wallLive) {
    if (!/You're on the wall!/.test(e.html) || !/It's on the wall in the store now/.test(e.text) || !/It&#39;s on the wall in the store now/.test(e.html)) problems.push("live wall: should say it's on the wall now");
  } else {
    if (/on the wall in the store now|You're on the wall!|you're on /i.test(all)) problems.push("wall not live yet, but email says it's on the wall");
    if (!/You're approved!/.test(e.html) || !/goes live in the store soon/.test(e.html + e.text)) problems.push("wall not live: missing the 'goes live soon' line");
  }
  if (/UGME|UG-ME/.test(e.html + e.text + e.subject)) problems.push("mentions UGME (customers should only see the brand)");
  if (!e.html.includes("/apps/social-wall/account")) problems.push("account link not on /apps/social-wall");
  writeFileSync(`.email-previews/matrix/${name}.html`, e.html);
  if (problems.length) failures++;
  console.log(`${problems.length ? "✗" : "✓"} ${name.padEnd(30)} ${e.subject}${problems.length ? `\n    ${problems.join("; ")}` : ""}`);
}
console.log(failures ? `\n${failures} template case(s) failed` : `\nAll ${cases.length} template cases OK (previews in .email-previews/matrix/)`);
process.exitCode = failures ? 1 : 0;
