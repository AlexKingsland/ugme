/**
 * "Add your own posts": the merchant uploads their own photos/videos to a wall so a
 * new wall isn't empty. Files go straight from the browser to storage (presigned
 * PUT), like customer uploads; then the post is created as approved.
 */
import { json } from "@remix-run/node";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { useLoaderData, useRevalidator } from "@remix-run/react";
import { Page, Layout, Card, Text, BlockStack, InlineStack, Button, Banner, TextField, Checkbox, Badge, ProgressBar, Box } from "@shopify/polaris";
import { useCallback, useEffect, useRef, useState } from "react";
import { authenticate } from "../../shopify.server";
import prisma from "../../db.server";
import { parseProducts, contentWord, WALL_MIN_POSTS } from "../../utils/wall-campaigns";
import { checkStorageLimit, checkSubmissionLimit, getPlan, type PlanTierKey } from "../../utils/plans.server";
import { completeBrandUpload, createBrandUpload, deleteBrandPosts, updateBrandPosts, BRAND_MAX_BYTES } from "../../utils/brand-posts.server";
import { mediaUrlsFor } from "../../utils/submission-media.server";
import { extractKeyFromContentUrl, getPresignedDownloadUrl } from "../../utils/r2.server";
import { formatBytes } from "../../utils/format";
import { stripVideoLocation } from "../../utils/video-location";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session, redirect } = await authenticate.admin(request);
  const shop = await prisma.shop.findUnique({ where: { shopDomain: session.shop }, select: { id: true, planTier: true } });
  if (!shop) return redirect("/app");
  const c = await prisma.campaign.findFirst({ where: { id: params.id, shopId: shop.id }, select: { id: true, title: true, status: true, contentType: true, productScope: true, products: true } });
  if (!c) return redirect("/app/walls");
  const tier = (shop.planTier as PlanTierKey) || "FREE";
  const [approvals, storage, posts, onWall] = await Promise.all([
    checkSubmissionLimit(shop.id, tier),
    checkStorageLimit(shop.id, tier),
    prisma.submission.findMany({
      where: { campaignId: c.id, fromBrand: true, status: "APPROVED" },
      orderBy: { createdAt: "desc" },
      take: 60,
      select: { id: true, contentType: true, contentUrl: true, thumbnailUrl: true, description: true, products: true, createdAt: true, status: true },
    }),
    prisma.submission.count({ where: { campaignId: c.id, status: "APPROVED", rightsAccepted: true } }),
  ]);
  return json({
    wall: {
      id: c.id,
      title: c.title,
      active: c.status === "ACTIVE",
      contentType: c.contentType,
      word: contentWord(c.contentType, true),
      products: c.productScope === "ALL" ? [] : parseProducts(c.products),
      onWall,
    },
    approvals: { used: approvals.used, limit: Number.isFinite(approvals.limit) ? approvals.limit : null, ok: approvals.ok, period: approvals.period },
    storage: { usedLabel: formatBytes(storage.usedBytes), limitLabel: getPlan(tier).storageLabel },
    maxBytes: BRAND_MAX_BYTES,
    posts: await Promise.all(
      posts.map(async (p) => {
        const key = p.thumbnailUrl ? extractKeyFromContentUrl(p.thumbnailUrl) : null;
        const thumb = key ? await getPresignedDownloadUrl(key, 15 * 60).catch(() => null) : p.contentType === "PHOTO" ? (await mediaUrlsFor(p)).viewUrl : null;
        return { id: p.id, contentType: p.contentType, thumb, caption: p.description, productIds: parseProducts(p.products).map((x) => x.id) };
      }),
    ),
  });
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = await prisma.shop.findUnique({ where: { shopDomain: session.shop }, select: { id: true, shopDomain: true, planTier: true } });
  if (!shop) return json({ ok: false, error: "not_found" }, { status: 404 });
  const body = await request.json();
  if (body.intent === "upload-url") {
    return json(await createBrandUpload(shop, params.id!, { name: String(body.name || "upload"), type: String(body.type || ""), size: Number(body.size || 0) }));
  }
  if (body.intent === "complete") {
    return json(
      await completeBrandUpload(shop, params.id!, {
        key: String(body.key || ""),
        expires: Number(body.expires || 0),
        token: String(body.token || ""),
        caption: String(body.caption || ""),
        productIds: Array.isArray(body.productIds) ? body.productIds.map(String) : [],
        hasPoster: !!body.hasPoster,
        durationSecs: Number(body.durationSecs || 0),
      }),
    );
  }
  if (body.intent === "update") {
    const productIds = Array.isArray(body.productIds) ? body.productIds.map(String) : [];
    return json({ ok: true, updated: await updateBrandPosts(shop, params.id!, { caption: String(body.caption || ""), productIds }) });
  }
  if (body.intent === "delete") {
    const ids = Array.isArray(body.ids) ? body.ids.map(String) : [];
    return json({ ok: true, deleted: await deleteBrandPosts(shop, params.id!, ids) });
  }
  return json({ ok: false, error: "unknown" }, { status: 400 });
};

