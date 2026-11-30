# Social Wall — App Store submission kit

Status as of Nov 27, 2026 (Partner Dashboard → Social Wall → Distribution → App Store review).

## Where the review page stands

| Step | Status | What's needed |
|---|---|---|
| Queries supported API versions | Done | — |
| Requirement issues with configuration | Done | — |
| Emergency contact | Done | — |
| Listing content (English) | Started, incomplete | Paste the copy below, add screenshots + demo video, privacy policy URL (https://social-wall.cloverkitstudio.com/privacy) |
| Protected customer data request | Draft, 0 of 16 data-protection questions answered | Answer the questions (suggested answers below) and save |
| Automated checks (install/auth, compliance webhooks, HMAC, TLS) | Not run | Deploy first (see "Before you press Run"), then Run — checks expire after 30 days, so do it last |
| Capabilities / embedded app checks | Not started | Select capabilities: embedded app, theme app extension, app proxy, billing |
| **Submission limit** | **Blocked** | "Your organization has reached its app submission limit." Another app in the Cloverkit org is in review or counts against the limit — withdraw/finish it or contact Partner Support before you can submit |

### Before you press "Run" on the automated checks
1. Merge `dev` → `master` so Render deploys the new code (privacy webhooks, report, removal, etc.).
2. `shopify app deploy --config shopify.app.toml` — pushes the new webhook subscriptions (compliance, app/uninstalled, app/scopes_update) to the production app.
3. On Render set: `SW_LEGAL_NAME`, `SW_ADDRESS`, `SW_PRIVACY_EMAIL`, `ALERT_EMAIL`. Confirm `BILLING_TEST=false` and `COUNT_TEST_ORDERS=false` (dev stores still get test charges automatically).

---

## Listing copy (paste into the listing form)

**App name:** Social Wall

**App introduction (≤100 chars):**
Turn verified buyers' photos and videos into an interactive wall that sells your products.

**App details (≤500 chars):**
Social Wall collects photos and videos from customers who actually bought from you, and shows the best ones on an interactive 3D wall in your store. Shoppers explore real people using your products, tap a post to watch it, and add the product to their cart right from the post. You approve every post, can reward customers with a discount code or store credit, and see the sales your wall drives. Every post comes with usage rights for your social media and ads.

**Feature list (≤80 chars each):**
- Verified buyers only — every post comes from a real order
- Interactive wall block for any Online Store 2.0 theme, no code
- Shop the post: product cards with Add to cart in the viewer
- Approve every post; reward with discount codes or store credit
- Usage rights included: reuse posts on social media and in ads
- Sales analytics: revenue driven by the wall, post by post

**Pricing:**
- Free — $0: 100 posts on your walls, 1 GB storage, every feature
- Standard — $7.99 / 30 days: 1,000 posts, 10 GB storage, every feature
- Pro — $24.99 / 30 days: 10,000 posts, 100 GB storage, every feature
(Limit is whichever runs out first. Deleting a post frees its slot.)

**Search terms:** UGC, customer photos, social proof, video reviews, shoppable wall

**Categories:** Marketing and conversion → Social proof (primary); Store design → Image gallery (secondary)

**Support:** support email = the Cloverkit support address
**Privacy policy URL:** https://social-wall.cloverkitstudio.com/privacy

**Public pages (served by the app itself — no separate website):**
- Privacy Policy — https://social-wall.cloverkitstudio.com/privacy
- Merchant Terms of Service (incl. data processing terms) — https://social-wall.cloverkitstudio.com/terms
- Copyright & Content Policy — https://social-wall.cloverkitstudio.com/content-policy
- Security & incident response — https://social-wall.cloverkitstudio.com/security
Wording lives in `app/utils/legal-pages.ts`; company details come from `SW_LEGAL_NAME`, `SW_ADDRESS`, `SW_PRIVACY_EMAIL`.

**Screenshots (1600×900, 3–6):**
1. The wall on a storefront home page with a heading (desktop)
2. A post open in the viewer with the product card and Add to cart
3. The customer share page on a phone (verified buyer, terms, upload)
4. Admin Dashboard (live walls, waiting for review, sales)
5. Reviewing a submission (approve / reward)
6. Analytics (wall revenue chart)

**Demo video (screencast, 2–3 min):** install → create a wall campaign → add the block in the theme editor → customer shares from their order → approve → post appears on the wall → shopper adds to cart from the post.

---

## Testing instructions for the reviewer

1. Install the app on the review store and approve the requested access.
2. You land on Overview. Click **Create wall campaign**: pick **All products**, keep the default ask, choose **No reward**, accept the Submission Terms on step 2, then **Activate**.
3. Click **Add to theme**. In the theme editor, add the **Social Wall** app block to the home page, choose your wall in **Wall campaign**, and save.
4. A new wall stays hidden until it has 5 posts. To see it filled in right away, open the wall in the app → **Add your own posts** and upload a few photos (these show as "From the brand").
5. Visit the storefront: the wall drifts slowly; click **Explore** (bottom of the wall) to explore it full screen, click a post to view it and use **Add to cart**.
6. To submit as a customer: place a test order with a customer account, sign in to that account on the storefront, click **Get featured** on the wall, upload a photo, tick the terms and share.
7. Back in the app: **Submissions** → open the new post → **Approve**. It appears on the wall within a minute.
8. **Plan & billing**: upgrading creates a test charge on development stores.

Demo store with posts already set up: _(add the store URL and password here)_

---

## Protected customer data — suggested answers

Requested access (already saved in the draft): Level 1 customer data (App functionality, Analytics); Level 2 names and email (App functionality). Phone and address: not requested — correct, the app doesn't use them.

**Why does your app need customer or store visitor data?** To confirm that the person sharing a photo or video bought one of the wall's products (verified buyers only), to link each post to the product they bought, and to report the sales the wall drives (orders that include products added or viewed from the wall).

**Why does your app need first and last names?** Customers can choose to show their first name with their post on the wall. The name is read from their Shopify customer profile only when they opt in; only the first name and last initial are shown.

**Why does your app need email addresses?** To identify the customer's submissions and email them about their post (received, approved, reward details), and so the store can contact them about removal requests.

| Question | Suggested answer | Why it's true for Social Wall |
|---|---|---|
| Process the minimum personal data? | Yes | Only email, Shopify customer ID, opt-in first name, and the products on their orders |
| Tell merchants what you process and why? | Yes | Privacy Policy (/privacy) + Submission Terms shown in wall setup |
| Limit use to that purpose? | Yes | Data is only used to run the wall and its emails; never sold or used to market Social Wall |
| Privacy and data protection agreements with merchants? | Yes | Merchant Terms section 5, "Data processing" (/terms) |
| Respect customers' consent decisions? | Yes | Customers opt in to sharing and to showing their name; they can remove posts anytime |
| Respect opt-out of data sale? | Yes | No personal data is sold |
| Automated decision-making with legal effects? | Not applicable / Yes | No automated decisions — merchants approve every post |
| Retention periods? | Yes | Order records 60 days (ORDER_RETENTION_DAYS); posts until deleted by customer or merchant; everything deleted 48h after uninstall (shop/redact) |
| Encrypt at rest and in transit? | Yes | TLS everywhere; Render Postgres and Cloudflare R2 encrypt at rest — **confirm in each provider's settings** |
| Encrypt backups? | Yes | Render-managed Postgres backups are encrypted — **confirm on your Render plan** |
| Separate test and production data? | Yes | Separate dev app, dev database and `ugme-dev` bucket |
| Data loss prevention strategy? | Yes | Managed Postgres backups, R2 durability — **check backups exist on your Render Postgres plan** |
| Limit staff access? | Yes | Only you have access to Render, R2 and the database |
| Strong staff passwords? | Yes | Use 2FA on Render, Cloudflare, Shopify Partners, GitHub |
| Log access to personal data? | Yes | Render logs requests; server errors logged as JSON |
| Security incident response policy? | Yes | /security — contain, assess, notify stores within 72h where required |

Answer only what's true for your setup — these are your attestations.

---

## Still on you (no code)
- Lawyer review of the public pages (/privacy, /terms, /content-policy, /security) as well as the Submission Terms
- Fill `SW_LEGAL_NAME`, `SW_ADDRESS`, `SW_PRIVACY_EMAIL`, `ALERT_EMAIL` on Render (and `.env` for dev)
- Lawyer review of the Submission Terms
- Resolve the organization's app submission limit
- Screenshots + demo video
