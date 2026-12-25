import { listListings, saveListing, setPublished } from "./ticketing.mjs";
import { qrSvg } from "./qr.mjs";
import {
  DEFAULT_SUMMIT,
  ROLES,
  analyticsReport,
  audit,
  can,
  createNamedUser,
  createSession,
  csv,
  emailReport,
  ensureOffice,
  findUser,
  listContacts,
  newTotpSecret,
  officeDay,
  officeId,
  officeText,
  overview,
  passwordOk,
  pdfReport,
  readSession,
  recordVisit,
  totpOk,
} from "./office.mjs";

function json(res, status, body) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(body));
}

function file(res, status, type, body, name) {
  res.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "Content-Disposition": `attachment; filename="${name}"`,
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

async function actorFrom(req, db, ticketingSecret, adminSecretOk) {
  const session = await readSession(db, req.headers["x-artist-summit-session"]);
  if (session) return session;
  if (adminSecretOk(ticketingSecret, req.headers["x-artist-summit-admin"])) {
    return { userId: "bootstrap", role: "super", actor: "bootstrap" };
  }
  return null;
}

function need(actor, perm) {
  return actor && can(actor.role, perm);
}

function paidCents(order) {
  return Math.max(0, (order.unit_amount || 0) - (order.discount_cents || 0));
}

function ticketSales(listings, orders) {
  const paid = orders.filter((row) => row.status === "paid");
  return {
    paidCount: paid.length,
    pendingCount: orders.filter((row) => row.status === "pending").length,
    refundedCount: orders.filter((row) => row.status === "refunded").length,
    revenueCents: paid.reduce((sum, row) => sum + paidCents(row), 0),
    byListing: listings.map((listing) => {
      const listingOrders = orders.filter((row) => row.pass_id === listing.id);
      const listingPaid = listingOrders.filter((row) => row.status === "paid");
      const sold = listingPaid.length;
      return {
        id: listing.id,
        sold,
        pending: listingOrders.filter((row) => row.status === "pending").length,
        refunded: listingOrders.filter((row) => row.status === "refunded").length,
        remaining: listing.capacity > 0 ? Math.max(0, listing.capacity - sold) : null,
        revenueCents: listingPaid.reduce((sum, row) => sum + paidCents(row), 0),
      };
    }),
  };
}

export async function handlePublicOffice(req, res, url, db, { originAllowed, origins, readBody, allow, clientIp, trustProxy }) {
  if (url.pathname === "/api/visit" && req.method === "POST") {
    if (!originAllowed(req, origins) || !req.headers["content-type"]?.startsWith("application/json")) {
      json(res, 403, { ok: false });
      return true;
    }
    const limit = allow(clientIp(req, trustProxy));
    if (!limit.ok) {
      json(res, 429, { ok: false });
      return true;
    }
    let data = {};
    try {
      data = JSON.parse(await readBody(req));
    } catch {
      json(res, 400, { ok: false });
      return true;
    }
    await ensureOffice(db);
    const visitorId = await recordVisit(db, {
      visitorId: data.visitorId,
      path: data.path,
      referrerHost: data.referrerHost,
      device: data.device,
    });
    json(res, 200, { ok: true, visitorId });
    return true;
  }
  if (url.pathname === "/api/content" && req.method === "GET") {
    await ensureOffice(db);
    const blocks = await db.prepare(
      "SELECT id, kind, title, body FROM content_blocks WHERE published = 1 ORDER BY updated_at",
    ).all();
    json(res, 200, { blocks });
    return true;
  }
  return false;
}

export async function handleAdmin(req, res, url, db, ctx) {
  if (!url.pathname.startsWith("/api/admin")) return false;
  await ensureOffice(db);
  const { ticketingSecret, adminSecretOk, originAllowed, origins, readBody, integrations } = ctx;

  if (url.pathname === "/api/admin/session" && req.method === "POST") {
    if (!originAllowed(req, origins) || !req.headers["content-type"]?.startsWith("application/json")) {
      json(res, 403, { ok: false });
      return true;
    }
    let data;
    try {
      data = JSON.parse(await readBody(req));
    } catch {
      json(res, 400, { ok: false });
      return true;
    }
    if (data?.secret && adminSecretOk(ticketingSecret, data.secret)) {
      const session = await createSession(db, "bootstrap", "super", "bootstrap");
      await audit(db, "bootstrap", "super", "login", "bootstrap");
      json(res, 200, { ok: true, ...session });
      return true;
    }
    if (data?.challenge && data?.code) {
      const challenge = await db.prepare("SELECT * FROM admin_challenges WHERE id = ?").get(String(data.challenge));
      if (!challenge || challenge.expires_at < new Date().toISOString()) {
        json(res, 401, { ok: false });
        return true;
      }
      const user = await db.prepare("SELECT * FROM admin_users WHERE id = ? AND active = 1").get(challenge.user_id);
      if (!user || !totpOk(user.totp_secret, data.code)) {
        json(res, 401, { ok: false });
        return true;
      }
      await db.prepare("DELETE FROM admin_challenges WHERE id = ?").run(challenge.id);
      const session = await createSession(db, user.id, user.role, user.email);
      await audit(db, user.email, user.role, "login", "mfa");
      json(res, 200, { ok: true, ...session });
      return true;
    }
    const user = await findUser(db, data?.email);
    if (!user || !passwordOk(data?.password, user.password_hash)) {
      json(res, 401, { ok: false });
      return true;
    }
    if (user.totp_enabled === 1) {
      const challenge = officeId("mfa");
      const expires = new Date(Date.now() + 5 * 60 * 1000).toISOString();
      await db.prepare("INSERT INTO admin_challenges(id, user_id, expires_at) VALUES(?, ?, ?)").run(
        challenge,
        user.id,
        expires,
      );
      json(res, 200, { ok: true, mfa: true, challenge });
      return true;
    }
    const session = await createSession(db, user.id, user.role, user.email);
    await audit(db, user.email, user.role, "login", "password");
    json(res, 200, { ok: true, ...session });
    return true;
  }

  const actor = await actorFrom(req, db, ticketingSecret, adminSecretOk);
  if (!actor) {
    json(res, ticketingSecret ? 401 : 404, { ok: false });
    return true;
  }

  const summitId = url.searchParams.get("summit") || DEFAULT_SUMMIT;
  const from = officeDay(url.searchParams.get("from") || "");
  const to = officeDay(url.searchParams.get("to") || "");

  if (req.method !== "GET" && (!originAllowed(req, origins) || (req.method !== "DELETE" && !req.headers["content-type"]?.startsWith("application/json") && !url.pathname.endsWith("/export.csv") && !url.pathname.endsWith("/export.pdf")))) {
    if (req.method !== "GET") {
      // mutating routes check origin below per handler when body is required
    }
  }

  if (url.pathname === "/api/admin/me" && req.method === "GET") {
    json(res, 200, { ok: true, role: actor.role, actor: actor.actor, permissions: actor.role });
    return true;
  }

  if (url.pathname === "/api/admin/overview" && req.method === "GET") {
    if (!need(actor, "overview")) return json(res, 403, { ok: false }), true;
    json(res, 200, { ok: true, ...(await overview(db, { summitId, from, to })), integrations });
    return true;
  }

  if (url.pathname === "/api/admin/search" && req.method === "GET") {
    const q = officeText(url.searchParams.get("q") || "", 80);
    const contacts = need(actor, "contacts") ? await listContacts(db, q) : [];
    const applications = need(actor, "artists")
      ? (await db.prepare("SELECT email, stage_name, role, status FROM applications").all()).filter((row) =>
          `${row.email} ${row.stage_name}`.toLowerCase().includes(q.toLowerCase()),
        )
      : [];
    json(res, 200, { ok: true, contacts: contacts.slice(0, 20), applications: applications.slice(0, 20) });
    return true;
  }

  if (url.pathname === "/api/admin/contacts" && req.method === "GET") {
    if (!need(actor, "contacts")) return json(res, 403, { ok: false }), true;
    json(res, 200, { ok: true, contacts: await listContacts(db, url.searchParams.get("q") || "") });
    return true;
  }

  if (url.pathname === "/api/admin/email" && req.method === "GET") {
    if (!need(actor, "email")) return json(res, 403, { ok: false }), true;
    json(res, 200, { ok: true, ...(await emailReport(db)) });
    return true;
  }

  if (url.pathname === "/api/admin/analytics" && req.method === "GET") {
    if (!need(actor, "overview")) return json(res, 403, { ok: false }), true;
    json(res, 200, { ok: true, ...(await analyticsReport(db, { from, to })) });
    return true;
  }

  if (url.pathname === "/api/admin/tickets" && req.method === "GET") {
    if (!need(actor, "tickets")) return json(res, 403, { ok: false }), true;
    const listings = await listListings(db);
    const orders = await db.prepare("SELECT * FROM orders ORDER BY created_at DESC").all();
    const admissions = (await db.prepare("SELECT * FROM admissions").all()).map((row) => ({
      ...row,
      qr: row.status === "active" ? qrSvg(row.code) : "",
    }));
    const promos = await db.prepare("SELECT * FROM promo_codes WHERE summit_id = ?").all(summitId);
    const checkedIn = admissions.filter((row) => row.checked_in_at).length;
    json(res, 200, {
      ok: true,
      listings,
      orders,
      admissions,
      promos,
      sales: ticketSales(listings, orders),
      checkedIn,
      activePasses: admissions.filter((row) => row.status === "active").length,
    });
    return true;
  }

  if (url.pathname === "/api/admin/artists" && req.method === "GET") {
    if (!need(actor, "artists")) return json(res, 403, { ok: false }), true;
    const applications = await db.prepare("SELECT * FROM applications ORDER BY created_at DESC").all();
    const notes = await db.prepare("SELECT * FROM application_notes ORDER BY created_at DESC").all();
    const slots = await db.prepare("SELECT * FROM performance_slots WHERE summit_id = ?").all(summitId);
    json(res, 200, { ok: true, applications, notes, slots });
    return true;
  }

  if (url.pathname === "/api/admin/events" && req.method === "GET") {
    if (!need(actor, "events") && !need(actor, "overview")) return json(res, 403, { ok: false }), true;
    json(res, 200, {
      ok: true,
      summits: await db.prepare("SELECT * FROM summits ORDER BY year, city").all(),
      speakers: await db.prepare("SELECT * FROM speakers WHERE summit_id = ?").all(summitId),
      staff: await db.prepare("SELECT * FROM staff_assignments WHERE summit_id = ?").all(summitId),
      checklist: await db.prepare("SELECT * FROM checklist_items WHERE summit_id = ?").all(summitId),
      vendors: await db.prepare("SELECT * FROM vendors WHERE summit_id = ?").all(summitId),
    });
    return true;
  }

  if (url.pathname === "/api/admin/sponsors" && req.method === "GET") {
    if (!need(actor, "sponsors") && !need(actor, "finance")) return json(res, 403, { ok: false }), true;
    json(res, 200, { ok: true, sponsors: await db.prepare("SELECT * FROM sponsors WHERE summit_id = ?").all(summitId) });
    return true;
  }

  if (url.pathname === "/api/admin/finance" && req.method === "GET") {
    if (!need(actor, "finance")) return json(res, 403, { ok: false }), true;
    const summary = await overview(db, { summitId, from, to });
    json(res, 200, {
      ok: true,
      summary,
      expenses: await db.prepare("SELECT * FROM expenses WHERE summit_id = ? ORDER BY incurred_on DESC").all(summitId),
      orders: await db.prepare("SELECT * FROM orders ORDER BY created_at DESC").all(),
    });
    return true;
  }

  if (url.pathname === "/api/admin/content" && req.method === "GET") {
    if (!need(actor, "content")) return json(res, 403, { ok: false }), true;
    json(res, 200, {
      ok: true,
      blocks: await db.prepare("SELECT * FROM content_blocks WHERE summit_id = ?").all(summitId),
    });
    return true;
  }

  if (url.pathname === "/api/admin/audit" && req.method === "GET") {
    if (actor.role !== "super") return json(res, 403, { ok: false }), true;
    json(res, 200, {
      ok: true,
      events: await db.prepare("SELECT * FROM audit_log ORDER BY created_at DESC LIMIT 100").all(),
      users: (await db.prepare("SELECT id, email, name, role, totp_enabled, active, created_at FROM admin_users").all()),
    });
    return true;
  }

  if (url.pathname === "/api/admin/notifications" && req.method === "GET") {
    const pendingApps = need(actor, "artists")
      ? (await db.prepare("SELECT COUNT(*) AS n FROM applications WHERE status = 'received'").get()).n
      : 0;
    const pendingOrders = need(actor, "tickets")
      ? (await db.prepare("SELECT COUNT(*) AS n FROM orders WHERE status = 'pending'").get()).n
      : 0;
    json(res, 200, {
      ok: true,
      items: [
        pendingApps ? { id: "apps", text: `${pendingApps} artist or DJ signups awaiting review` } : null,
        pendingOrders ? { id: "orders", text: `${pendingOrders} checkouts still pending` } : null,
      ].filter(Boolean),
    });
    return true;
  }

  if (req.method !== "GET") {
    if (!originAllowed(req, origins)) {
      json(res, 403, { ok: false });
      return true;
    }
  }

  if (url.pathname === "/api/admin/users" && req.method === "POST") {
    if (actor.role !== "super") return json(res, 403, { ok: false }), true;
    const data = JSON.parse(await readBody(req));
    const user = await createNamedUser(db, data || {});
    if (!user) return json(res, 400, { ok: false }), true;
    await audit(db, actor.actor, actor.role, "user.create", user.email);
    json(res, 200, { ok: true, user });
    return true;
  }

  if (url.pathname === "/api/admin/mfa/start" && req.method === "POST") {
    if (actor.userId === "bootstrap") return json(res, 400, { ok: false, error: "Create a named account before enabling MFA." }), true;
    const secret = newTotpSecret();
    await db.prepare("UPDATE admin_users SET totp_secret = ?, totp_enabled = 0 WHERE id = ?").run(secret, actor.userId);
    json(res, 200, { ok: true, secret, otpauth: `otpauth://totp/ArtistSummit:${actor.actor}?secret=${secret}&issuer=ArtistSummit` });
    return true;
  }

  if (url.pathname === "/api/admin/mfa/confirm" && req.method === "POST") {
    const data = JSON.parse(await readBody(req));
    const user = await db.prepare("SELECT * FROM admin_users WHERE id = ?").get(actor.userId);
    if (!user?.totp_secret || !totpOk(user.totp_secret, data?.code)) return json(res, 400, { ok: false }), true;
    await db.prepare("UPDATE admin_users SET totp_enabled = 1 WHERE id = ?").run(user.id);
    await audit(db, actor.actor, actor.role, "mfa.enable", user.email);
    json(res, 200, { ok: true });
    return true;
  }

  const listingMatch = url.pathname.match(/^\/api\/admin\/tickets\/([a-z0-9-]{1,40})(?:\/(publish|unpublish))?$/);
  if (listingMatch && need(actor, "tickets") && actor.role !== "staff") {
    const [, listingId, action] = listingMatch;
    if (req.method === "PUT" && !action) {
      const data = JSON.parse(await readBody(req));
      const listing = await saveListing(db, listingId, data);
      if (!listing) return json(res, 400, { ok: false }), true;
      await audit(db, actor.actor, actor.role, "ticket.save", listingId);
      json(res, 200, { ok: true, listing });
      return true;
    }
    if (req.method === "POST" && (action === "publish" || action === "unpublish")) {
      const result = await setPublished(db, listingId, action === "publish");
      if (result.error) return json(res, result.error, { ok: false }), true;
      await audit(db, actor.actor, actor.role, `ticket.${action}`, listingId);
      json(res, 200, { ok: true, listing: result.listing });
      return true;
    }
  }

  if (url.pathname === "/api/admin/artists/decision" && req.method === "POST") {
    if (!need(actor, "artists")) return json(res, 403, { ok: false }), true;
    const data = JSON.parse(await readBody(req));
    const email = officeText(data?.email, 254).toLowerCase();
    const status = data?.status === "approved" || data?.status === "declined" ? data.status : "";
    if (!email || !status) return json(res, 400, { ok: false }), true;
    const current = await db.prepare("SELECT email FROM applications WHERE email = ?").get(email);
    if (!current) return json(res, 404, { ok: false }), true;
    await db.prepare("UPDATE applications SET status = ?, updated_at = ? WHERE email = ?").run(
      status,
      new Date().toISOString(),
      email,
    );
    await audit(db, actor.actor, actor.role, "application.decision", `${status}`);
    json(res, 200, { ok: true });
    return true;
  }

  if (url.pathname === "/api/admin/artists/note" && req.method === "POST") {
    if (!need(actor, "artists")) return json(res, 403, { ok: false }), true;
    const data = JSON.parse(await readBody(req));
    const email = officeText(data?.email, 254).toLowerCase();
    const note = officeText(data?.note, 500);
    if (!email || !note) return json(res, 400, { ok: false }), true;
    await db.prepare(
      "INSERT INTO application_notes(id, email, note, actor, created_at) VALUES(?, ?, ?, ?, ?)",
    ).run(officeId("note"), email, note, actor.actor, new Date().toISOString());
    await audit(db, actor.actor, actor.role, "application.note", "note");
    json(res, 200, { ok: true });
    return true;
  }

  if (url.pathname === "/api/admin/checkin" && req.method === "POST") {
    if (!need(actor, "checkin")) return json(res, 403, { ok: false }), true;
    const data = JSON.parse(await readBody(req));
    const code = officeText(data?.code, 40).toUpperCase();
    const admission = await db.prepare("SELECT * FROM admissions WHERE code = ?").get(code);
    if (!admission || admission.status !== "active") return json(res, 404, { ok: false }), true;
    if (admission.checked_in_at) {
      json(res, 200, { ok: true, already: true, checkedInAt: admission.checked_in_at });
      return true;
    }
    const now = new Date().toISOString();
    await db.prepare("UPDATE admissions SET checked_in_at = ?, checked_in_by = ? WHERE code = ?").run(now, actor.actor, code);
    await audit(db, actor.actor, actor.role, "checkin", "admission");
    json(res, 200, { ok: true, already: false, checkedInAt: now });
    return true;
  }

  if (url.pathname === "/api/admin/refund" && req.method === "POST") {
    if (!need(actor, "refund")) return json(res, 403, { ok: false }), true;
    const data = JSON.parse(await readBody(req));
    const order = await db.prepare("SELECT * FROM orders WHERE id = ?").get(officeText(data?.orderId, 40));
    if (!order || order.status !== "paid") return json(res, 400, { ok: false }), true;
    const now = new Date().toISOString();
    await db.prepare("UPDATE orders SET status = 'refunded', refunded_at = ? WHERE id = ?").run(now, order.id);
    await db.prepare("UPDATE admissions SET status = 'refunded' WHERE order_id = ?").run(order.id);
    await audit(db, actor.actor, actor.role, "refund", order.id);
    json(res, 200, { ok: true, order: await db.prepare("SELECT * FROM orders WHERE id = ?").get(order.id) });
    return true;
  }

  if (url.pathname === "/api/admin/expenses" && req.method === "POST") {
    if (!need(actor, "finance")) return json(res, 403, { ok: false }), true;
    const data = JSON.parse(await readBody(req));
    const category = officeText(data?.category, 40);
    const amount = Math.round(Number(data?.amount) * 100);
    const incurred = officeDay(data?.incurredOn || "");
    if (!category || !Number.isInteger(amount) || amount <= 0 || !incurred) return json(res, 400, { ok: false }), true;
    await db.prepare(
      "INSERT INTO expenses(id, summit_id, category, amount_cents, note, incurred_on, created_at) VALUES(?, ?, ?, ?, ?, ?, ?)",
    ).run(officeId("exp"), summitId, category, amount, officeText(data?.note, 200), incurred, new Date().toISOString());
    await audit(db, actor.actor, actor.role, "expense.create", category);
    json(res, 200, { ok: true });
    return true;
  }

  if (url.pathname === "/api/admin/sponsors" && req.method === "POST") {
    if (!need(actor, "sponsors") && actor.role !== "super") return json(res, 403, { ok: false }), true;
    const data = JSON.parse(await readBody(req));
    const name = officeText(data?.name, 80);
    if (!name) return json(res, 400, { ok: false }), true;
    await db.prepare(
      `INSERT INTO sponsors(id, summit_id, name, package_name, amount_cents, status, contract_status, payment_status, deliverables, notes, created_at)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      officeId("spn"),
      summitId,
      name,
      officeText(data?.packageName, 80),
      Math.max(0, Math.round(Number(data?.amount || 0) * 100) || 0),
      officeText(data?.status, 40) || "prospect",
      officeText(data?.contractStatus, 40) || "none",
      officeText(data?.paymentStatus, 40) || "unpaid",
      officeText(data?.deliverables, 300),
      officeText(data?.notes, 300),
      new Date().toISOString(),
    );
    await audit(db, actor.actor, actor.role, "sponsor.create", name);
    json(res, 200, { ok: true });
    return true;
  }

  if (url.pathname === "/api/admin/events/item" && req.method === "POST") {
    if (!need(actor, "events")) return json(res, 403, { ok: false }), true;
    const data = JSON.parse(await readBody(req));
    const kind = data?.kind;
    const now = new Date().toISOString();
    if (kind === "summit") {
      const name = officeText(data?.name, 80);
      const city = officeText(data?.city, 80);
      const year = Number(data?.year);
      if (!name || !city || !Number.isInteger(year)) return json(res, 400, { ok: false }), true;
      const summitKey = `${city.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${year}`;
      await db.prepare(
        `INSERT INTO summits(id, name, city, year, starts_on, ends_on, status, budget_cents, created_at, updated_at)
         VALUES(?, ?, ?, ?, ?, ?, 'planned', NULL, ?, ?)`,
      ).run(summitKey, name, city, year, officeDay(data?.startsOn || "") || null, officeDay(data?.endsOn || "") || null, now, now);
    } else if (kind === "speaker") {
      await db.prepare(
        "INSERT INTO speakers(id, summit_id, name, role, session_title, notes, created_at) VALUES(?, ?, ?, ?, ?, ?, ?)",
      ).run(officeId("spk"), summitId, officeText(data?.name, 80), officeText(data?.role, 40), officeText(data?.sessionTitle, 120), officeText(data?.notes, 300), now);
    } else if (kind === "staff") {
      await db.prepare(
        "INSERT INTO staff_assignments(id, summit_id, name, duty, notes, created_at) VALUES(?, ?, ?, ?, ?, ?)",
      ).run(officeId("stf"), summitId, officeText(data?.name, 80), officeText(data?.duty, 80), officeText(data?.notes, 300), now);
    } else if (kind === "checklist") {
      await db.prepare(
        "INSERT INTO checklist_items(id, summit_id, title, due_on, done, created_at) VALUES(?, ?, ?, ?, 0, ?)",
      ).run(officeId("chk"), summitId, officeText(data?.title, 120), officeDay(data?.dueOn || "") || null, now);
    } else if (kind === "vendor") {
      await db.prepare(
        "INSERT INTO vendors(id, summit_id, name, category, amount_cents, status, notes, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(officeId("vnd"), summitId, officeText(data?.name, 80), officeText(data?.category, 40), Math.max(0, Math.round(Number(data?.amount || 0) * 100) || 0), officeText(data?.status, 40) || "prospect", officeText(data?.notes, 300), now);
    } else if (kind === "performance") {
      const email = officeText(data?.email, 254).toLowerCase();
      const slot = officeText(data?.slotLabel, 120);
      if (!email || !slot) return json(res, 400, { ok: false }), true;
      await db.prepare(
        "INSERT INTO performance_slots(id, summit_id, email, slot_label, created_at) VALUES(?, ?, ?, ?, ?)",
      ).run(officeId("prf"), summitId, email, slot, now);
    } else if (kind === "budget") {
      const budget = Math.round(Number(data?.budget) * 100);
      if (!Number.isInteger(budget) || budget < 0) return json(res, 400, { ok: false }), true;
      await db.prepare("UPDATE summits SET budget_cents = ?, updated_at = ? WHERE id = ?").run(budget, now, summitId);
    } else {
      return json(res, 400, { ok: false }), true;
    }
    await audit(db, actor.actor, actor.role, "event.item", kind);
    json(res, 200, { ok: true });
    return true;
  }

  if (url.pathname === "/api/admin/content" && req.method === "POST") {
    if (!need(actor, "content")) return json(res, 403, { ok: false }), true;
    const data = JSON.parse(await readBody(req));
    const kind = officeText(data?.kind, 40);
    const title = officeText(data?.title, 120);
    const body = officeText(data?.body, 1000);
    if (!kind || !title || !body) return json(res, 400, { ok: false }), true;
    const blockId = officeText(data?.id, 40) || officeId("cnt");
    await db.prepare(
      `INSERT INTO content_blocks(id, summit_id, kind, title, body, published, updated_at)
       VALUES(?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, title = excluded.title, body = excluded.body,
         published = excluded.published, updated_at = excluded.updated_at`,
    ).run(blockId, summitId, kind, title, body, data?.published ? 1 : 0, new Date().toISOString());
    await audit(db, actor.actor, actor.role, "content.save", kind);
    json(res, 200, { ok: true, id: blockId });
    return true;
  }

  if (url.pathname === "/api/admin/promo" && req.method === "POST") {
    if (!need(actor, "tickets") || actor.role === "staff") return json(res, 403, { ok: false }), true;
    const data = JSON.parse(await readBody(req));
    const code = officeText(data?.code, 24).toUpperCase();
    const percent = Number(data?.percentOff);
    if (!/^[A-Z0-9-]{3,24}$/.test(code) || !Number.isInteger(percent) || percent < 1 || percent > 100) {
      return json(res, 400, { ok: false }), true;
    }
    await db.prepare(
      "INSERT INTO promo_codes(code, summit_id, percent_off, active, created_at) VALUES(?, ?, ?, 1, ?)",
    ).run(code, summitId, percent, new Date().toISOString());
    await audit(db, actor.actor, actor.role, "promo.create", code);
    json(res, 200, { ok: true });
    return true;
  }

  if (url.pathname === "/api/admin/tags" && req.method === "POST") {
    if (!need(actor, "contacts")) return json(res, 403, { ok: false }), true;
    const data = JSON.parse(await readBody(req));
    const email = officeText(data?.email, 254).toLowerCase();
    const tag = officeText(data?.tag, 40).toLowerCase();
    if (!email || !tag) return json(res, 400, { ok: false }), true;
    await db.prepare("INSERT INTO contact_tags(email, tag) VALUES(?, ?) ON CONFLICT(email, tag) DO NOTHING").run(email, tag);
    json(res, 200, { ok: true });
    return true;
  }

  if (url.pathname === "/api/admin/export.csv" && req.method === "GET") {
    if (!need(actor, "export")) return json(res, 403, { ok: false }), true;
    const kind = url.searchParams.get("kind") || "contacts";
    let body = "";
    if (kind === "contacts" && need(actor, "contacts")) {
      const rows = await listContacts(db);
      body = csv(rows, ["email", "name", "city"]);
    } else if (kind === "orders" && need(actor, "finance")) {
      body = csv(await db.prepare("SELECT id, pass_id, unit_amount, discount_cents, status, created_at FROM orders").all(), [
        "id",
        "pass_id",
        "unit_amount",
        "discount_cents",
        "status",
        "created_at",
      ]);
    } else if (kind === "attendees" && need(actor, "tickets")) {
      body = csv(await db.prepare("SELECT code, order_id, status, issued_at, checked_in_at FROM admissions").all(), [
        "code",
        "order_id",
        "status",
        "issued_at",
        "checked_in_at",
      ]);
    } else if (kind === "applications" && need(actor, "artists")) {
      body = csv(await db.prepare("SELECT email, stage_name, role, city, status, created_at FROM applications").all(), [
        "email",
        "stage_name",
        "role",
        "city",
        "status",
        "created_at",
      ]);
    } else {
      return json(res, 403, { ok: false }), true;
    }
    await audit(db, actor.actor, actor.role, "export.csv", kind);
    file(res, 200, "text/csv; charset=utf-8", body, `${kind}.csv`);
    return true;
  }

  if (url.pathname === "/api/admin/export.pdf" && req.method === "GET") {
    if (!need(actor, "finance") && !need(actor, "export")) return json(res, 403, { ok: false }), true;
    const summary = await overview(db, { summitId, from, to });
    const lines = [
      `Registrations: ${summary.registrations}`,
      `Ticket sales: ${summary.ticketSales}`,
      `Gross revenue cents: ${summary.grossRevenueCents}`,
      `Refunds cents: ${summary.refundsCents}`,
      `Expenses cents: ${summary.expensesCents}`,
      `Net profit cents: ${summary.netProfitCents}`,
      `Visitors recorded: ${summary.visitors}`,
      "Figures come from stored records only.",
    ];
    await audit(db, actor.actor, actor.role, "export.pdf", "finance");
    file(res, 200, "application/pdf", pdfReport("Artist Summit finance", lines), "finance.pdf");
    return true;
  }

  json(res, 404, { ok: false });
  return true;
}

export { ROLES };
