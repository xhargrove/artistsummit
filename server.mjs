import { createServer } from "node:http";
import { createReadStream, readFileSync } from "node:fs";
import { statSync } from "node:fs";
import { dirname, extname, join, resolve, sep } from "node:path";
import { homedir } from "node:os";
import { mkdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { openDB, save, saveApplication } from "./api.mjs";
import { openPostgres } from "./db.mjs";
import {
  adminSecretOk,
  listListings,
  publishedCatalog,
  saveListing,
  setPublished,
} from "./ticketing.mjs";
import {
  createLiveSender,
  createMailProvider,
  deliverOutbox,
  liveSettingsReady,
  localUnsubscribeSecret,
  queueApplicationConfirmation,
  queueConfirmation,
  readUnsubscribe,
  senderSettings,
  suppress,
  unsubscribePage,
} from "./mail.mjs";
import {
  applyPaymentEvent,
  checkoutPage,
  createCheckout,
  listOffers,
  orderStatus,
  parseCatalog,
  resultPage,
  webhookSignatureOk,
} from "./checkout.mjs";
import { handleAdmin, handlePublicOffice } from "./office-routes.mjs";
import { ensureOffice } from "./office.mjs";

export const BODY_LIMIT = 4096;

const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

function reply(res, status, extra = {}) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extra,
  };
  res.writeHead(status, headers);
  res.end(JSON.stringify({ ok: status === 200 }));
}

export function createLimiter(max, windowMs) {
  const hits = new Map();
  return (ip) => {
    const now = Date.now();
    const recent = (hits.get(ip) ?? []).filter((time) => now - time < windowMs);
    if (recent.length >= max) {
      hits.set(ip, recent);
      const retryAfter = Math.max(1, Math.ceil((windowMs - (now - recent[0])) / 1000));
      return { ok: false, retryAfter };
    }
    recent.push(now);
    hits.set(ip, recent);
    return { ok: true };
  };
}

function clientIp(req, trustProxy) {
  if (trustProxy) {
    const forwarded = req.headers["x-forwarded-for"];
    if (typeof forwarded === "string" && forwarded.trim()) {
      return forwarded.split(",")[0].trim();
    }
  }
  return req.socket.remoteAddress || "unknown";
}

function originAllowed(req, allowedOrigins) {
  const origin = req.headers.origin;
  if (typeof origin !== "string" || !origin) return false;
  const host = req.headers.host;
  if (host && (origin === `http://${host}` || origin === `https://${host}`)) return true;
  return allowedOrigins.has(origin);
}

function safeFile(root, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const target = resolve(root, `.${decoded}`);
  if (target !== root && !target.startsWith(root + sep)) return null;
  return target;
}

function serveStatic(req, res, root) {
  if (!root || (req.method !== "GET" && req.method !== "HEAD")) return false;
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const file = safeFile(root, url.pathname);
  if (!file) {
    reply(res, 404);
    return true;
  }
  let path = file;
  try {
    let info;
    try {
      const stat = statSync(path);
      if (stat.isDirectory()) path = join(path, "index.html");
      info = statSync(path);
    } catch {
      if (extname(path) || url.pathname.startsWith("/api/")) {
        reply(res, 404);
        return true;
      }
      path = join(root, "index.html");
      info = statSync(path);
    }
    if (!info.isFile() && !extname(path)) {
      path = join(root, "index.html");
      info = statSync(path);
    }
    if (!info.isFile()) {
      reply(res, 404);
      return true;
    }
    res.writeHead(200, {
      "Content-Type": types[extname(path)] || "application/octet-stream",
      "Content-Length": info.size,
      "X-Content-Type-Options": "nosniff",
    });
    if (req.method === "HEAD") {
      res.end();
      return true;
    }
    createReadStream(path).pipe(res);
  } catch {
    reply(res, 404);
  }
  return true;
}

