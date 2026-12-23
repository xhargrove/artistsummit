import { createApp } from "../server.mjs";

let appPromise;

function app() {
  if (!appPromise) {
    appPromise = createApp(process.env).catch((error) => {
      appPromise = null;
      throw error;
    });
  }
  return appPromise;
}

function restoreUrl(req) {
  const incoming = new URL(req.url || "/", "http://localhost");
  const nested = incoming.searchParams.get("__path");
  if (nested) {
    incoming.searchParams.delete("__path");
    incoming.pathname = `/api/${nested}`.replace(/\/{2,}/g, "/");
  }
  const header =
    req.headers["x-forwarded-uri"] ||
    req.headers["x-invoke-path"] ||
    req.headers["x-matched-path"] ||
    "";
  const url =
    typeof header === "string" && header.startsWith("/api/")
      ? new URL(header, "http://localhost")
      : incoming;
  if (url.pathname.startsWith("/api/mock-checkout/")) {
    req.url = `${url.pathname.replace("/api/mock-checkout/", "/mock-checkout/")}${url.search}`;
    return;
  }
  if (url.pathname === "/api/tickets-result") {
    req.url = `/tickets/result${url.search}`;
    return;
  }
  req.url = `${url.pathname}${url.search}`;
}

export default async function handler(req, res) {
  try {
    let started;
    try {
      started = await app();
    } catch (error) {
      if (!/tuple concurrently updated/i.test(error.message || "")) throw error;
      started = await app();
    }
    restoreUrl(req);
    started.server.emit("request", req, res);
  } catch (error) {
    console.error("Public API failed to start", error.message);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.end(JSON.stringify({ ok: false }));
    } else {
      res.end();
    }
  }
}
