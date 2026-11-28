/**
 * Tiny in-memory S3 stand-in for the test suites (path-style requests).
 * Supports PUT, GET, HEAD, DELETE, CopyObject, ListObjectsV2 and DeleteObjects —
 * enough for the app's R2 code. Start it, then set R2_ENDPOINT to its url
 * BEFORE importing app code.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";

export async function startS3Mock() {
  const objects = new Map<string, { body: Buffer; type: string }>();
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks);
    const url = new URL(req.url || "/", "http://x");
    const [, , ...rest] = url.pathname.split("/"); // /<bucket>/<key...>
    const key = decodeURIComponent(rest.join("/"));
    const xml = (s: string, status = 200) => {
      res.writeHead(status, { "Content-Type": "application/xml" });
      res.end(`<?xml version="1.0" encoding="UTF-8"?>${s}`);
    };
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

    if (req.method === "GET" && !key && url.searchParams.get("list-type") === "2") {
      const prefix = url.searchParams.get("prefix") || "";
      const keys = [...objects.keys()].filter((k) => k.startsWith(prefix)).sort();
      return xml(
        `<ListBucketResult><IsTruncated>false</IsTruncated><KeyCount>${keys.length}</KeyCount>` +
          keys.map((k) => `<Contents><Key>${esc(k)}</Key><Size>${objects.get(k)!.body.length}</Size></Contents>`).join("") +
          `</ListBucketResult>`,
      );
    }
    if (req.method === "POST" && url.searchParams.has("delete")) {
      for (const m of body.toString().matchAll(/<Key>([\s\S]*?)<\/Key>/g)) {
        objects.delete(m[1].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"));
      }
      return xml(`<DeleteResult></DeleteResult>`);
    }
    if (req.method === "PUT") {
      const src = req.headers["x-amz-copy-source"];
      if (src) {
        const srcKey = decodeURIComponent(String(src)).replace(/^\/?[^/]+\//, "");
        const o = objects.get(srcKey);
        if (!o) return xml(`<Error><Code>NoSuchKey</Code></Error>`, 404);
        objects.set(key, { ...o });
        return xml(`<CopyObjectResult><ETag>"x"</ETag></CopyObjectResult>`);
      }
      objects.set(key, { body, type: String(req.headers["content-type"] || "application/octet-stream") });
      res.writeHead(200, { ETag: '"x"' });
      return res.end();
    }
    const o = objects.get(key);
    if (req.method === "DELETE") {
      objects.delete(key);
      res.writeHead(204);
      return res.end();
    }
    if (!o) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, { "Content-Type": o.type, "Content-Length": o.body.length });
    return res.end(req.method === "HEAD" ? undefined : o.body);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, objects, close: () => new Promise<void>((r) => server.close(() => r())) };
}
