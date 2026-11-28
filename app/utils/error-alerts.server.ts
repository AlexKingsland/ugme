/**
 * Server error alerts.
 *
 * Every unexpected server error is logged as one JSON line (searchable in Render's
 * logs). If ALERT_EMAIL is set, the same error is also emailed — at most once per
 * error every 30 minutes and 30 emails a day, so an outage can't flood the inbox.
 */
import { sendEmail } from "./email/mailer.server";

const lastSent = new Map<string, number>();
let day = "";
let sentToday = 0;
const QUIET_MS = 30 * 60 * 1000;
const DAILY_MAX = 30;

function signature(err: unknown): string {
  const e = err instanceof Error ? err : new Error(String(err));
  const frame = (e.stack || "").split("\n").find((l) => l.includes("/app/") || l.includes("/build/")) || "";
  return `${e.name}: ${e.message.slice(0, 120)} @ ${frame.trim().slice(0, 160)}`;
}

export function reportError(err: unknown, context: Record<string, unknown> = {}): void {
  const e = err instanceof Error ? err : new Error(String(err));
  console.error(
    JSON.stringify({ level: "error", at: new Date().toISOString(), message: e.message, name: e.name, stack: e.stack, ...context }),
  );

  const to = process.env.ALERT_EMAIL?.trim();
  if (!to || process.env.NODE_ENV !== "production") return;
  const sig = signature(e);
  const now = Date.now();
  if ((lastSent.get(sig) ?? 0) > now - QUIET_MS) return;
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) {
    day = today;
    sentToday = 0;
  }
  if (sentToday >= DAILY_MAX) return;
  lastSent.set(sig, now);
  sentToday++;
  const text = [`${e.name}: ${e.message}`, "", ...Object.entries(context).map(([k, v]) => `${k}: ${String(v)}`), "", e.stack || ""].join("\n");
  sendEmail({
    to,
    subject: `[Social Wall] Server error: ${e.message.slice(0, 80)}`,
    text,
    html: `<pre style="font:12px/1.5 ui-monospace,Menlo,monospace;white-space:pre-wrap">${text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)}</pre>`,
    tags: { type: "server_error" },
  }).catch((mailErr) => console.error("[alerts] couldn't send alert email", mailErr));
}

let installed = false;
/** Catch errors that escape every request handler (once per process). */
export function installProcessErrorHandlers() {
  if (installed) return;
  installed = true;
  process.on("unhandledRejection", (reason) => reportError(reason, { source: "unhandledRejection" }));
  process.on("uncaughtException", (err) => reportError(err, { source: "uncaughtException" }));
}
