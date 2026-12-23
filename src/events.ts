export const TIME_ZONE = "America/New_York";

export type Address = {
  line: string;
  city: string;
  region: string;
  postalCode: string;
};

export type ProgramEvent = {
  id: string;
  title: string;
  /** Calendar date in America/New_York. Null until the date is confirmed. */
  date: string | null;
  /** UTC start and end. Null until a time is confirmed. */
  startUtc: string | null;
  endUtc: string | null;
  venueName: string | null;
  address: Address | null;
  /** Featured events stay out of the day grid. */
  featured: boolean;
  partner?: string;
  contactName?: string;
  contactPhone?: string;
  performanceNote?: string;
};

export const events: ProgramEvent[] = [
  {
    id: "friday",
    title: "Welcome to Atlanta",
    date: "2027-01-15",
    startUtc: "2027-01-15T23:00:00Z",
    endUtc: "2027-01-16T07:00:00Z",
    venueName: "Josephine Lounge",
    address: {
      line: "3277 Buford Highway NE",
      city: "Brookhaven",
      region: "GA",
      postalCode: "30329",
    },
    featured: false,
    contactName: "DJ3",
    contactPhone: "316-214-2436",
    performanceNote: "Performance slots available for Welcome to Atlanta.",
  },
  {
    id: "saturday-panels",
    title: "Panels at Ours Studios",
    date: "2027-01-16",
    startUtc: "2027-01-16T18:00:00Z",
    endUtc: "2027-01-16T23:00:00Z",
    venueName: "Ours Studios",
    address: {
      line: "5311 Dividend Dr",
      city: "Decatur",
      region: "GA",
      postalCode: "30035",
    },
    featured: false,
  },
  {
    id: "sunday",
    title: "Special Event",
    date: "2027-01-17",
    startUtc: null,
    endUtc: null,
    venueName: null,
    address: null,
    featured: false,
  },
  {
    id: "showcase",
    title: "Artist Showcase",
    date: null,
    startUtc: null,
    endUtc: null,
    venueName: "Smith’s Olde Bar",
    address: {
      line: "1578 Piedmont Ave NE",
      city: "Atlanta",
      region: "GA",
      postalCode: "30324",
    },
    featured: true,
    partner: "Coalition DJs",
  },
];

export function fullAddress(address: Address) {
  return `${address.line}, ${address.city}, ${address.region} ${address.postalCode}`;
}

export function mapUrl(event: ProgramEvent) {
  if (!event.address) return null;
  return (
    "https://www.google.com/maps/dir/?api=1&destination=" +
    encodeURIComponent(fullAddress(event.address))
  );
}

export function dayCards(list = events) {
  return list.filter((event) => !event.featured);
}

export function featuredEvent(list = events) {
  return list.find((event) => event.featured) ?? null;
}

export function hasCalendar(event: ProgramEvent) {
  return Boolean(event.date && event.startUtc && event.endUtc);
}

function zonedDate(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day, 17, 0, 0));
}

export function dayHeading(date: string) {
  const formatted = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(zonedDate(date));
  return formatted.replace(", ", " · ");
}

function clock(iso: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h12",
  }).formatToParts(new Date(iso));
  const hour = parts.find((part) => part.type === "hour")?.value ?? "";
  const minute = parts.find((part) => part.type === "minute")?.value ?? "";
  const dayPeriod = (
    parts.find((part) => part.type === "dayPeriod")?.value ?? ""
  ).toUpperCase();
  return minute === "00" ? `${hour} ${dayPeriod}` : `${hour}:${minute} ${dayPeriod}`;
}

export function timeLabel(event: ProgramEvent) {
  if (event.startUtc && event.endUtc) {
    return `${clock(event.startUtc)} – ${clock(event.endUtc)} ET`;
  }
  if (!event.date) return "Date and time to be announced";
  if (!event.address) return "Time and venue to be announced";
  return "Time to be announced";
}

function icsEscape(value: string) {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll("\n", "\\n")
    .replaceAll(",", "\\,")
    .replaceAll(";", "\\;");
}

function icsStamp(iso: string) {
  return iso.replaceAll("-", "").replaceAll(":", "").replace(".000", "");
}

export function toIcs(event: ProgramEvent) {
  if (!event.startUtc || !event.endUtc || !event.date) return null;
  const location = event.address ? fullAddress(event.address) : "";
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Artist Summit//Schedule//EN",
    "BEGIN:VEVENT",
    `UID:${event.id}@artist-summit.local`,
    `DTSTAMP:${icsStamp(event.startUtc)}`,
    `DTSTART:${icsStamp(event.startUtc)}`,
    `DTEND:${icsStamp(event.endUtc)}`,
    `SUMMARY:${icsEscape(event.title)}`,
  ];
  if (location) lines.push(`LOCATION:${icsEscape(location)}`);
  lines.push("END:VEVENT", "END:VCALENDAR");
  return lines.join("\r\n");
}

export function calendarHref(event: ProgramEvent) {
  const ics = toIcs(event);
  if (!ics) return null;
  return "data:text/calendar;charset=utf-8," + encodeURIComponent(ics);
}

export function calendarFilename(event: ProgramEvent) {
  return `artist-summit-${event.id}.ics`;
}

function weekday(date: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    weekday: "long",
  }).format(zonedDate(date));
}

export function venueAnswers(list = events) {
  const days = dayCards(list).filter((event) => event.date);
  const first = days[0];
  const last = days[days.length - 1];
  const when = days
    .map((event) => {
      const day = weekday(event.date!);
      if (event.address && event.startUtc && event.endUtc) {
        if (event.id === "saturday-panels") {
          return `${day}’s panels run from ${clock(event.startUtc)} to ${clock(event.endUtc)} ET at ${event.venueName} in ${event.address.city}.`;
        }
        if (event.id === "friday") {
          return `${day}’s ${event.title} runs from ${clock(event.startUtc)} to ${clock(event.endUtc)} ET at ${event.venueName} in ${event.address.city}.`;
        }
        return `${day} runs from ${clock(event.startUtc)} to ${clock(event.endUtc)} ET at ${event.venueName} in ${event.address.city}.`;
      }
      if (event.address && event.venueName) {
        return `${day} is at ${event.venueName} in ${event.address.city}.`;
      }
      return `${day}’s ${event.title.toLowerCase()} location will be announced.`;
    })
    .join(" ");
  const showcase = featuredEvent(list);
  const answers = [
    {
      q: "When and where is it?",
      a: `${dayHeading(first.date!).replace(" · ", ", ")} through ${dayHeading(last.date!).replace(" · ", ", ")}, 2027 in metro Atlanta. ${when}`,
    },
  ];
  if (showcase?.venueName && showcase.address) {
    const withPartner = showcase.partner
      ? ` The showcase is held in conjunction with ${showcase.partner}.`
      : "";
    answers.push({
      q: "Where is the Artist Showcase?",
      a: `${showcase.venueName}, ${fullAddress(showcase.address)}.${withPartner} ${timeLabel(showcase)}.`,
    });
  }
  return answers;
}
