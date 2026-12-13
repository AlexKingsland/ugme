/**
 * Theme block checks (scripts/templates/ugme-canvas.block.liquid).
 *
 *   npm run test:theme-block
 *
 * Shopify only validates a block's schema when the extension is uploaded (npm run dev /
 * deploy), and `shopify theme check` doesn't catch everything — e.g. an unknown font
 * handle as a font_picker default. These checks catch those mistakes before the upload.
 */
import { readFileSync } from "node:fs";

const SRC = "scripts/templates/ugme-canvas.block.liquid"; // + app network access below
const liquid = readFileSync(SRC, "utf8");

let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (ok) console.log(`✓ ${name}`);
  else {
    failures++;
    console.log(`✗ ${name}${detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
  }
};

const m = liquid.match(/{%-?\s*schema\s*-?%}([\s\S]*?){%-?\s*endschema\s*-?%}/);
check("block has a schema", !!m);
let schema: any = {};
try {
  schema = JSON.parse(m![1]);
  check("schema is valid JSON", true);
} catch (e) {
  check("schema is valid JSON", false, String(e));
}
const settings: any[] = schema.settings ?? [];
const inputs = settings.filter((s) => s.type !== "header" && s.type !== "paragraph");

// Setting types an app block may use (https://shopify.dev/docs/storefronts/themes/architecture/settings/input-settings)
const TYPES = new Set([
  "header", "paragraph", "checkbox", "number", "radio", "range", "select", "text", "textarea",
  "article", "blog", "collection", "collection_list", "color", "color_background", "color_scheme",
  "color_scheme_group", "font_picker", "html", "image_picker", "inline_richtext", "link_list",
  "liquid", "metaobject", "metaobject_list", "page", "product", "product_list", "richtext",
  "text_alignment", "url", "video", "video_url",
]);
const badTypes = settings.filter((s) => !TYPES.has(s.type)).map((s) => s.type);
check("every setting type is one Shopify accepts", badTypes.length === 0, badTypes);

const ids = inputs.map((s) => s.id);
check("every input setting has an id", ids.every(Boolean));
check("setting ids are unique", new Set(ids).size === ids.length, ids);
check("every input setting has a label", inputs.every((s) => typeof s.label === "string" && s.label.trim()));

// Ranges: Shopify rejects defaults outside min..max, off-step defaults, and more than 101 steps
for (const s of inputs.filter((x) => x.type === "range")) {
  const steps = (s.max - s.min) / s.step;
  const okDefault = s.default >= s.min && s.default <= s.max && Number.isInteger(+((s.default - s.min) / s.step).toFixed(6));
  check(`range "${s.id}": default ${s.default} fits ${s.min}–${s.max} step ${s.step}, ≤ 101 steps`, okDefault && steps <= 101 && Number.isInteger(+steps.toFixed(6)), s);
}

// Selects: options need value + label, the default must be one of them
for (const s of inputs.filter((x) => x.type === "select" || x.type === "radio")) {
  const values = (s.options ?? []).map((o: any) => o.value);
  const ok = values.length >= 2 && (s.options ?? []).every((o: any) => typeof o.value === "string" && o.value && typeof o.label === "string" && o.label) && values.includes(s.default);
  check(`${s.type} "${s.id}": options are valid and the default is one of them`, ok, s);
}
// Font pickers (none today): Shopify rejects anything but a real font handle as the default —
// system fonts are system_ui / sans_serif (+ _n4/_i4/_n7/_i7), serif, mono ("sans-serif_n4" fails)
const SYSTEM = new Set(["serif", "mono", ...["system_ui", "sans_serif"].flatMap((f) => ["n4", "i4", "n7", "i7"].map((v) => `${f}_${v}`))]);
for (const s of inputs.filter((x) => x.type === "font_picker")) {
  const d = String(s.default ?? "");
  const ok = SYSTEM.has(d) || (/^[a-z0-9]+(_[a-z0-9]+)*_[ni][1-9]$/.test(d) && !/^(system|sans|serif|mono)/.test(d));
  check(`font_picker "${s.id}": default "${d}" is a valid font handle`, ok);
}
const font = inputs.find((s) => s.id === "font_source");
check('font: a "Default" / "Match my theme" dropdown, Default selected', font?.type === "select" && font.default === "default" && JSON.stringify(font.options.map((o: any) => [o.value, o.label])) === JSON.stringify([["default", "Default"], ["theme", "Match my theme"]]), font);

// Every block.settings.X the markup uses exists in the schema
const markup = liquid.slice(0, m?.index ?? liquid.length);
const used = [...new Set([...markup.matchAll(/block\.settings\.([a-z0-9_]+)/g)].map((x) => x[1]))];
const missing = used.filter((u) => !ids.includes(u));
check("every block.settings.* used in the markup is defined", missing.length === 0, missing);
const unused = ids.filter((id) => !used.includes(id));
check("every setting is used by the markup", unused.length === 0, unused);

// Settings we removed on purpose stay removed; fixed values stay fixed
const REMOVED = ["min_posts", "below_min", "banner_text", "show_share", "share_label", "heading", "density", "show_hint", "corner_radius", "font"];
check("removed settings are gone", REMOVED.every((r) => !ids.includes(r)), REMOVED.filter((r) => ids.includes(r)));
check('minimum posts fixed at 5 (data-min-posts="5")', /data-min-posts="5"/.test(markup));
check('density fixed at 7 (data-density="7")', /data-density="7"/.test(markup));
check("no data attributes for removed settings", !/data-(share|share-label|show-hint|below-min|banner-text)=/.test(markup));
check("font choice reaches the bundle (data-font-source)", /data-font-source="\{\{ block\.settings\.font_source/.test(markup));
check("the wall region has an accessible name (role=region needs one to be a landmark)", /role="region"\s+aria-label="[^"{]+"/.test(markup));
check("no font files to download (no font_face)", !/font_face/.test(markup));

// Liquid tags balance (a missing endif fails the upload)
const count = (re: RegExp) => (markup.match(re) || []).length;
check("if / endif balance", count(/{%-?\s*if\b/g) === count(/{%-?\s*endif\b/g));
check("comment / endcomment balance", count(/{%-?\s*comment\b/g) === count(/{%-?\s*endcomment\b/g));

// ── Network access (shopify.app.toml) ──
// Apps with a theme block or app proxy must list every outside server their storefront code
// contacts, or `shopify app deploy` refuses the version.
for (const cfg of ["shopify.app.toml", "shopify.app.dev.toml"]) {
  const toml = readFileSync(cfg, "utf8");
  const section = toml.match(/\n\[network_access\]\n([\s\S]*?)(?=\n\[|$)/)?.[1] ?? "";
  const sources = [...(section.match(/allowed_sources\s*=\s*\[([\s\S]*?)\]/)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  check(`${cfg}: declares [network_access] allowed_sources`, section.length > 0 && /allowed_sources\s*=/.test(section), section.slice(0, 80));
  check(`${cfg}: sources are lowercase https origins (no path, no trailing slash)`, sources.every((o) => /^https:\/\/[a-z0-9.*-]+(:\d+)?$/.test(o)), sources);
  check(`${cfg}: no Shopify domains listed (Shopify-served files are left out)`, !sources.some((o) => /shopify|myshopify/.test(o)), sources);
  // Every outside script the share page loads must be listed
  const proxy = readFileSync("app/utils/proxy-routes.server.ts", "utf8") + readFileSync("app/utils/proxy-layout.server.ts", "utf8");
  const hardcoded = [...new Set([...proxy.matchAll(/["'`](https:\/\/[a-z0-9.-]+)\/[^"'`]*\.js["'`]/g)].map((m) => m[1]))];
  check(`${cfg}: share-page scripts from other servers are listed (${hardcoded.join(", ") || "none"})`, hardcoded.every((h) => sources.includes(h)), { hardcoded, sources });
}
{
  // Production media domain must match what Render serves (MEDIA_PUBLIC_BASE_URL)
  const render = readFileSync("render.yaml", "utf8");
  const media = render.match(/key: MEDIA_PUBLIC_BASE_URL\s+value:\s*(\S+)/)?.[1];
  const prod = readFileSync("shopify.app.toml", "utf8");
  check("production allows the media domain from render.yaml", !!media && prod.includes(`"${media.replace(/\/+$/, "")}"`), media);
  check("production allows the production R2 bucket for direct uploads", /"https:\/\/social-wall-prod\.[0-9a-f]{32}\.r2\.cloudflarestorage\.com"/.test(prod));
}

console.log(failures ? `\n✗ ${failures} theme block check(s) failed` : "\nAll theme block checks passed");
process.exitCode = failures ? 1 : 0;