const ERRORS: Record<string, string> = {
  too_large: "That file is too big (max 1 GB).",
  wrong_type: "This wall doesn't take that kind of file.",
  storage: "You're out of storage. Upgrade your plan or delete posts you don't need.",
  approvals: "You've used all the posts your plan includes. Upgrade, or delete posts you no longer need.",
  not_found: "This wall campaign doesn't exist any more.",
  upload_failed: "The upload didn't go through. Please try again.",
  expired: "The upload took too long. Please try again.",
  convert: "We couldn't open this photo (HEIC). Please choose a JPEG or PNG.",
};

// ── browser helpers ───────────────────────────────────────────────
const HEIC_TO = "https://cdn.jsdelivr.net/npm/heic-to@1.6.6/dist/iife/heic-to.js";
const isHeic = (f: File) => (f.type || "").toLowerCase().startsWith("image/hei") || /[.]hei[cf]$/i.test(f.name);

function loadScript(src: string) {
  return new Promise<void>((resolve, reject) => {
    if ((window as any).HeicTo) return resolve();
    const el = document.createElement("script");
    el.src = src;
    el.onload = () => resolve();
    el.onerror = () => reject(new Error("converter failed to load"));
    document.head.appendChild(el);
  });
}

async function toJpegIfHeic(file: File): Promise<File> {
  if (!isHeic(file)) return file;
  let blob: Blob | null = null;
  try {
    const bmp = await createImageBitmap(file);
    blob = await drawToJpeg(bmp, bmp.width, bmp.height, 4096);
  } catch {
    await loadScript(HEIC_TO);
    const h = (window as any).HeicTo;
    blob = await (h.heicTo || h)({ blob: file, type: "image/jpeg", quality: 0.9 });
  }
  return new File([blob!], file.name.replace(/[.]hei[cf]$/i, "") + ".jpg", { type: "image/jpeg" });
}

function drawToJpeg(src: CanvasImageSource, w: number, h: number, max: number): Promise<Blob> {
  const scale = Math.min(1, max / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.max(2, Math.round(w * scale));
  c.height = Math.max(2, Math.round(h * scale));
  c.getContext("2d")!.drawImage(src, 0, 0, c.width, c.height);
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("encode"))), "image/jpeg", 0.85));
}

