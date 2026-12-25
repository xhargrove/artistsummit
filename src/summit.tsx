import { useEffect, useRef, useState } from "react";
import {
  calendarFilename,
  calendarHref,
  dayCards,
  dayHeading,
  events,
  featuredEvent,
  fullAddress,
  hasCalendar,
  mapUrl,
  timeLabel,
  venueAnswers,
  type ProgramEvent,
} from "./events";
const sessions = [
  [
    "Industry panels",
    "Hear how DJs, managers and artists decide which records to champion and how to get yours heard.",
  ],
  [
    "Artist Showcase",
    "See independent artists perform at Smith’s Olde Bar in conjunction with Coalition DJs. Date and time will be posted here.",
  ],
  [
    "Networking",
    "Meet the producers, DJs and creatives behind Atlanta records and find collaborators for your next project.",
  ],
];
const flyers = [
  {
    src: "/flyers/atlanta-2027.webp",
    alt: "Artist Summit flyer for January 15–17, 2027 in Atlanta, GA",
  },
  {
    src: "/flyers/welcome-to-atlanta.webp",
    alt: "Welcome to Atlanta flyer for Friday, January 15, 2027 at Josephine Lounge",
  },
  {
    src: "/flyers/power-panel.webp",
    alt: "Power Panel flyer for Saturday, January 16, 2027 at Ours Studios",
  },
];
function FlyerCarousel() {
  const [index, setIndex] = useState(0);
  const swipeX = useRef<number | null>(null);
  const count = flyers.length;
  const many = count > 1;
  const flyer = flyers[index] ?? flyers[0];
  function go(delta: number) {
    if (!many) return;
    setIndex((current) => (current + delta + count) % count);
  }
  if (!flyer) return null;
  return (
    <section
      id="flyers"
      className="flyer-carousel"
      aria-roledescription="carousel"
      aria-label="Artist Summit flyers"
      tabIndex={many ? 0 : undefined}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          go(-1);
        }
        if (event.key === "ArrowRight") {
          event.preventDefault();
          go(1);
        }
      }}
    >
      <div
        className="flyer-stage"
        onPointerDown={(event) => {
          swipeX.current = event.clientX;
        }}
        onPointerUp={(event) => {
          if (swipeX.current == null) return;
          const dx = event.clientX - swipeX.current;
          swipeX.current = null;
          if (dx > 40) go(-1);
          if (dx < -40) go(1);
        }}
        onPointerCancel={() => {
          swipeX.current = null;
        }}
      >
        <img
          src={flyer.src}
          alt={flyer.alt}
          decoding="async"
        />
      </div>
      {many && (
        <div className="flyer-controls">
          <button type="button" onClick={() => go(-1)}>
            Previous flyer
          </button>
          <div className="flyer-dots">
            {flyers.map((item, i) => (
              <button
                key={item.src}
                type="button"
                aria-label={"Show flyer " + (i + 1)}
                aria-current={i === index ? "true" : undefined}
                onClick={() => setIndex(i)}
              />
            ))}
          </div>
          <button type="button" onClick={() => go(1)}>
            Next flyer
          </button>
        </div>
      )}
      {many && (
        <p className="flyer-status" aria-live="polite">
          Flyer {index + 1} of {count}
        </p>
      )}
    </section>
  );
}
function Showcase({ event }: { event: ProgramEvent }) {
  const address = event.address ? fullAddress(event.address) : "";
  const directions = mapUrl(event);
  const calendar = calendarHref(event);
  return (
    <div className="showcase">
      <div>
        {event.partner && <b>In conjunction with {event.partner}</b>}
        <h3>{event.title}</h3>
        {timeLabel(event)}
      </div>
      <div>
        {event.venueName && <strong>{event.venueName}</strong>}
        {address && <address>{address}</address>}
        {directions && (
          <a
            href={directions}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={
              "Get directions to " + (event.venueName ?? address)
            }
          >
            Get directions ↗
          </a>
        )}
        {hasCalendar(event) && calendar && (
          <a
            className="calendar"
            href={calendar}
            download={calendarFilename(event)}
          >
            Add to calendar
          </a>
        )}
      </div>
    </div>
  );
}
function Logo() {
  return (
    <a href="#" className="logo">
      <img src="/logo.png" alt="Artist Summit" width="450" height="147" />
    </a>
  );
}
type Offer = {
  id: string;
  name: string;
  currency: string;
  unitAmount: number;
  remaining: number;
  eventTitle?: string;
  venueName?: string;
  venueAddress?: string;
  eventDate?: string;
  eventTime?: string;
  info?: string;
};
function money(pass: Offer) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: pass.currency.toUpperCase(),
  }).format(pass.unitAmount / 100);
}
export default function Summit({ link }: { link: string }) {
  const modal = useRef<HTMLDialogElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const applyAlertRef = useRef<HTMLParagraphElement>(null);
  const [mode, setMode] = useState<"updates" | "tickets" | "perform">("updates"),
    [status, set] = useState("");
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [buying, setBuying] = useState("");
  const [applicationsOpen, setApplicationsOpen] = useState(false);
  const [announcements, setAnnouncements] = useState<{ id: string; kind: string; title: string; body: string }[]>([]);
  const [applyStatus, setApplyStatus] = useState("");
  const ticket = mode === "tickets";
  const perform = mode === "perform";
  useEffect(() => {
    let gone = false;
    fetch("/api/offers")
      .then((response) => response.json())
      .then((data) => {
        if (!gone) setOffers(data?.checkout && Array.isArray(data.passes) ? data.passes : []);
      })
      .catch(() => {
        if (!gone) setOffers([]);
      });
    const visitorId = localStorage.getItem("artist-summit-visitor") || "";
    fetch("/api/visit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        visitorId,
        path: location.pathname || "/",
        referrerHost: document.referrer ? new URL(document.referrer).host : "",
        device: matchMedia("(max-width: 760px)").matches ? "mobile" : "desktop",
      }),
    })
      .then((response) => response.json())
      .then((data) => {
        if (data?.visitorId) localStorage.setItem("artist-summit-visitor", data.visitorId);
      })
      .catch(() => {});
    fetch("/api/content")
      .then((response) => response.json())
      .then((data) => {
        if (!gone && Array.isArray(data?.blocks)) setAnnouncements(data.blocks);
      })
      .catch(() => {});
    fetch("/api/applications")
      .then((response) => response.json())
      .then((data) => {
        if (!gone) setApplicationsOpen(data?.open === true);
      })
      .catch(() => {
        if (!gone) setApplicationsOpen(false);
      });
    return () => {
      gone = true;
    };
  }, []);
  useEffect(() => {
    if (status === "error") alertRef.current?.focus();
  }, [status]);
  useEffect(() => {
    if (applyStatus === "error") applyAlertRef.current?.focus();
  }, [applyStatus]);
  function open(next: "updates" | "tickets" | "perform" = "updates") {
    setMode(next);
    set("");
    setApplyStatus("");
    modal.current?.showModal();
  }
  const showcase = featuredEvent(events);
  const onSale = offers || [];
  async function checkout(passId: string) {
    setBuying(passId);
    try {
      const promo = (document.getElementById(`promo-${passId}`) as HTMLInputElement | null)?.value || "";
      const response = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passId, promoCode: promo }),
      });
      const data = await response.json();
      if (!response.ok || !data.url) throw Error();
      window.location.assign(data.url);
    } catch {
      setBuying("");
    }
  }
  const buy = onSale.length ? (
    <a className="btn" href="#tickets">
      Get tickets <span>↓</span>
    </a>
  ) : link ? (
    <a className="btn" href={link}>
      Buy tickets ↗
    </a>
  ) : (
    <button onClick={() => open("tickets")}>
      Join ticket waitlist <span>↗</span>
    </button>
  );
  return (
    <>
      <header>
        <Logo />
        <nav>
          <a href="#about">About</a>
          <a href="#events">Events</a>
          <a href="#tickets">Tickets</a>
          <a href="#faq">FAQ</a>
        </nav>
        <button onClick={() => open()}>
          Sign up <span>↗</span>
        </button>
      </header>
      <main>
        {announcements
          .filter((block) => block.kind === "announcement" || block.kind === "banner")
          .map((block) => (
            <aside key={block.id} className="site-banner">
              <strong>{block.title}</strong>
              <p>{block.body}</p>
            </aside>
          ))}
        <article>
          <b>
            <svg
              width="18"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M12 22S4 14 4 9a8 8 0 1 1 16 0q0 5-8 13Z" />
              <circle cx="12" cy="9" r="3" />
            </svg>
            Atlanta, GA · January 15–17, 2027
          </b>
          <h1>
            ARTIST
            <br />
            <em>SUMMIT</em>
          </h1>
          <p>
            Where independent artists, DJs and industry leaders connect to shape
            the future of music.
          </p>
          <div className="actions">
            {buy}
            {applicationsOpen && (
              <button className="outline" onClick={() => open("perform")}>
                Artist / DJ signup <span>↗</span>
              </button>
            )}
            <a className="outline btn" href="#events">
              View schedule <span>↓</span>
            </a>
          </div>
        </article>
        <aside aria-hidden="true">
          {[...sessions, ...sessions, ...sessions].map(([title], i) => (
            <strong key={i}>✳　{title}</strong>
          ))}
        </aside>
        <FlyerCarousel />
        <section id="about">
          <b>01 / About</b>
          <h2>Inside the summit</h2>
          <p>
            The Artist Summit is an extension of the DJ Power Summit (DPS),
            created to bridge the gap between independent artists and the music
            industry's most influential decision-makers.
          </p>
          <p>
            Built on the foundation of DJ culture, artist development, music
            discovery, and industry relationships, the Artist Summit provides a
            dedicated platform for emerging and established artists to showcase
            their talent, expand their networks, gain industry knowledge, and
            create meaningful opportunities for career advancement.
          </p>
          <p>
            Through live performances, educational panels, strategic networking,
            and direct engagement with DJs, producers, executives, and industry
            professionals, we empower artists with the knowledge, connections,
            and exposure necessary to navigate an evolving music business.
          </p>
          <p>Our mission is simple: to turn independent talent into industry opportunity.</p>
        </section>
        <section id="events">
          <b>02 / Events</b>
          <h2>Summit schedule</h2>
          <div className="days">
            {dayCards(events).map((event) => {
              const address = event.address ? fullAddress(event.address) : "";
              const directions = mapUrl(event);
              const calendar = calendarHref(event);
              return (
                <div key={event.id}>
                  <b>{event.date ? dayHeading(event.date) : "Date to be announced"}</b>
                  <h3>{event.title}</h3>
                  {event.venueName && !event.title.includes(event.venueName) && (
                    <div className="venue">{event.venueName}</div>
                  )}
                  <div>{timeLabel(event)}</div>
                  {event.performanceNote && <p className="slots">{event.performanceNote}</p>}
                  {event.contactName && event.contactPhone && (
                    <p className="slots">
                      Contact {event.contactName}{" "}
                      <a href={`tel:+1${event.contactPhone.replaceAll("-", "")}`}>
                        {event.contactPhone}
                      </a>
                    </p>
                  )}
                  {address && directions && (
                    <>
                      <address>{address}</address>
                      <a
                        href={directions}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={"Get directions to " + address}
                      >
                        Get directions ↗
                      </a>
                    </>
                  )}
                  {hasCalendar(event) && calendar && (
                    <a
                      className="calendar"
                      href={calendar}
                      download={calendarFilename(event)}
                    >
                      Add to calendar
                    </a>
                  )}
                </div>
              );
            })}
          </div>
          {showcase && <Showcase event={showcase} />}
          {applicationsOpen && (
            <button onClick={() => open("perform")}>
              Artist / DJ signup <span>↗</span>
            </button>
          )}
          <h3>Planned sessions</h3>
          {sessions.map(([q, a]) => (
            <details key={q}>
              <summary>{q}</summary>
              <p>{a}</p>
            </details>
          ))}
          <button onClick={() => open()}>
            Get event updates <span>↗</span>
          </button>
        </section>
        <section id="tickets">
          <b>03 / Tickets</b>
          <h2>{onSale.length || link ? "Get your tickets" : "Ticket waitlist"}</h2>
          <p>
            {onSale.length
              ? "The server checks the pass, price, and how many are left. The waitlist does not reserve a ticket."
              : link
                ? "See available passes and pricing at checkout."
                : "Join the list for an email when tickets go on sale. Joining is free and does not reserve a ticket."}
          </p>
          {onSale.length > 0 && (
            <div className="passes">
              {onSale.map((pass) => (
                <div key={pass.id}>
                  <h3>{pass.eventTitle || pass.name}</h3>
                  <p>
                    {pass.name} · {money(pass)} · {pass.remaining} remaining
                  </p>
                  {(pass.eventDate || pass.eventTime) && (
                    <p>
                      {[pass.eventDate, pass.eventTime].filter(Boolean).join(" · ")}
                    </p>
                  )}
                  {pass.venueName && <p>{pass.venueName}</p>}
                  {pass.venueAddress && <address>{pass.venueAddress}</address>}
                  {pass.info && <p>{pass.info}</p>}
                  <label>
                    Promo code
                    <input id={`promo-${pass.id}`} />
                  </label>
                  <button
                    disabled={pass.remaining < 1 || buying === pass.id}
                    onClick={() => checkout(pass.id)}
                  >
                    {pass.remaining < 1 ? "Sold out" : "Checkout"} <span>↗</span>
                  </button>
                </div>
              ))}
            </div>
          )}
          {onSale.length ? (
            <button onClick={() => open("tickets")}>
              Join ticket waitlist <span>↗</span>
            </button>
          ) : (
            buy
          )}
        </section>
        <section id="faq">
          <b>04 / FAQ</b>
          <h2>Questions</h2>
          {[
            [
              "Who can attend?",
              "The summit is for independent artists, DJs, producers, managers and anyone building a career in music.",
            ],
            ...venueAnswers().map((item) => [item.q, item.a] as [string, string]),
            [
              "How can I perform?",
              applicationsOpen
                ? "Performance slots are available for Welcome to Atlanta on Friday at Josephine Lounge. Contact DJ3 at 316-214-2436. The artist and DJ signup on this site is for attendance at the summit."
                : "Performance slots are available for Welcome to Atlanta on Friday at Josephine Lounge. Contact DJ3 at 316-214-2436. Artist and DJ attendance signup is not open yet. Sign up for event news to hear when it opens.",
            ],
            ...announcements
              .filter((block) => block.kind === "faq")
              .map((block) => [block.title, block.body] as [string, string]),
          ].map(([q, a]) => (
            <details key={q}>
              <summary>{q}</summary>
              <p>{a}</p>
            </details>
          ))}
        </section>
      </main>
      <footer>
        <Logo />
        <a href="/admin">Admin</a>
        <a href="#">Back to top ↑</a>
      </footer>
      <dialog ref={modal} aria-labelledby="heading">
        <button
          className="close"
          aria-label="Close"
          onClick={() => modal.current?.close()}
        >
          ×
        </button>
        <h2 id="heading">
          {perform
            ? applyStatus === "done"
              ? "Signup received"
              : "Artist / DJ signup"
            : status === "done"
              ? "You’re on the list"
              : ticket
                ? "Ticket waitlist"
                : "Event updates"}
        </h2>
        {applicationsOpen && !ticket && status !== "done" && applyStatus !== "done" && (
          <div className="signup-modes" role="group" aria-label="Signup type">
            <button
              type="button"
              aria-pressed={!perform}
              onClick={() => {
                setMode("updates");
                set("");
                setApplyStatus("");
              }}
            >
              Event updates
            </button>
            <button
              type="button"
              aria-pressed={perform}
              onClick={() => {
                setMode("perform");
                set("");
                setApplyStatus("");
              }}
            >
              Artist or DJ
            </button>
          </div>
        )}
        {perform ? (
          applyStatus === "done" ? (
            <p role="status">
              Your artist or DJ attendance signup is saved. A confirmation email
              is sent to the address you entered.
            </p>
          ) : (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                setApplyStatus("saving");
                try {
                  const r = await fetch("/api/applications", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      stageName: f.get("stageName"),
                      email: f.get("email"),
                      role: f.get("role"),
                      city: f.get("city"),
                      instagram: f.get("instagram"),
                      epkUrl: f.get("epkUrl"),
                      consent: f.has("consent"),
                    }),
                  });
                  if (!r.ok || !(await r.json()).ok) throw Error();
                  setApplyStatus("done");
                } catch {
                  setApplyStatus("error");
                }
              }}
            >
              <p>
                Sign up as an artist or DJ to attend the summit. We store your
                stage name, email, city, Instagram, optional EPK link, and
                consent. The signup list is not published. A confirmation email
                is sent after the signup is saved.
              </p>
              <label>
                Stage name
                <input required name="stageName" maxLength={90} />
              </label>
              <label>
                Email address
                <input
                  required
                  type="email"
                  name="email"
                  autoComplete="email"
                  maxLength={254}
                />
              </label>
              <fieldset className="role-choice">
                <legend>I am signing up as</legend>
                <label>
                  <input type="radio" name="role" value="artist" defaultChecked required /> Artist
                </label>
                <label>
                  <input type="radio" name="role" value="dj" required /> DJ
                </label>
              </fieldset>
              <label>
                City
                <input required name="city" maxLength={80} />
              </label>
              <label>
                Instagram, optional
                <input
                  name="instagram"
                  placeholder="@name or https://instagram.com/name"
                  maxLength={200}
                  autoComplete="off"
                />
              </label>
              <label>
                EPK link, optional
                <input type="url" name="epkUrl" placeholder="https://" maxLength={500} />
              </label>
              <label>
                <input type="checkbox" name="consent" required /> I agree to be
                contacted about this signup
              </label>
              {applyStatus === "error" && (
                <p id="apply-error" ref={applyAlertRef} tabIndex={-1} role="alert">
                  Couldn’t save your signup. Please try again.
                </p>
              )}
              <button
                disabled={applyStatus === "saving"}
                aria-describedby={applyStatus === "error" ? "apply-error" : undefined}
              >
                {applyStatus === "saving" ? "Saving…" : "Submit artist / DJ signup"} ↗
              </button>
            </form>
          )
        ) : status === "done" ? (
          <p role="status">
            {ticket
              ? "Your ticket alert signup is saved. No ticket has been reserved."
              : "Your signup for Artist Summit news is saved."}
          </p>
        ) : (
          <form
            key={mode}
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              set("saving");
              try {
                const r = await fetch("/api/signup", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    email: f.get("email"),
                    name: f.get("name"),
                    tickets: ticket,
                    updates: !ticket || f.has("news"),
                  }),
                });
                if (!r.ok || !(await r.json()).ok) throw Error();
                set("done");
              } catch {
                set("error");
              }
            }}
          >
            <p>
              {ticket
                ? "Get an email when tickets go on sale. This does not reserve a ticket."
                : "Sign up for emails about the schedule, speakers and showcase."}
            </p>
            <p>
              We store your name, email, and the messages you request. The signup
              list is not published. Each email includes an unsubscribe link for
              that type of message.
            </p>
            <label>
              Name
              <input
                required
                name="name"
                autoComplete="name"
                pattern=".*\S.*"
                maxLength={90}
              />
            </label>
            <label>
              Email address
              <input
                required
                type="email"
                name="email"
                pattern=".+@.+\..+"
                autoComplete="email"
                maxLength={254}
              />
            </label>
            {ticket && (
              <label>
                <input type="checkbox" name="news" /> Also send me event news
              </label>
            )}
            {status === "error" && (
              <p id="signup-error" ref={alertRef} tabIndex={-1} role="alert">
                Couldn’t save your signup. Please try again.
              </p>
            )}
            <button
              disabled={status === "saving"}
              aria-describedby={status === "error" ? "signup-error" : undefined}
            >
              {status === "saving"
                ? "Saving…"
                : ticket
                  ? "Join waitlist"
                  : "Sign up"}{" "}
              ↗
            </button>
          </form>
        )}
      </dialog>
    </>
  );
}
