import { FormEvent, useEffect, useMemo, useState } from "react";

const sessionKey = "artist-summit-admin";

type Session = { token: string; role: string; actor: string };

const sections = [
  ["overview", "Overview"],
  ["finance", "Finance"],
  ["contacts", "Contacts"],
  ["tickets", "Tickets"],
  ["artists", "Artists"],
  ["events", "Events"],
  ["sponsors", "Sponsors"],
  ["analytics", "Analytics"],
  ["content", "Content"],
  ["security", "Security"],
] as const;

function money(cents: number | null | undefined) {
  if (cents == null) return "Not set";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

function headers(token: string) {
  return { "Content-Type": "application/json", "X-Artist-Summit-Session": token };
}

export default function Admin() {
  const [session, setSession] = useState<Session | null>(() => {
    const raw = sessionStorage.getItem(sessionKey);
    return raw ? JSON.parse(raw) : null;
  });
  const [secret, setSecret] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [challenge, setChallenge] = useState("");
  const [section, setSection] = useState("overview");
  const [collapsed, setCollapsed] = useState(false);
  const [query, setQuery] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [message, setMessage] = useState("");
  const [data, setData] = useState<any>(null);
  const [notes, setNotes] = useState<any[]>([]);
  const [summit, setSummit] = useState("atlanta-2027");
  const [summits, setSummits] = useState<any[]>([]);
  const [mfaSecret, setMfaSecret] = useState("");

  const range = useMemo(() => {
    const params = new URLSearchParams();
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    if (summit) params.set("summit", summit);
    const text = params.toString();
    return text ? `?${text}` : "";
  }, [from, to, summit]);

  async function api(path: string, init: RequestInit = {}) {
    const response = await fetch(path, {
      ...init,
      headers: { ...headers(session?.token || ""), ...(init.headers || {}) },
    });
    if (response.status === 401) {
      sessionStorage.removeItem(sessionKey);
      setSession(null);
      throw Error("Sign in again.");
    }
    return response;
  }

  async function load(next = section) {
    if (!session) return;
    setMessage("");
    const paths: Record<string, string> = {
      overview: `/api/admin/overview${range}`,
      finance: `/api/admin/finance${range}`,
      contacts: `/api/admin/contacts?q=${encodeURIComponent(query)}`,
      tickets: "/api/admin/tickets",
      artists: "/api/admin/artists",
      events: "/api/admin/events",
      sponsors: "/api/admin/sponsors",
      analytics: `/api/admin/analytics${range}`,
      content: "/api/admin/content",
      security: "/api/admin/audit",
    };
    const response = await api(paths[next] || paths.overview);
    if (response.status === 403) {
      setData(null);
      setMessage("This role cannot open that section.");
      return;
    }
    const body = await response.json();
    setData(body);
    const notice = await api("/api/admin/notifications").then((item) => item.json());
    setNotes(Array.isArray(notice.items) ? notice.items : []);
    const events = await api(`/api/admin/events?summit=${encodeURIComponent(summit)}`);
    if (events.ok) {
      const body = await events.json();
      if (Array.isArray(body.summits)) setSummits(body.summits);
    }
  }

  useEffect(() => {
    load().catch((error) => setMessage(error.message || "Could not load the dashboard."));
  }, [session, section, range]);

  async function login(event: FormEvent) {
    event.preventDefault();
    setMessage("");
    const payload = challenge ? { challenge, code } : secret ? { secret } : { email, password };
    const response = await fetch("/api/admin/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await response.json();
    if (!response.ok) {
      setMessage("Those credentials were not accepted.");
      return;
    }
    if (body.mfa) {
      setChallenge(body.challenge);
      setMessage("Enter the authenticator code.");
      return;
    }
    const next = { token: body.token, role: body.role, actor: body.actor };
    sessionStorage.setItem(sessionKey, JSON.stringify(next));
    setSession(next);
  }

  async function download(path: string, name: string) {
    const response = await api(path);
    if (!response.ok) {
      setMessage("That export was not available.");
      return;
    }
    const blob = await response.blob();
    const href = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = href;
    link.download = name;
    link.click();
    URL.revokeObjectURL(href);
  }

  async function post(path: string, payload: unknown) {
    const response = await api(path, { method: "POST", body: JSON.stringify(payload) });
    if (!response.ok) {
      setMessage("That change was not saved.");
      return false;
    }
    await load();
    return true;
  }

  if (!session) {
    return (
      <main className="admin-login">
        <p>
          <a href="/">Artist Summit</a>
        </p>
        <h1>Admin</h1>
        <form onSubmit={login}>
          {challenge ? (
            <label>
              Authenticator code
              <input value={code} onChange={(event) => setCode(event.target.value)} inputMode="numeric" required />
            </label>
          ) : (
            <>
              <label>
                Organizer password
                <input type="password" value={secret} onChange={(event) => setSecret(event.target.value)} />
              </label>
              <p>Or sign in with a named account.</p>
              <label>
                Email
                <input value={email} onChange={(event) => setEmail(event.target.value)} />
              </label>
              <label>
                Password
                <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} />
              </label>
            </>
          )}
          {message && <p role="alert">{message}</p>}
          <button>Open dashboard</button>
        </form>
      </main>
    );
  }

  const summary = data?.summary || data;

  return (
    <div className={collapsed ? "admin collapsed" : "admin"}>
      <aside>
        <button type="button" className="admin-collapse" onClick={() => setCollapsed((value) => !value)}>
          {collapsed ? "Open" : "Collapse"}
        </button>
        <p className="admin-brand">Artist Summit</p>
        <nav>
          {sections.map(([id, label]) => (
            <button key={id} type="button" className={section === id ? "active" : ""} onClick={() => setSection(id)}>
              {label}
            </button>
          ))}
        </nav>
        <a href="/">Public site</a>
      </aside>
      <main>
        <header className="admin-top">
          <div>
            <h1>{sections.find(([id]) => id === section)?.[1]}</h1>
            <p>
              {session.actor} · {session.role}
            </p>
          </div>
          <form
            className="admin-search"
            onSubmit={(event) => {
              event.preventDefault();
              setSection("contacts");
              load("contacts");
            }}
          >
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search contacts" />
            <button>Search</button>
          </form>
          <label>
            From
            <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
          </label>
          <label>
            To
            <input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
          </label>
          <label>
            Summit
            <select value={summit} onChange={(event) => setSummit(event.target.value)}>
              {(summits.length ? summits : [{ id: "atlanta-2027", name: "Artist Summit", city: "Atlanta", year: 2027 }]).map((item) => (
                <option key={item.id} value={item.id}>
                  {item.city} {item.year}
                </option>
              ))}
            </select>
          </label>
        </header>
        {notes.length > 0 && (
          <div className="admin-notes" role="status">
            {notes.map((item) => (
              <p key={item.id}>{item.text}</p>
            ))}
          </div>
        )}
        {message && <p role="alert">{message}</p>}
        {section === "overview" && summary && (
          <>
            <div className="admin-cards">
              <article>
                <b>Visitors</b>
                <strong>{summary.visitors ?? 0}</strong>
                <span>{summary.uniqueVisitors ?? 0} unique</span>
              </article>
              <article>
                <b>Registrations</b>
                <strong>{summary.registrations ?? 0}</strong>
                <span>{summary.applications ?? 0} artist or DJ signups</span>
              </article>
              <article>
                <b>Ticket sales</b>
                <strong>{summary.ticketSales ?? 0}</strong>
                <span>{money(summary.grossRevenueCents)}</span>
              </article>
              <article>
                <b>Net</b>
                <strong>{money(summary.netProfitCents)}</strong>
                <span>Expenses {money(summary.expensesCents)}</span>
              </article>
              <article>
                <b>Conversion</b>
                <strong>{summary.conversionRate == null ? "—" : `${Math.round(summary.conversionRate * 100)}%`}</strong>
                <span>{summary.conversionNote || "Registrations divided by unique visitors"}</span>
              </article>
              <article>
                <b>Audience</b>
                <strong>{summary.subscribers ?? 0}</strong>
                <span>{summary.waitlist ?? 0} waitlist</span>
              </article>
            </div>
            <section className="admin-panel">
              <h2>Signups by day</h2>
              {(summary.signupsByDay || []).length === 0 ? (
                <p>No signup records in this range.</p>
              ) : (
                <div className="admin-bars">
                  {summary.signupsByDay.map((row: any) => (
                    <div key={row.date}>
                      <span>{row.date}</span>
                      <i style={{ width: `${Math.min(100, row.count * 12)}%` }} />
                      <b>{row.count}</b>
                    </div>
                  ))}
                </div>
              )}
            </section>
            <section className="admin-panel">
              <h2>Recent activity</h2>
              {(summary.recentActivity || []).length === 0 ? (
                <p>No recent records.</p>
              ) : (
                <ul>
                  {summary.recentActivity.map((item: any, index: number) => (
                    <li key={`${item.kind}-${index}`}>
                      {item.label} · {item.at}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="admin-panel">
              <h2>Integrations</h2>
              <ul>
                {Object.entries(summary.integrations || {}).map(([name, value]) => (
                  <li key={name}>
                    {name}: {String(value)}
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
        {section === "finance" && data && (
          <section className="admin-panel">
            <h2>Profit and loss</h2>
            <p>Gross {money(data.summary?.grossRevenueCents)}</p>
            <p>Refunds {money(data.summary?.refundsCents)}</p>
            <p>Expenses {money(data.summary?.expensesCents)}</p>
            <p>Net {money(data.summary?.netProfitCents)}</p>
            <p>Outstanding checkouts {money(data.summary?.outstandingCents)}</p>
            <p>Budget {money(data.summary?.budgetCents)}</p>
            <p>{data.summary?.merchandiseNote}</p>
            <p>
              <button type="button" onClick={() => download("/api/admin/export.csv?kind=orders", "orders.csv")}>
                Download orders CSV
              </button>
              <button type="button" onClick={() => download("/api/admin/export.pdf", "finance.pdf")}>
                Download finance PDF
              </button>
            </p>
            <form
              onSubmit={async (event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                await post("/api/admin/expenses", {
                  category: form.get("category"),
                  amount: form.get("amount"),
                  incurredOn: form.get("incurredOn"),
                  note: form.get("note"),
                });
              }}
            >
              <label>
                Category
                <input name="category" required />
              </label>
              <label>
                Amount
                <input name="amount" inputMode="decimal" required />
              </label>
              <label>
                Date
                <input name="incurredOn" type="date" required />
              </label>
              <label>
                Note
                <input name="note" />
              </label>
              <button>Add expense</button>
            </form>
            <table>
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Status</th>
                  <th>Amount</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {(data.orders || []).map((order: any) => (
                  <tr key={order.id}>
                    <td>{order.id}</td>
                    <td>{order.status}</td>
                    <td>{money(order.unit_amount)}</td>
                    <td>
                      {order.status === "paid" && (
                        <button type="button" onClick={() => post("/api/admin/refund", { orderId: order.id })}>
                          Record refund
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {(data.orders || []).length === 0 && <p>No orders recorded.</p>}
            <h2>Expenses</h2>
            {(data.expenses || []).length === 0 ? (
              <p>No expenses recorded.</p>
            ) : (
              <ul>
                {data.expenses.map((row: any) => (
                  <li key={row.id}>
                    {row.incurred_on} · {row.category} · {money(row.amount_cents)}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        {section === "contacts" && (
          <section className="admin-panel">
            <p>
              <button type="button" onClick={() => download("/api/admin/export.csv?kind=contacts", "contacts.csv")}>
                Download contacts CSV
              </button>
            </p>
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Kinds</th>
                  <th>Consent</th>
                </tr>
              </thead>
              <tbody>
                {(data?.contacts || []).map((row: any) => (
                  <tr key={row.email}>
                    <td>{row.name}</td>
                    <td>{row.email}</td>
                    <td>{(row.kinds || []).join(", ")}</td>
                    <td>
                      {row.updates ? "updates" : ""} {row.tickets ? "waitlist" : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {(data?.contacts || []).length === 0 && <p>No contacts recorded.</p>}
            <EmailPanel token={session.token} />
          </section>
        )}
        {section === "tickets" && (
          <section className="admin-panel">
            <p>
              <button type="button" onClick={() => download("/api/admin/export.csv?kind=attendees", "attendees.csv")}>
                Download attendee CSV
              </button>
            </p>
            {(data?.listings || []).map((listing: any) => (
              <p key={listing.id}>
                {listing.title}: {listing.published ? "published" : "draft"} · {listing.ticketName || "No ticket name"} ·{" "}
                {listing.price ? `$${listing.price}` : "No price"} · capacity {listing.capacity || "not set"}
              </p>
            ))}
            <p>
              Edit venue, price, and publish from <a href="/organizer">organizer ticketing</a>.
            </p>
            <h2>Orders</h2>
            {(data?.orders || []).length === 0 ? (
              <p>No orders recorded.</p>
            ) : (
              <ul>
                {data.orders.map((order: any) => (
                  <li key={order.id}>
                    {order.id} · {order.status} · {money(order.unit_amount)}
                  </li>
                ))}
              </ul>
            )}
            <h2>Check-in</h2>
            <p>
              {data?.checkedIn || 0} checked in · {data?.activePasses || 0} active passes
            </p>
            <form
              onSubmit={async (event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                await post("/api/admin/checkin", { code: form.get("code") });
              }}
            >
              <label>
                Admission code
                <input name="code" required />
              </label>
              <button>Check in</button>
            </form>
            {(data?.admissions || []).length === 0 ? (
              <p>No admissions recorded.</p>
            ) : (
              <div className="admin-passes">
                {data.admissions.map((row: any) => (
                  <article key={row.code} className="admin-card">
                    <p>{row.code}</p>
                    <p>
                      {row.status}
                      {row.checked_in_at ? ` · checked in ${row.checked_in_at}` : ""}
                    </p>
                    {row.qr ? <div dangerouslySetInnerHTML={{ __html: row.qr }} /> : null}
                  </article>
                ))}
              </div>
            )}
            <h2>Promo codes</h2>
            {(data?.promos || []).length === 0 && <p>No promo codes recorded.</p>}
            <ul>
              {(data?.promos || []).map((row: any) => (
                <li key={row.code}>
                  {row.code} · {row.percent_off}% 
                </li>
              ))}
            </ul>
            <form
              onSubmit={async (event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                await post("/api/admin/promo", { code: form.get("code"), percentOff: Number(form.get("percentOff")) });
              }}
            >
              <label>
                Code
                <input name="code" required />
              </label>
              <label>
                Percent off
                <input name="percentOff" inputMode="numeric" required />
              </label>
              <button>Save promo code</button>
            </form>
          </section>
        )}
        {section === "artists" && (
          <section className="admin-panel">
            <p>
              <button type="button" onClick={() => download("/api/admin/export.csv?kind=applications", "applications.csv")}>
                Download applications CSV
              </button>
            </p>
            {(data?.applications || []).length === 0 && <p>No artist or DJ signups recorded.</p>}
            {(data?.applications || []).map((row: any) => (
              <article key={row.email} className="admin-card">
                <h2>{row.stage_name}</h2>
                <p>
                  {row.role} · {row.city} · {row.status}
                </p>
                <p>{row.email}</p>
                <p>
                  <a href={row.streaming_url}>{row.streaming_url}</a>
                </p>
                <p>Signup is not a booking. Payment is not collected for showcase signups.</p>
                {(data?.notes || [])
                  .filter((note: any) => note.email === row.email)
                  .map((note: any) => (
                    <p key={note.id}>
                      Note: {note.note}
                    </p>
                  ))}
                {(data?.slots || [])
                  .filter((slot: any) => slot.email === row.email)
                  .map((slot: any) => (
                    <p key={slot.id}>Performance: {slot.slot_label}</p>
                  ))}
                <form
                  onSubmit={async (event) => {
                    event.preventDefault();
                    const form = new FormData(event.currentTarget);
                    await post("/api/admin/events/item", {
                      kind: "performance",
                      email: row.email,
                      slotLabel: form.get("slotLabel"),
                    });
                    await load("artists");
                  }}
                >
                  <label>
                    Performance slot
                    <input name="slotLabel" placeholder="Only enter a confirmed slot" required />
                  </label>
                  <button>Save slot</button>
                </form>
                <button type="button" onClick={() => post("/api/admin/artists/decision", { email: row.email, status: "approved" })}>
                  Approve
                </button>
                <button type="button" onClick={() => post("/api/admin/artists/decision", { email: row.email, status: "declined" })}>
                  Decline
                </button>
                <form
                  onSubmit={async (event) => {
                    event.preventDefault();
                    const form = new FormData(event.currentTarget);
                    await post("/api/admin/artists/note", { email: row.email, note: form.get("note") });
                  }}
                >
                  <label>
                    Internal note
                    <input name="note" required />
                  </label>
                  <button>Save note</button>
                </form>
              </article>
            ))}
          </section>
        )}
        {section === "events" && (
          <section className="admin-panel">
            {(data?.summits || []).map((summit: any) => (
              <p key={summit.id}>
                {summit.name} · {summit.city} · {summit.year} · {summit.starts_on || "start not set"} to{" "}
                {summit.ends_on || "end not set"}
              </p>
            ))}
            <form
              onSubmit={async (event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                await post("/api/admin/events/item", {
                  kind: "summit",
                  name: form.get("name"),
                  city: form.get("city"),
                  year: Number(form.get("year")),
                  startsOn: form.get("startsOn"),
                  endsOn: form.get("endsOn"),
                });
              }}
            >
              <label>
                Summit name
                <input name="name" required />
              </label>
              <label>
                City
                <input name="city" required />
              </label>
              <label>
                Year
                <input name="year" inputMode="numeric" required />
              </label>
              <label>
                Starts
                <input name="startsOn" type="date" />
              </label>
              <label>
                Ends
                <input name="endsOn" type="date" />
              </label>
              <button>Add summit</button>
            </form>
            <h2>Speakers</h2>
            {(data?.speakers || []).length === 0 && <p>No speakers recorded.</p>}
            <ul>
              {(data?.speakers || []).map((row: any) => (
                <li key={row.id}>
                  {row.name} · {row.session_title}
                </li>
              ))}
            </ul>
            <form
              onSubmit={async (event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                await post("/api/admin/events/item", {
                  kind: "speaker",
                  name: form.get("name"),
                  role: form.get("role"),
                  sessionTitle: form.get("sessionTitle"),
                });
              }}
            >
              <input name="name" placeholder="Speaker name" required />
              <input name="role" placeholder="Role" />
              <input name="sessionTitle" placeholder="Session" />
              <button>Add speaker</button>
            </form>
            <h2>Staff</h2>
            {(data?.staff || []).length === 0 && <p>No staff assignments recorded.</p>}
            <form
              onSubmit={async (event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                await post("/api/admin/events/item", { kind: "staff", name: form.get("name"), duty: form.get("duty") });
              }}
            >
              <input name="name" placeholder="Name" required />
              <input name="duty" placeholder="Duty" required />
              <button>Add staff</button>
            </form>
            <h2>Vendors</h2>
            {(data?.vendors || []).length === 0 && <p>No vendors recorded.</p>}
            <ul>
              {(data?.vendors || []).map((row: any) => (
                <li key={row.id}>
                  {row.name} · {row.category} · {row.status}
                </li>
              ))}
            </ul>
            <form
              onSubmit={async (event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                await post("/api/admin/events/item", {
                  kind: "vendor",
                  name: form.get("name"),
                  category: form.get("category"),
                  amount: form.get("amount"),
                });
              }}
            >
              <input name="name" placeholder="Vendor" required />
              <input name="category" placeholder="Category" />
              <input name="amount" placeholder="Amount" />
              <button>Add vendor</button>
            </form>
            <h2>Checklist</h2>
            {(data?.checklist || []).length === 0 && <p>No checklist items recorded.</p>}
            <form
              onSubmit={async (event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                await post("/api/admin/events/item", { kind: "checklist", title: form.get("title"), dueOn: form.get("dueOn") });
              }}
            >
              <input name="title" placeholder="Task" required />
              <input name="dueOn" type="date" />
              <button>Add task</button>
            </form>
          </section>
        )}
        {section === "sponsors" && (
          <section className="admin-panel">
            {(data?.sponsors || []).length === 0 && <p>No sponsors recorded.</p>}
            <ul>
              {(data?.sponsors || []).map((row: any) => (
                <li key={row.id}>
                  {row.name} · {row.status} · {money(row.amount_cents)} · {row.payment_status}
                </li>
              ))}
            </ul>
            <form
              onSubmit={async (event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                await post("/api/admin/sponsors", {
                  name: form.get("name"),
                  packageName: form.get("packageName"),
                  amount: form.get("amount"),
                  status: form.get("status"),
                });
              }}
            >
              <input name="name" placeholder="Sponsor" required />
              <input name="packageName" placeholder="Package" />
              <input name="amount" placeholder="Amount" />
              <input name="status" placeholder="prospect" />
              <button>Add sponsor</button>
            </form>
          </section>
        )}
        {section === "analytics" && data && (
          <section className="admin-panel">
            <p>
              {data.views} recorded views · {data.uniqueVisitors} unique visitors
            </p>
            <p>{data.unavailableNote}</p>
            <h2>Pages</h2>
            {(data.pages || []).length === 0 ? <p>No page views recorded.</p> : null}
            <ul>
              {(data.pages || []).map((row: any) => (
                <li key={row.name}>
                  {row.name}: {row.count}
                </li>
              ))}
            </ul>
            <h2>Referrers</h2>
            {(data.referrers || []).length === 0 ? <p>No referrers recorded.</p> : null}
            <ul>
              {(data.referrers || []).map((row: any) => (
                <li key={row.name || "direct"}>
                  {row.name || "direct"}: {row.count}
                </li>
              ))}
            </ul>
            <h2>Devices</h2>
            <ul>
              {(data.devices || []).map((row: any) => (
                <li key={row.name}>
                  {row.name}: {row.count}
                </li>
              ))}
            </ul>
          </section>
        )}
        {section === "content" && (
          <section className="admin-panel">
            {(data?.blocks || []).length === 0 && <p>No content overrides recorded. The public page still uses its current copy.</p>}
            <ul>
              {(data?.blocks || []).map((row: any) => (
                <li key={row.id}>
                  {row.kind}: {row.title} · {row.published ? "published" : "draft"}
                </li>
              ))}
            </ul>
            <form
              onSubmit={async (event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                await post("/api/admin/content", {
                  kind: form.get("kind"),
                  title: form.get("title"),
                  body: form.get("body"),
                  published: form.get("published") === "on",
                });
              }}
            >
              <select name="kind" defaultValue="announcement">
                <option value="announcement">Announcement</option>
                <option value="faq">FAQ</option>
                <option value="banner">Banner</option>
              </select>
              <input name="title" placeholder="Title" required />
              <textarea name="body" required />
              <label>
                <input name="published" type="checkbox" /> Publish on the site
              </label>
              <button>Save content</button>
            </form>
          </section>
        )}
        {section === "security" && (
          <section className="admin-panel">
            {data == null ? (
              <p>Audit history is limited to the super administrator.</p>
            ) : (
              <>
                <h2>Accounts</h2>
                {(data.users || []).length === 0 && <p>No named accounts yet. The organizer password can open this dashboard.</p>}
                <ul>
                  {(data.users || []).map((user: any) => (
                    <li key={user.id}>
                      {user.email} · {user.role} · MFA {user.totp_enabled ? "on" : "off"}
                    </li>
                  ))}
                </ul>
                <form
                  onSubmit={async (event) => {
                    event.preventDefault();
                    const form = new FormData(event.currentTarget);
                    await post("/api/admin/users", {
                      email: form.get("email"),
                      name: form.get("name"),
                      role: form.get("role"),
                      password: form.get("password"),
                    });
                  }}
                >
                  <input name="name" placeholder="Name" required />
                  <input name="email" placeholder="Email" required />
                  <select name="role" defaultValue="staff">
                    <option value="super">Super Administrator</option>
                    <option value="finance">Finance</option>
                    <option value="marketing">Marketing</option>
                    <option value="operations">Event Operations</option>
                    <option value="staff">Staff</option>
                  </select>
                  <input name="password" type="password" placeholder="Password, 12+ characters" required />
                  <button>Create account</button>
                </form>
                {session.actor !== "bootstrap" && (
                  <div>
                    <h2>Authenticator MFA</h2>
                    <button
                      type="button"
                      onClick={async () => {
                        const response = await api("/api/admin/mfa/start", { method: "POST", body: "{}" });
                        const body = await response.json();
                        if (body.secret) setMfaSecret(body.secret);
                        else setMessage(body.error || "MFA could not start.");
                      }}
                    >
                      Start MFA
                    </button>
                    {mfaSecret && <p>Add this secret to an authenticator app: {mfaSecret}</p>}
                    <form
                      onSubmit={async (event) => {
                        event.preventDefault();
                        const form = new FormData(event.currentTarget);
                        await post("/api/admin/mfa/confirm", { code: form.get("code") });
                      }}
                    >
                      <input name="code" placeholder="6-digit code" required />
                      <button>Confirm MFA</button>
                    </form>
                  </div>
                )}
                <h2>Audit log</h2>
                <ul>
                  {(data.events || []).map((row: any) => (
                    <li key={row.id}>
                      {row.created_at} · {row.actor} · {row.action} · {row.target}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}
      </main>
    </div>
  );
}

function EmailPanel({ token }: { token: string }) {
  const [report, setReport] = useState<any>(null);
  useEffect(() => {
    fetch("/api/admin/email", { headers: { "X-Artist-Summit-Session": token } })
      .then((response) => response.json())
      .then(setReport)
      .catch(() => setReport(null));
  }, [token]);
  if (!report?.ok) return null;
  return (
    <div>
      <h2>Email</h2>
      <p>{report.messages} outbox records</p>
      <p>
        Unsubscribed {report.unsubscribed}
        {report.unsubscribeRate == null ? "" : ` · ${Math.round(report.unsubscribeRate * 100)}%`}
      </p>
      <p>{report.engagementNote}</p>
    </div>
  );
}
