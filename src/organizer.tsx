import { FormEvent, useEffect, useState } from "react";

type Listing = {
  id: string;
  title: string;
  venueName: string;
  venueAddress: string;
  eventDate: string;
  eventTime: string;
  ticketName: string;
  price: string;
  capacity: number;
  info: string;
  published: boolean;
};

const secretKey = "artist-summit-organizer";

function adminHeaders(secret: string) {
  return {
    "Content-Type": "application/json",
    "X-Artist-Summit-Admin": secret,
  };
}

export default function Organizer() {
  const [secret, setSecret] = useState(() => sessionStorage.getItem(secretKey) || "");
  const [draftSecret, setDraftSecret] = useState("");
  const [tickets, setTickets] = useState<Listing[] | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");

  async function load(nextSecret: string) {
    const response = await fetch("/api/organizer/tickets", {
      headers: { "X-Artist-Summit-Admin": nextSecret },
    });
    if (!response.ok) throw Error();
    const data = await response.json();
    setTickets(Array.isArray(data.tickets) ? data.tickets : []);
  }

  useEffect(() => {
    if (!secret) return;
    load(secret).catch(() => {
      sessionStorage.removeItem(secretKey);
      setSecret("");
      setMessage("That organizer password was not accepted.");
    });
  }, [secret]);

  async function login(event: FormEvent) {
    event.preventDefault();
    setMessage("");
    const response = await fetch("/api/organizer/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: draftSecret }),
    });
    if (!response.ok) {
      setMessage("That organizer password was not accepted.");
      return;
    }
    sessionStorage.setItem(secretKey, draftSecret);
    setSecret(draftSecret);
  }

  function update(id: string, field: keyof Listing, value: string) {
    setTickets((current) =>
      (current || []).map((ticket) =>
        ticket.id === id
          ? { ...ticket, [field]: field === "capacity" ? Number(value) || 0 : value }
          : ticket,
      ),
    );
  }

  async function save(ticket: Listing) {
    setBusy(ticket.id);
    setMessage("");
    try {
      const response = await fetch(`/api/organizer/tickets/${ticket.id}`, {
        method: "PUT",
        headers: adminHeaders(secret),
        body: JSON.stringify(ticket),
      });
      if (!response.ok) throw Error();
      const data = await response.json();
      setTickets((current) =>
        (current || []).map((item) => (item.id === ticket.id ? data.listing : item)),
      );
      setMessage(`Saved ${ticket.title}. It is not public until you publish it.`);
    } catch {
      setMessage("Couldn’t save that ticket.");
    } finally {
      setBusy("");
    }
  }

  async function publish(ticket: Listing, published: boolean) {
    setBusy(ticket.id);
    setMessage("");
    try {
      const saved = await fetch(`/api/organizer/tickets/${ticket.id}`, {
        method: "PUT",
        headers: adminHeaders(secret),
        body: JSON.stringify(ticket),
      });
      if (!saved.ok) throw Error();
      const response = await fetch(
        `/api/organizer/tickets/${ticket.id}/${published ? "publish" : "unpublish"}`,
        { method: "POST", headers: adminHeaders(secret) },
      );
      if (!response.ok) throw Error();
      const data = await response.json();
      setTickets((current) =>
        (current || []).map((item) => (item.id === ticket.id ? data.listing : item)),
      );
      setMessage(
        published
          ? `${ticket.title} is published. Checkout is in test mode and does not charge a card.`
          : `${ticket.title} is no longer on sale.`,
      );
    } catch {
      setMessage("Publish needs a venue, ticket name, price, capacity, and info.");
    } finally {
      setBusy("");
    }
  }

  if (!secret) {
    return (
      <main className="organizer">
        <p>
          <a href="/">Artist Summit</a>
        </p>
        <h1>Organizer ticketing</h1>
        <form onSubmit={login}>
          <label>
            Organizer password
            <input
              type="password"
              value={draftSecret}
              onChange={(event) => setDraftSecret(event.target.value)}
              autoComplete="current-password"
              required
            />
          </label>
          {message && <p role="alert">{message}</p>}
          <button>Open ticketing</button>
        </form>
      </main>
    );
  }

  return (
    <main className="organizer">
      <p>
        <a href="/">Back to the site</a>
      </p>
      <h1>Organizer ticketing</h1>
      <p>
        Set the venue, price, capacity, and ticket info for each event, then publish.
        Nothing goes on sale until you publish it. Checkout stays in test mode and does
        not charge a card.
      </p>
      {message && <p role="status">{message}</p>}
      {(tickets || []).map((ticket) => (
        <form
          key={ticket.id}
          className="organizer-card"
          onSubmit={(event) => {
            event.preventDefault();
            save(ticket);
          }}
        >
          <h2>{ticket.title}</h2>
          <p>{ticket.published ? "Published" : "Draft"}</p>
          <label>
            Event name
            <input value={ticket.title} onChange={(event) => update(ticket.id, "title", event.target.value)} />
          </label>
          <label>
            Venue
            <input value={ticket.venueName} onChange={(event) => update(ticket.id, "venueName", event.target.value)} />
          </label>
          <label>
            Venue address
            <input
              value={ticket.venueAddress}
              onChange={(event) => update(ticket.id, "venueAddress", event.target.value)}
            />
          </label>
          <label>
            Date
            <input value={ticket.eventDate} onChange={(event) => update(ticket.id, "eventDate", event.target.value)} />
          </label>
          <label>
            Time
            <input
              value={ticket.eventTime}
              placeholder="Leave blank until the time is confirmed"
              onChange={(event) => update(ticket.id, "eventTime", event.target.value)}
            />
          </label>
          <label>
            Ticket name
            <input
              value={ticket.ticketName}
              onChange={(event) => update(ticket.id, "ticketName", event.target.value)}
            />
          </label>
          <label>
            Price in USD
            <input
              inputMode="decimal"
              value={ticket.price}
              onChange={(event) => update(ticket.id, "price", event.target.value)}
            />
          </label>
          <label>
            Capacity
            <input
              inputMode="numeric"
              value={ticket.capacity || ""}
              onChange={(event) => update(ticket.id, "capacity", event.target.value)}
            />
          </label>
          <label>
            Ticket info
            <textarea
              value={ticket.info}
              maxLength={500}
              onChange={(event) => update(ticket.id, "info", event.target.value)}
            />
          </label>
          <div className="organizer-actions">
            <button disabled={busy === ticket.id}>Save draft</button>
            {ticket.published ? (
              <button type="button" disabled={busy === ticket.id} onClick={() => publish(ticket, false)}>
                Unpublish
              </button>
            ) : (
              <button type="button" disabled={busy === ticket.id} onClick={() => publish(ticket, true)}>
                Publish
              </button>
            )}
          </div>
        </form>
      ))}
    </main>
  );
}