async function readBody(req) {
  const declared = Number(req.headers["content-length"] || 0);
  if (Number.isFinite(declared) && declared > BODY_LIMIT) {
    const error = new Error("too large");
    error.status = 413;
    throw error;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > BODY_LIMIT) {
      const error = new Error("too large");
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function createSignupServer({
  db,
  rateLimitMax = 30,
  rateLimitWindowMs = 15 * 60 * 1000,
  allowedOrigins = [],
  trustProxy = false,
  staticDir = "",
  mail = null,
  checkout = null,
  applicationsOpen = false,
  ticketingSecret = "",
  paymentsSecret = "",
  checkoutBaseUrl = "",
  integrations = {},
} = {}) {
  const allow = createLimiter(rateLimitMax, rateLimitWindowMs);
  const origins = new Set(allowedOrigins.filter(Boolean));
  const root = staticDir ? resolve(staticDir) : "";
  async function currentCheckout() {
    if (checkout?.catalog?.length) return checkout;
    const catalog = await publishedCatalog(db);
    if (!catalog.length) return null;
    return {
      catalog,
      secret: paymentsSecret || ticketingSecret || "local-ticketing",
      baseUrl: checkoutBaseUrl || "http://127.0.0.1:8787",
    };
  }
  function adminOk(req) {
    return adminSecretOk(ticketingSecret, req.headers["x-artist-summit-admin"]);
  }
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      await ensureOffice(db);
      if (
        await handlePublicOffice(req, res, url, db, {
          originAllowed,
          origins,
          readBody,
          allow,
          clientIp,
          trustProxy,
        })
      )
        return;
      if (url.pathname.startsWith("/api/admin")) {
        const active = await currentCheckout();
        await handleAdmin(req, res, url, db, {
          ticketingSecret,
          adminSecretOk,
          originAllowed,
          origins,
          readBody,
          integrations,
          catalog: active?.catalog || [],
        });
        return;
      }
      if (url.pathname === "/api/unsubscribe" && mail) {
        if (req.method !== "GET" && req.method !== "POST") return reply(res, 405);
        const limit = allow(clientIp(req, trustProxy));
        if (!limit.ok) return reply(res, 429, { "Retry-After": String(limit.retryAfter) });
        const token = url.searchParams.get("token") || "";
        const parsed = readUnsubscribe(mail.secret, token);
        const ok = parsed ? await suppress(db, parsed.email, parsed.preference) : false;
        const html = unsubscribePage(parsed?.preference, ok);
        res.writeHead(ok ? 200 : 400, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(html);
        return;
      }
      if (url.pathname === "/api/offers" && req.method === "GET") {
        const active = await currentCheckout();
        const passes = active ? await listOffers(db, active.catalog) : [];
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ checkout: Boolean(active && passes.length), passes }));
        return;
      }
      if (url.pathname === "/api/organizer/session" && req.method === "POST") {
        if (!ticketingSecret) return reply(res, 404);
        if (!originAllowed(req, origins) || !req.headers["content-type"]?.startsWith("application/json"))
          return reply(res, 403);
        let data;
        try {
          data = JSON.parse(await readBody(req));
        } catch {
          return reply(res, 400);
        }
        return reply(res, adminSecretOk(ticketingSecret, data?.secret) ? 200 : 401);
      }
      if (url.pathname === "/api/organizer/tickets" && req.method === "GET") {
        if (!adminOk(req)) return reply(res, ticketingSecret ? 401 : 404);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ tickets: await listListings(db) }));
        return;
      }
      const listingMatch = url.pathname.match(/^\/api\/organizer\/tickets\/([a-z0-9-]{1,40})(?:\/(publish|unpublish))?$/);
      if (listingMatch) {
        if (!adminOk(req)) return reply(res, ticketingSecret ? 401 : 404);
        if (!originAllowed(req, origins)) return reply(res, 403);
        const [, id, action] = listingMatch;
        if (req.method === "PUT" && !action) {
          if (!req.headers["content-type"]?.startsWith("application/json")) return reply(res, 403);
          let data;
          try {
            data = JSON.parse(await readBody(req));
          } catch {
            return reply(res, 400);
          }
          const listing = await saveListing(db, id, data);
          if (!listing) return reply(res, 400);
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
          res.end(JSON.stringify({ ok: true, listing }));
          return;
        }
        if (req.method === "POST" && (action === "publish" || action === "unpublish")) {
          const result = await setPublished(db, id, action === "publish");
          if (result.error) return reply(res, result.error);
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
          res.end(JSON.stringify({ ok: true, listing: result.listing }));
          return;
        }
        return reply(res, 405);
      }
      if (url.pathname === "/api/checkout" && req.method === "POST") {
        const active = await currentCheckout();
        if (!active) return reply(res, 404);
        if (!originAllowed(req, origins) || !req.headers["content-type"]?.startsWith("application/json"))
          return reply(res, 403);
        const limit = allow(clientIp(req, trustProxy));
        if (!limit.ok) return reply(res, 429, { "Retry-After": String(limit.retryAfter) });
        let data;
        try {
          data = JSON.parse(await readBody(req));
        } catch {
          return reply(res, 400);
        }
        const created = await createCheckout(db, active.catalog, data?.passId, data?.promoCode);
        if (created.error) return reply(res, created.error);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ ok: true, url: `${active.baseUrl}/mock-checkout/${created.order.id}` }));
        return;
      }
      const orderMatch = url.pathname.match(/^\/api\/orders\/(ord_[a-f0-9]{24})$/);
      if (orderMatch && req.method === "GET") {
        const status = await orderStatus(db, orderMatch[1]);
        if (!status) return reply(res, 404);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(JSON.stringify(status));
        return;
      }
      if (url.pathname === "/api/webhooks/payments" && req.method === "POST") {
        const active = await currentCheckout();
        if (!active) return reply(res, 404);
        const raw = await readBody(req);
        if (!webhookSignatureOk(active.secret, raw, req.headers["x-artist-summit-signature"]))
          return reply(res, 401);
        let event;
        try {
          event = JSON.parse(raw);
        } catch {
          return reply(res, 400);
        }
        const result = await applyPaymentEvent(db, active.catalog, event);
        if (result.error) return reply(res, result.error);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ ok: true, duplicate: Boolean(result.duplicate), fulfilled: result.fulfilled !== false }));
        return;
      }
      const mockMatch = url.pathname.match(/^\/mock-checkout\/(ord_[a-f0-9]{24})$/);
      const activeCheckout = mockMatch ? await currentCheckout() : null;
      if (mockMatch && activeCheckout) {
        const current = await db.prepare("SELECT * FROM orders WHERE id = ?").get(mockMatch[1]);
        const pass = current && activeCheckout.catalog.find((item) => item.id === current.pass_id);
        if (!current || !pass) return reply(res, 404);
        if (req.method === "GET") {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
          res.end(checkoutPage(current, pass));
          return;
        }
        if (req.method !== "POST") return reply(res, 405);
        const action = new URLSearchParams(await readBody(req)).get("action");
        if (action !== "pay" && action !== "cancel") return reply(res, 400);
        await applyPaymentEvent(db, activeCheckout.catalog, {
          id: `mock_${current.id}_${action}`,
          type: action === "pay" ? "payment.succeeded" : "payment.cancelled",
          orderId: current.id,
          passId: current.pass_id,
          unitAmount: current.unit_amount,
          currency: current.currency,
        });
        res.writeHead(303, { Location: `${activeCheckout.baseUrl}/tickets/result?order=${current.id}` });
        res.end();
        return;
      }
      if (url.pathname === "/tickets/result" && req.method === "GET") {
        const status = await orderStatus(db, url.searchParams.get("order") || "");
        res.writeHead(status ? 200 : 404, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        res.end(resultPage(status));
        return;
      }
      if (url.pathname === "/api/applications" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ open: Boolean(applicationsOpen) }));
        return;
      }
      if (url.pathname === "/api/applications" && req.method === "POST") {
        if (!applicationsOpen) return reply(res, 404);
        if (
          !originAllowed(req, origins) ||
          !req.headers["content-type"]?.startsWith("application/json")
        )
          return reply(res, 403);
        const limit = allow(clientIp(req, trustProxy));
        if (!limit.ok) return reply(res, 429, { "Retry-After": String(limit.retryAfter) });
        let data;
        try {
          data = JSON.parse(await readBody(req));
        } catch (error) {
          return reply(res, error.status === 413 ? 413 : 400);
        }
        const saved = await saveApplication(db, data);
        if (saved && mail) {
          try {
            await queueApplicationConfirmation(db, data);
            await deliverOutbox(db, mail.provider, mail);
          } catch {
            // The application is already stored. Delivery can be replayed from the outbox.
          }
        }
        return reply(res, saved ? 200 : 400);
      }
      if (url.pathname !== "/api/signup") {
        if (serveStatic(req, res, root)) return;
        return reply(res, 404);
      }
      if (req.method !== "POST") return reply(res, 405);
      if (
        !originAllowed(req, origins) ||
        !req.headers["content-type"]?.startsWith("application/json")
      )
        return reply(res, 403);
      const limit = allow(clientIp(req, trustProxy));
      if (!limit.ok) return reply(res, 429, { "Retry-After": String(limit.retryAfter) });
      let data;
      try {
        data = JSON.parse(await readBody(req));
      } catch (error) {
        return reply(res, error.status === 413 ? 413 : 400);
      }
      const saved = await save(db, data);
      if (saved && mail) {
        try {
          await queueConfirmation(db, data, mail);
          await deliverOutbox(db, mail.provider, mail);
        } catch {
          // The signup is already stored. Delivery can be replayed from the outbox.
        }
      }
      return reply(res, saved ? 200 : 400);
    } catch {
      if (!res.headersSent) return reply(res, 500);
      res.end();
    }
  });
}