/** Small JPEG poster (and duration for videos) made from the local file. */
async function makePoster(file: File): Promise<{ poster: Blob | null; durationSecs: number }> {
  const url = URL.createObjectURL(file);
  try {
    if (file.type.startsWith("image/")) {
      const img = new Image();
      img.src = url;
      await img.decode();
      return { poster: await drawToJpeg(img, img.naturalWidth, img.naturalHeight, 800), durationSecs: 0 };
    }
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    v.src = url;
    await new Promise<void>((res, rej) => {
      v.onloadeddata = () => res();
      v.onerror = () => rej(new Error("video"));
      setTimeout(() => rej(new Error("timeout")), 15000);
    });
    v.currentTime = Math.min(0.5, (v.duration || 1) / 2);
    await new Promise<void>((res) => {
      v.onseeked = () => res();
      setTimeout(res, 3000);
    });
    return { poster: await drawToJpeg(v, v.videoWidth || 720, v.videoHeight || 1280, 800), durationSecs: v.duration || 0 };
  } catch {
    return { poster: null, durationSecs: 0 };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function put(url: string, body: Blob, type: string, onProgress?: (pct: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", type);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`HTTP ${xhr.status}`)));
    xhr.onerror = () => reject(new Error("network"));
    xhr.send(body);
  });
}

type Job = { name: string; pct: number; state: "waiting" | "uploading" | "done" | "error"; error?: string };

export default function BrandPosts() {
  const { wall, approvals, storage, posts } = useLoaderData<typeof loader>();
  const revalidator = useRevalidator();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  // Files picked or dropped wait here (with previews) until "Add to wall"
  const [pending, setPending] = useState<Array<{ file: File; url: string; id: number }>>([]);
  const nextId = useRef(0);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  useEffect(() => () => pendingRef.current.forEach((p) => URL.revokeObjectURL(p.url)), []);
  const addFiles = useCallback((files: File[]) => {
    setJobs((js) => (js.some((j) => j.state === "uploading" || j.state === "waiting") ? js : []));
    setPending((ps) => [...ps, ...files.map((file) => ({ file, url: URL.createObjectURL(file), id: nextId.current++ }))]);
  }, []);
  const removePending = useCallback((id: number) => {
    setPending((ps) => {
      const gone = ps.find((p) => p.id === id);
      if (gone) URL.revokeObjectURL(gone.url);
      return ps.filter((p) => p.id !== id);
    });
  }, []);
  // Caption + linked products are shared by your posts on this wall; start from what they have now
  const initialCaption = posts.length && posts.every((p) => (p.caption || "") === (posts[0].caption || "")) ? posts[0].caption || "" : "";
  const sameProducts = posts.length > 0 && posts.every((p) => [...p.productIds].sort().join() === [...posts[0].productIds].sort().join());
  const initialProducts = sameProducts ? posts[0].productIds : wall.products.length === 1 ? [wall.products[0].id] : [];
  const initialKey = `${initialCaption}|${[...initialProducts].sort().join()}`;
  const [caption, setCaption] = useState(initialCaption);
  const [productIds, setProductIds] = useState<string[]>(initialProducts);
  // After a save the loader returns the new values — start from them again
  useEffect(() => {
    setCaption(initialCaption);
    setProductIds(initialProducts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialKey]);
  const detailsChanged = posts.length > 0 && (caption.trim() !== initialCaption.trim() || [...productIds].sort().join() !== [...initialProducts].sort().join());
  const [jobs, setJobs] = useState<Job[]>([]);
  const busy = jobs.some((j) => j.state === "uploading" || j.state === "waiting");
  const accept = wall.contentType === "VIDEO" ? "video/*" : wall.contentType === "PHOTO" ? "image/*,.heic,.heif" : "video/*,image/*,.heic,.heif";

  const post = useCallback(async (payload: Record<string, unknown>) => {
    const res = await fetch(`/app/walls/${wall.id}/posts?_data=brand-posts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return res.json();
  }, [wall.id]);

  const upload = useCallback(async (files: File[]) => {
    setJobs(files.map((f) => ({ name: f.name, pct: 0, state: "waiting" })));
    const update = (i: number, patch: Partial<Job>) => setJobs((js) => js.map((j, k) => (k === i ? { ...j, ...patch } : j)));
    for (let i = 0; i < files.length; i++) {
      update(i, { state: "uploading" });
      try {
        let file: File;
        try {
          file = await toJpegIfHeic(files[i]);
          file = await stripVideoLocation(file).catch(() => file); // drop where the video was filmed
        } catch {
          throw new Error("convert");
        }
        const start = await post({ intent: "upload-url", name: file.name, type: file.type, size: file.size });
        if (!start.ok) throw new Error(start.error || "upload_failed");
        const { poster, durationSecs } = await makePoster(file);
        await put(start.uploadUrl, file, file.type || "application/octet-stream", (pct) => update(i, { pct }));
        let hasPoster = false;
        if (poster) hasPoster = await put(start.posterUploadUrl, poster, "image/jpeg").then(() => true, () => false);
        const done = await post({ intent: "complete", key: start.key, expires: start.expires, token: start.token, caption, productIds, hasPoster, durationSecs });
        if (!done.ok) throw new Error(done.error || "upload_failed");
        update(i, { state: "done", pct: 100 });
      } catch (e) {
        const code = e instanceof Error ? e.message : "upload_failed";
        update(i, { state: "error", error: ERRORS[code] || ERRORS.upload_failed });
      }
    }
    revalidator.revalidate();
  }, [caption, productIds, post, revalidator]);

  // Existing posts the merchant has ×'d — removed when they save
  const [removing, setRemoving] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const dirty = pending.length > 0 || removing.length > 0 || detailsChanged;
  const discard = useCallback(() => {
    pending.forEach((p) => URL.revokeObjectURL(p.url));
    setPending([]);
    setRemoving([]);
    setCaption(initialCaption);
    setProductIds(initialProducts);
    setSaveError(null);
  }, [pending, initialCaption, initialProducts]);
  const save = useCallback(async () => {
    setSaving(true);
    setSaveError(null);
    try {
      if (detailsChanged) {
        const res = await post({ intent: "update", caption, productIds });
        if (!res.ok) throw new Error("update");
      }
      if (removing.length) {
        const res = await post({ intent: "delete", ids: removing });
        if (!res.ok) throw new Error("delete");
        setRemoving([]);
      }
      const files = pending.map((p) => p.file);
      if (files.length) {
        pending.forEach((p) => URL.revokeObjectURL(p.url));
        setPending([]);
        await upload(files);
      } else {
        revalidator.revalidate();
      }
    } catch {
      setSaveError("Couldn't save your changes. Please try again.");
    } finally {
      setSaving(false);
    }
  }, [pending, removing, detailsChanged, caption, productIds, post, upload, revalidator]);
  const shown = posts.filter((p) => !removing.includes(p.id));
  const changes = [pending.length && `${pending.length} to add`, removing.length && `${removing.length} to remove`, detailsChanged && "caption or products changed"].filter(Boolean).join(" · ");
  const tile = { position: "relative" as const, display: "block", height: 160, minWidth: 90, maxWidth: "100%", borderRadius: 10, overflow: "hidden", background: "var(--p-color-bg-surface-secondary)" };
  const xButton = (label: string, onClick: () => void) => (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClick();
      }}
      style={{ position: "absolute", top: 6, right: 6, width: 26, height: 26, borderRadius: 999, border: 0, background: "rgba(0,0,0,.7)", color: "#fff", cursor: "pointer", fontSize: 16, lineHeight: "26px", padding: 0, zIndex: 1 }}
    >
      ×
    </button>
  );

  return (
    <Page backAction={{ content: wall.title, url: `/app/walls/${wall.id}` }} title="Add your own posts" subtitle={wall.title}>
      <Layout>
        <Layout.Section>
          <BlockStack gap="400">
            <Card>
              <BlockStack gap="400">
                <Text as="p">
                  Fill a new wall with your own {wall.word}. Once you save, they go live straight away with a <b>From the brand</b>{" "}
                  label, so shoppers can tell them apart from verified buyers' posts.
                </Text>
                {wall.onWall < WALL_MIN_POSTS && (
                  <Banner tone="info">
                    A wall shows on your store once it has <b>{WALL_MIN_POSTS} approved posts</b>. This one has {wall.onWall} — add{" "}
                    {WALL_MIN_POSTS - wall.onWall} more to get it live.
                  </Banner>
                )}
                {!approvals.ok && (
                  <Banner tone="warning" action={{ content: "Upgrade plan", url: "/app/settings/billing" }}>
                    You've used all the posts your plan includes. Upgrade, or delete posts you no longer need, to add more.
                  </Banner>
                )}
                <TextField label="Caption (optional)" value={caption} onChange={setCaption} maxLength={300} showCharacterCount autoComplete="off" helpText="Shown with your posts on this wall. Click Save to update them." />
                {wall.products.length > 0 && (
                  <BlockStack gap="100">
                    <Text as="p" variant="bodyMd" fontWeight="medium">Link products (optional)</Text>
                    {wall.products.map((p) => (
                      <Checkbox
                        key={p.id}
                        label={p.title}
                        checked={productIds.includes(p.id)}
                        onChange={(on) => setProductIds((ids) => (on ? [...ids, p.id] : ids.filter((x) => x !== p.id)))}
                      />
                    ))}
                  </BlockStack>
                )}
                <input
                  ref={inputRef}
                  type="file"
                  multiple
                  accept={accept}
                  style={{ display: "none" }}
                  onChange={(e) => {
                    const files = Array.from(e.target.files || []);
                    e.target.value = "";
                    if (files.length) addFiles(files);
                  }}
                />
                <div
                  data-testid="brand-drop"
                  onDragOver={(e) => {
                    if (busy || !approvals.ok || !Array.from(e.dataTransfer.types).includes("Files")) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "copy";
                    setDragging(true);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    if (busy || !approvals.ok) return;
                    const files = Array.from(e.dataTransfer.files || []);
                    if (files.length) addFiles(files);
                  }}
                  style={{
                    border: `2px dashed ${dragging ? "#005bd3" : "#c9cccf"}`,
                    background: dragging ? "#f0f6ff" : "transparent",
                    borderRadius: 12,
                    padding: 16,
                    transition: "border-color .15s, background .15s",
                  }}
                >
                  <InlineStack gap="300" blockAlign="center">
                    <Button variant="primary" onClick={() => inputRef.current?.click()} disabled={busy || saving || !approvals.ok}>
                      {pending.length ? "Choose more" : `Choose ${wall.word}`}
                    </Button>
                    <Text as="span" variant="bodySm" tone="subdued">
                      or drag them here · {approvals.limit == null ? "Unlimited posts" : `${approvals.used} of ${approvals.limit} posts used${approvals.period === "month" ? " this month" : ""}`} · {storage.usedLabel} of {storage.limitLabel}
                    </Text>
                  </InlineStack>
                </div>
              </BlockStack>
            </Card>

            <Card>
              <BlockStack gap="300">
                <Text as="h2" variant="headingMd">{`Your posts on this wall (${shown.length + pending.length})`}</Text>
                {shown.length + pending.length === 0 ? (
                  <Text as="p" tone="subdued">{`None yet. Choose ${wall.word} above — they'll show here before you save.`}</Text>
                ) : (
                  // Each post at its own shape, like on the wall (no cropping)
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
                    {pending.map((p) => (
                      <div key={`new-${p.id}`} style={{ ...tile, outline: "2px dashed #005bd3", outlineOffset: -2 }} title={p.file.name}>
                        {p.file.type.startsWith("video/") ? (
                          <video src={p.url} muted playsInline preload="metadata" style={{ height: "100%", width: "auto", maxWidth: "100%", display: "block" }} />
                        ) : /hei[cf]$/i.test(p.file.name) || /hei[cf]/i.test(p.file.type) ? (
                          <div style={{ height: "100%", width: 120, display: "flex", alignItems: "center", justifyContent: "center", padding: 8, fontSize: 11, textAlign: "center", wordBreak: "break-all" }}>{p.file.name}</div>
                        ) : (
                          <img src={p.url} alt="" style={{ height: "100%", width: "auto", maxWidth: "100%", objectFit: "contain", display: "block" }} />
                        )}
                        <span style={{ position: "absolute", left: 6, top: 6, background: "#005bd3", color: "#fff", borderRadius: 999, fontSize: 11, padding: "2px 8px", fontWeight: 600 }}>New</span>
                        {!saving && !busy && xButton(`Remove ${p.file.name}`, () => removePending(p.id))}
                      </div>
                    ))}
                    {shown.map((p) => (
                      <a key={p.id} href={`/app/library/${p.id}`} style={tile} title={p.caption || ""}>
                        {p.thumb ? (
                          <img src={p.thumb} alt="" style={{ height: "100%", width: "auto", maxWidth: "100%", objectFit: "contain", display: "block" }} />
                        ) : (
                          <div style={{ width: 128, height: "100%" }} />
                        )}
                        {p.contentType === "VIDEO" && <span style={{ position: "absolute", right: 6, bottom: 6, background: "rgba(0,0,0,.6)", color: "#fff", borderRadius: 999, fontSize: 11, padding: "2px 7px" }}>Video</span>}
                        {!saving && !busy && xButton("Remove from wall", () => setRemoving((r) => [...r, p.id]))}
                      </a>
                    ))}
                  </div>
                )}
                {jobs.length > 0 && (
                  <BlockStack gap="200">
                    {jobs.map((j, i) => (
                      <BlockStack key={i} gap="100">
                        <InlineStack align="space-between" blockAlign="center">
                          <Text as="span" variant="bodySm" truncate>{j.name}</Text>
                          {j.state === "done" ? <Badge tone="success">Added</Badge> : j.state === "error" ? <Badge tone="critical">Failed</Badge> : <Text as="span" variant="bodySm" tone="subdued">{j.state === "waiting" ? "Waiting" : `${j.pct}%`}</Text>}
                        </InlineStack>
                        {j.state === "uploading" && <ProgressBar progress={j.pct} size="small" />}
                        {j.error && <Text as="p" variant="bodySm" tone="critical">{j.error}</Text>}
                      </BlockStack>
                    ))}
                  </BlockStack>
                )}
                {saveError && <Text as="p" variant="bodySm" tone="critical">{saveError}</Text>}
                <InlineStack gap="200" blockAlign="center" align="end">
                  {dirty && <Text as="span" variant="bodySm" tone="subdued">{changes}</Text>}
                  {dirty && <Button onClick={discard} disabled={saving || busy}>Discard</Button>}
                  <Button variant="primary" onClick={() => void save()} loading={saving || busy} disabled={!dirty || (!approvals.ok && pending.length > 0)}>
                    Save
                  </Button>
                </InlineStack>
              </BlockStack>
            </Card>
          </BlockStack>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
