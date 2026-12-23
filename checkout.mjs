import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { qrSvg } from "./qr.mjs";

const idPattern = /^[a-z0-9-]{1,40}$/;

export function parseCatalog(raw) {
  if (!raw) return [];
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  return data.filter(
    (pass) =>
      pass &&
      typeof pass.id === "string" &&
      idPattern.test(pass.id) &&
      typeof pass.name === "string" &&
      pass.name.trim().length > 0 &&
      pass.name.length <= 80 &&
      pass.currency === "usd" &&
      Number.isInteger(pass.unitAmount) &&
      pass.unitAmount > 0 &&
      Number.isInteger(pass.capacity) &&
      pass.capacity > 0,
  );
}

export function signWebhook(secret, raw) {
  return createHmac("sha256", secret).update(raw).digest("hex");
}

export function webhookSignatureOk(secret, raw, header) {
  if (typeof header !== "string" || !/^[a-f0-9]{64}$/.test(header)) return false;
  const expected = signWebhook(secret, raw);
  const left = Buffer.from(header);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

async function soldCount(db, passId) {
  return (await db.prepare("SELECT COUNT(*) AS n FROM orders WHERE pass_id = ? AND status = 'paid'").get(passId)).n;
}

export async function listOffers(db, catalog) {
  const offers = [];
  for (const pass of catalog) {
    offers.push({
      id: pass.id,
      name: pass.name,
      currency: pass.currency,
      unitAmount: pass.unitAmount,
      remaining: Math.max(0, pass.capacity - (await soldCount(db, pass.id))),
      eventTitle: pass.eventTitle || "",
      venueName: pass.venueName || "",
      venueAddress: pass.venueAddress || "",
      eventDate: pass.eventDate || "",
      eventTime: pass.eventTime || "",
      info: pass.info || "",
    });
  }
  return offers;
}

export async function createCheckout(db, catalog, passId, promoCode = "") {
  const pass = catalog.find((item) => item.id === passId);
  if (!pass) return { error: 400 };
  if ((await soldCount(db, pass.id)) >= pass.capacity) return { error: 409 };
  let discount = 0;
  let code = null;
  const wanted = typeof promoCode === "string" ? promoCode.trim().toUpperCase() : "";
  if (wanted) {
    const promo = await db.prepare("SELECT * FROM promo_codes WHERE code = ? AND active = 1").get(wanted);
    if (!promo) return { error: 400 };
    discount = Math.round((pass.unitAmount * promo.percent_off) / 100);
    code = promo.code;
  }
  const id = `ord_${randomBytes(12).toString("hex")}`;
  await db.prepare(
    "INSERT INTO orders(id, pass_id, currency, unit_amount, status, discount_cents, promo_code) VALUES(?, ?, ?, ?, 'pending', ?, ?)",
  ).run(id, pass.id, pass.currency, pass.unitAmount, discount, code);
  return { order: await db.prepare("SELECT * FROM orders WHERE id = ?").get(id), pass };
}

function findPass(catalog, order) {
  return catalog.find(
    (pass) =>
      pass.id === order.pass_id &&
      pass.currency === order.currency &&
      pass.unitAmount === order.unit_amount,
  );
}

async function issuePass(db, orderId) {
  const existing = await db.prepare("SELECT code, status FROM admissions WHERE order_id = ?").get(orderId);
  if (existing) return existing.code;
  const code = `AS-${randomBytes(8).toString("hex").toUpperCase()}`;
  await db.prepare("INSERT INTO admissions(code, order_id, status, issued_at) VALUES(?, ?, 'active', ?)").run(
    code,
    orderId,
    new Date().toISOString(),
  );
  return code;
}

export async function applyPaymentEvent(db, catalog, event) {
  if (!event || typeof event.id !== "string" || !event.id || event.id.length > 120) return { error: 400 };
  if (!["payment.succeeded", "payment.cancelled", "payment.refunded"].includes(event.type)) return { error: 400 };
  await db.exec("BEGIN IMMEDIATE");
  try {
    const seen = await db.prepare("SELECT event_id FROM payment_events WHERE event_id = ?").get(event.id);
    if (seen) {
      await db.exec("COMMIT");
      const order = await db.prepare("SELECT * FROM orders WHERE id = ?").get(event.orderId);
      const pass = order && (await db.prepare("SELECT code FROM admissions WHERE order_id = ? AND status = 'active'").get(order.id));
      return { duplicate: true, order, passCode: pass?.code || null };
    }
    const order = await db.prepare("SELECT * FROM orders WHERE id = ?").get(event.orderId);
    if (!order) {
      await db.exec("ROLLBACK");
      return { error: 400 };
    }
    const pass = findPass(catalog, order);
    if (
      !pass ||
      event.passId !== order.pass_id ||
      event.unitAmount !== order.unit_amount ||
      event.currency !== order.currency
    ) {
      await db.exec("ROLLBACK");
      return { error: 400 };
    }
    await db.prepare("INSERT INTO payment_events(event_id, type, order_id) VALUES(?, ?, ?)").run(event.id, event.type, order.id);
    const now = new Date().toISOString();
    if (event.type === "payment.succeeded") {
      if (order.status === "paid") {
        const passCode = await issuePass(db, order.id);
        await db.exec("COMMIT");
        return { order, passCode, duplicate: false };
      }
      if (order.status !== "pending") {
        await db.exec("COMMIT");
        return { order, fulfilled: false, passCode: null };
      }
      const sold = await soldCount(db, order.pass_id);
      if (sold >= pass.capacity) {
        await db.prepare("UPDATE orders SET status = 'unfulfilled' WHERE id = ?").run(order.id);
        await db.exec("COMMIT");
        return { order: { ...order, status: "unfulfilled" }, fulfilled: false, passCode: null };
      }
      await db.prepare("UPDATE orders SET status = 'paid', paid_at = ? WHERE id = ?").run(now, order.id);
      const passCode = await issuePass(db, order.id);
      await db.exec("COMMIT");
      return { order: { ...order, status: "paid" }, fulfilled: true, passCode };
    }
    if (event.type === "payment.cancelled") {
      if (order.status === "pending") {
        await db.prepare("UPDATE orders SET status = 'cancelled', cancelled_at = ? WHERE id = ?").run(now, order.id);
      }
      await db.exec("COMMIT");
      return { order: await db.prepare("SELECT * FROM orders WHERE id = ?").get(order.id), fulfilled: false, passCode: null };
    }
    if (order.status === "paid") {
      await db.prepare("UPDATE orders SET status = 'refunded', refunded_at = ? WHERE id = ?").run(now, order.id);
      await db.prepare("UPDATE admissions SET status = 'refunded' WHERE order_id = ?").run(order.id);
    }
    await db.exec("COMMIT");
    return { order: await db.prepare("SELECT * FROM orders WHERE id = ?").get(order.id), fulfilled: false, passCode: null };
  } catch (error) {
    await db.exec("ROLLBACK");
    throw error;
  }
}

export async function orderStatus(db, orderId) {
  const order = await db.prepare("SELECT id, status, pass_id FROM orders WHERE id = ?").get(orderId);
  if (!order) return null;
  const pass = await db.prepare("SELECT code FROM admissions WHERE order_id = ? AND status = 'active'").get(order.id);
  return { id: order.id, status: order.status, passCode: order.status === "paid" ? pass?.code || null : null };
}

function esc(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function page(title, body) {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<body style="margin:0;background:#07070c;color:#f7f4ee;font:18px Arial,sans-serif">
<main style="max-width:36rem;margin:0 auto;padding:48px 24px">
<h1 style="font-size:40px;line-height:1">Artist Summit</h1>
${body}
</main>
</body>
</html>`;
}

export function checkoutPage(order, pass) {
  const charged = Math.max(0, order.unit_amount - (order.discount_cents || 0));
  const amount = `${order.currency.toUpperCase()} ${(charged / 100).toFixed(2)}`;
  if (order.status !== "pending") {
    return page("Checkout", `<p role="status">This checkout is ${esc(order.status)}. No new payment was started.</p>`);
  }
  return page(
    "Test checkout",
    `<p>Test mode. No card is charged.</p>
<p><strong>${esc(pass.name)}</strong><br>${esc(amount)}</p>
<form method="post">
<button name="action" value="pay" style="background:#f9ba16;color:#080808;border:0;min-height:54px;padding:0 24px;font-weight:bold">Pay in test mode</button>
</form>
<form method="post">
<button name="action" value="cancel" style="margin-top:16px;background:transparent;color:#faf9f3;border:1px solid #fff;min-height:54px;padding:0 24px">Cancel</button>
</form>`,
  );
}

export function resultPage(status) {
  if (!status) return page("Order", `<p role="status">That order was not found.</p>`);
  const copy = {
    paid: `Payment confirmed. Pass ${esc(status.passCode || "")}.${status.passCode ? qrSvg(status.passCode) : ""}`,
    pending: "Payment is not confirmed. Opening this page does not complete an order.",
    cancelled: "Checkout was cancelled. No pass was issued.",
    refunded: "This payment was refunded. The pass is no longer valid.",
    unfulfilled: "No pass was issued because none remained.",
  };
  return page("Order", `<p role="status">${copy[status.status] || "Payment is not confirmed."}</p>`);
}