export function loadLocalEnv(env = process.env, dir = process.cwd()) {
  const locked = new Set(Object.keys(env));
  for (const name of [".env", ".env.local"]) {
    let text = "";
    try {
      text = readFileSync(join(dir, name), "utf8");
    } catch {
      continue;
    }
    for (const line of text.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq < 1) continue;
      const key = trimmed.slice(0, eq).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || locked.has(key)) continue;
      let value = trimmed.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      env[key] = value;
    }
  }
  return env;
}

export function databasePath(env = process.env) {
  return env.DATABASE_PATH || join(homedir(), ".artist-summit-local", "signups.sqlite");
}

function hosted(env) {
  return env.VERCEL === "1" || env.NODE_ENV === "production";
}

export async function createApp(env = process.env) {
  const path = databasePath(env);
  if (hosted(env) && !env.SUPABASE_DIRECT_URL) {
    throw new Error("Public hosting needs SUPABASE_DIRECT_URL.");
  }
  if (!env.SUPABASE_DIRECT_URL) mkdirSync(join(path, ".."), { recursive: true, mode: 0o700 });
  const db = env.SUPABASE_DIRECT_URL ? await openPostgres(env.SUPABASE_DIRECT_URL) : openDB(path);
  const settings = senderSettings(env);
  if (hosted(env) && !settings.secret) {
    throw new Error("Public hosting needs EMAIL_UNSUBSCRIBE_SECRET.");
  }
  const secret = settings.secret || localUnsubscribeSecret(dirname(path));
  let provider = createMailProvider({ mode: "dry_run" });
  if (settings.provider === "live") {
    if (!liveSettingsReady(settings)) {
      console.warn("EMAIL_PROVIDER=live is missing sender settings. Staying on dry run.");
    } else {
      provider = createMailProvider({
        mode: "live",
        send: createLiveSender({
          from: settings.from,
          replyTo: settings.replyTo,
          apiUrl: settings.apiUrl,
          apiKey: settings.apiKey,
          sandbox: settings.sandbox,
        }),
      });
    }
  }
  const catalog = parseCatalog(env.CHECKOUT_PASSES || "");
  const paymentsSecret = env.PAYMENTS_WEBHOOK_SECRET || "";
  if ((env.CHECKOUT_PASSES || paymentsSecret) && (!catalog.length || !paymentsSecret)) {
    console.warn("Checkout stays off until CHECKOUT_PASSES and PAYMENTS_WEBHOOK_SECRET are both set.");
  }
  const publicOrigin = (env.PUBLIC_BASE_URL || "").replace(/\/$/, "");
  const allowedOrigins = (env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (publicOrigin && !allowedOrigins.includes(publicOrigin)) allowedOrigins.push(publicOrigin);
  const server = createSignupServer({
    db,
    rateLimitMax: Number(env.RATE_LIMIT_MAX || 30),
    rateLimitWindowMs: Number(env.RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000),
    allowedOrigins,
    trustProxy: env.TRUST_PROXY === "1" || env.VERCEL === "1",
    staticDir: env.STATIC_DIR || "",
    mail: {
      secret,
      baseUrl: publicOrigin || settings.baseUrl,
      provider,
    },
    checkout:
      catalog.length && paymentsSecret
        ? { catalog, secret: paymentsSecret, baseUrl: publicOrigin || settings.baseUrl }
        : null,
    applicationsOpen: env.APPLICATIONS_OPEN === "1",
    ticketingSecret: env.TICKETING_ADMIN_SECRET || "",
    paymentsSecret,
    checkoutBaseUrl: publicOrigin || settings.baseUrl,
    integrations: {
      payments: catalog.length && paymentsSecret ? "configured" : "local-or-off",
      stripe: env.STRIPE_SECRET_KEY ? "key-present-not-verified" : "not-connected",
      email: provider.mode === "live" ? "live" : "dry-run",
      analytics: env.GA4_MEASUREMENT_ID ? "id-present-not-verified" : "first-party-only",
      accounting: "not-connected",
    },
  });
  return { server, db };
}

export async function startServer(env = process.env) {
  const { server, db } = await createApp(env);
  const port = Number(env.PORT || 8787);
  const host = env.HOST || (env.VERCEL === "1" ? "0.0.0.0" : "127.0.0.1");
  server.listen(port, host);
  server.on("close", () => db.close());
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadLocalEnv();
  const server = await startServer();
  server.on("listening", () => {
    const address = server.address();
    console.log(`Signup API http://${address.address}:${address.port}`);
  });
}
