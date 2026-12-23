import { timingSafeEqual } from "node:crypto";

export const EVENT_SEEDS = [
  {
    id: "friday",
    title: "Welcome to Atlanta",
    venueName: "Josephine Lounge",
    venueAddress: "3277 Buford Highway NE, Brookhaven, GA 30329",
    eventDate: "2027-01-15",
    eventTime: "6 PM–2 AM ET",
  },
  {
    id: "saturday-panels",
    title: "Panels at Ours Studios",
    venueName: "Ours Studios",
    venueAddress: "5311 Dividend Dr, Decatur, GA 30035",
    eventDate: "2027-01-16",
    eventTime: "1 PM–6 PM ET",
  },
  {
    id: "sunday",
    title: "Special Event",
    venueName: "",
    venueAddress: "",
    eventDate: "2027-01-17",
    eventTime: "",
  },
  {
    id: "showcase",
    title: "Artist Showcase",
    venueName: "Smith’s Olde Bar",
    venueAddress: "1578 Piedmont Ave NE, Atlanta, GA 30324",
    eventDate: "",
    eventTime: "",
  },
];

const idPattern = /^[a-z0-9-]{1,40}$/;

export function adminSecretOk(expected, given) {
  if (!expected || typeof given !== "string" || !given) return false;
  const left = Buffer.from(expected);
  const right = Buffer.from(given);
  return left.length === right.length && timingSafeEqual(left, right);
}

function text(value, max) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}

function moneyToCents(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    const cents = Math.round(value * 100);
    return cents > 0 ? cents : 0;
  }
  if (typeof value !== "string") return 0;
  const trimmed = value.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return 0;
  const cents = Math.round(Number(trimmed) * 100);
  return cents > 0 ? cents : 0;
}

export function readListingInput(id, data) {
  if (!idPattern.test(id) || !data || typeof data !== "object") return null;
  const capacity = Number(data.capacity);
  return {
    id,
    title: text(data.title, 80),
    venueName: text(data.venueName, 80),
    venueAddress: text(data.venueAddress, 160),
    eventDate: text(data.eventDate, 40),
    eventTime: text(data.eventTime, 80),
    ticketName: text(data.ticketName, 80),
    unitAmount: moneyToCents(data.price),
    capacity: Number.isInteger(capacity) && capacity > 0 ? capacity : 0,
    info: text(data.info, 500),
  };
}

export function listingReady(listing) {
  return Boolean(
    listing?.title &&
      listing.venueName &&
      listing.ticketName &&
      listing.unitAmount > 0 &&
      listing.capacity > 0 &&
      listing.info,
  );
}

function publicListing(row) {
  return {
    id: row.id,
    title: row.title,
    venueName: row.venue_name,
    venueAddress: row.venue_address,
    eventDate: row.event_date,
    eventTime: row.event_time,
    ticketName: row.ticket_name,
    price: row.unit_amount ? (row.unit_amount / 100).toFixed(2) : "",
    unitAmount: row.unit_amount,
    capacity: row.capacity,
    info: row.info,
    published: row.published === 1,
  };
}

export async function ensureListings(db) {
  const now = new Date().toISOString();
  for (const seed of EVENT_SEEDS) {
    const existing = await db.prepare("SELECT id, title, event_time FROM ticket_listings WHERE id = ?").get(seed.id);
    if (existing) {
      if (seed.eventTime && !existing.event_time) {
        await db.prepare("UPDATE ticket_listings SET event_time = ?, updated_at = ? WHERE id = ? AND event_time = ''").run(
          seed.eventTime,
          now,
          seed.id,
        );
      }
      if (seed.id === "friday" && existing.title === "Josephine Lounge") {
        await db.prepare("UPDATE ticket_listings SET title = ?, updated_at = ? WHERE id = ? AND title = ?").run(
          seed.title,
          now,
          seed.id,
          "Josephine Lounge",
        );
      }
      continue;
    }
    await db.prepare(
      `INSERT INTO ticket_listings(
        id, title, venue_name, venue_address, event_date, event_time,
        ticket_name, unit_amount, capacity, info, published, updated_at
      ) VALUES(?, ?, ?, ?, ?, ?, '', 0, 0, '', 0, ?)`,
    ).run(seed.id, seed.title, seed.venueName, seed.venueAddress, seed.eventDate, seed.eventTime, now);
  }
}

export async function listListings(db) {
  await ensureListings(db);
  const rows = await db.prepare("SELECT * FROM ticket_listings").all();
  const order = new Map(EVENT_SEEDS.map((seed, index) => [seed.id, index]));
  return rows
    .map(publicListing)
    .sort((left, right) => (order.get(left.id) ?? 99) - (order.get(right.id) ?? 99));
}

export async function saveListing(db, id, data) {
  const listing = readListingInput(id, data);
  if (!listing || !listing.title) return null;
  await ensureListings(db);
  const current = await db.prepare("SELECT id FROM ticket_listings WHERE id = ?").get(id);
  if (!current) return null;
  await db.prepare(
    `UPDATE ticket_listings SET
      title = ?, venue_name = ?, venue_address = ?, event_date = ?, event_time = ?,
      ticket_name = ?, unit_amount = ?, capacity = ?, info = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    listing.title,
    listing.venueName,
    listing.venueAddress,
    listing.eventDate,
    listing.eventTime,
    listing.ticketName,
    listing.unitAmount,
    listing.capacity,
    listing.info,
    new Date().toISOString(),
    id,
  );
  return (await listListings(db)).find((item) => item.id === id);
}

export async function setPublished(db, id, published) {
  await ensureListings(db);
  const row = await db.prepare("SELECT * FROM ticket_listings WHERE id = ?").get(id);
  if (!row) return { error: 404 };
  if (published && !listingReady(publicListing(row))) return { error: 400 };
  await db.prepare("UPDATE ticket_listings SET published = ?, updated_at = ? WHERE id = ?").run(
    published ? 1 : 0,
    new Date().toISOString(),
    id,
  );
  return { listing: (await listListings(db)).find((item) => item.id === id) };
}

export async function publishedCatalog(db) {
  await ensureListings(db);
  const rows = await db.prepare("SELECT * FROM ticket_listings WHERE published = 1").all();
  return rows
    .map(publicListing)
    .filter(listingReady)
    .map((listing) => ({
      id: listing.id,
      name: listing.ticketName,
      currency: "usd",
      unitAmount: listing.unitAmount,
      capacity: listing.capacity,
      eventTitle: listing.title,
      venueName: listing.venueName,
      venueAddress: listing.venueAddress,
      eventDate: listing.eventDate,
      eventTime: listing.eventTime,
      info: listing.info,
    }));
}
