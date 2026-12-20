// Comparison logic shared by the snapshot script and the tests.
// Everything here is pure: no network and no file access.

export const COMPARE_TIMEZONE = "America/Chicago";

// Google Sheets stores dates as days since 1899-12-30, like Excel.
export function serialToIsoDate(serial) {
  if (typeof serial !== "number" || !Number.isFinite(serial)) return null;
  const ms = Date.UTC(1899, 11, 30) + Math.round(serial) * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

export function formatClock(minutes) {
  const h24 = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  const suffix = h24 < 12 ? "AM" : "PM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

const TIME_RE = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i;

function toMinutes(hour, minute, meridiem) {
  if (hour < 1 || hour > 12 || minute > 59) return null;
  const isPm = meridiem.toLowerCase() === "pm";
  return ((hour % 12) + (isPm ? 12 : 0)) * 60 + minute;
}

// Reads the start of the sheet's Time cell. Returns minutes after midnight or null.
export function parseSheetStart(cell) {
  if (!cell || cell.value === null || cell.value === undefined || cell.value === "") {
    return { minutes: null, reason: "The Time cell is empty." };
  }
  if (cell.type === "number") {
    // A time typed without text formatting is stored as a fraction of a day.
    const minutes = Math.round(cell.value * 1440);
    if (cell.value < 0 || cell.value >= 1) {
      return { minutes: null, reason: `The Time cell holds the number ${cell.value}, which isn't a time of day.` };
    }
    return { minutes, note: `The sheet stores this time as the number ${cell.value}; that's ${formatClock(minutes)}.` };
  }
  const text = String(cell.value).replace(/[\u00a0\u202f]/g, " ").trim();
  const parts = text.split(/\s*(?:-|–|—|\bto\b)\s*/i).filter(Boolean);
  const first = parts[0]?.match(TIME_RE);
  if (!first) return { minutes: null, reason: `Couldn't read a start time from "${text}".` };
  let meridiem = first[3];
  let note;
  if (!meridiem) {
    // "6:00–9:00 PM" writes AM/PM once, after the end time.
    const end = parts[1]?.match(TIME_RE);
    if (!end?.[3]) return { minutes: null, reason: `"${text}" has no AM or PM for the start time.` };
    meridiem = end[3];
    note = `The start time has no AM/PM, so I used the end time's ${meridiem.toUpperCase()}.`;
  }
  const minutes = toMinutes(Number(first[1]), Number(first[2] ?? 0), meridiem);
  if (minutes === null) return { minutes: null, reason: `"${text}" isn't a valid time.` };
  return note ? { minutes, note } : { minutes };
}

// Pulls what we need out of a Luma page's embedded Next.js data.
export function readLumaPage(page) {
  if (page.error) {
    return { state: "fetch_failed", detail: `The request failed: ${page.error}` };
  }
  const status = page.status;
  if (status === 404 || status === 410) {
    return { state: "not_found", detail: `Luma answered ${status} Not Found when I checked.` };
  }
  if (status !== 200) {
    // 403 or 429 usually means the request was refused, not that the event is gone.
    return { state: "unavailable", detail: `Luma answered HTTP ${status}, so I couldn't read the page.` };
  }
  const initial = page.nextData?.props?.pageProps?.initialData;
  if (!initial) {
    return { state: "no_event_data", detail: "The page loaded but had no event data I could read." };
  }
  const event = initial.data?.event;
  if (initial.kind === "event" && event?.start_at) {
    return {
      state: "event",
      event: {
        name: event.name ?? null,
        startAt: event.start_at,
        endAt: event.end_at ?? null,
        timezone: event.timezone ?? null,
      },
      evidencePath: "__NEXT_DATA__ › props.pageProps.initialData.data.event",
    };
  }
  if (initial.kind === "calendar") {
    const name = initial.data?.calendar?.name;
    return {
      state: "calendar",
      detail: `This link opens a Luma calendar${name ? ` ("${name}")` : ""}, not a single event, so there's no one start time to compare.`,
    };
  }
  return { state: "no_event_data", detail: "The page loaded but didn't include a start time." };
}

export function zonedParts(iso, timeZone) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
  });
  const parts = Object.fromEntries(fmt.formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
    zoneAbbr: parts.timeZoneName,
  };
}

export function formatDate(isoDate) {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

// Light normalization so "Founders & Funders" and "founders + funders" count as the same name.
const normalizeName = (name) =>
  String(name ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export function namesDiffer(a, b) {
  if (!a || !b) return false;
  return normalizeName(a) !== normalizeName(b);
}

function describeShift(diff) {
  const abs = Math.abs(diff);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  const amount = [h ? `${h} hr` : "", m ? `${m} min` : ""].filter(Boolean).join(" ");
  return `${amount} ${diff > 0 ? "later" : "earlier"}`;
}

export function compareRow(row, page, timeZone = COMPARE_TIMEZONE) {
  const sheetDate = row.cells.date?.type === "number" ? serialToIsoDate(row.cells.date.value) : null;
  const start = parseSheetStart(row.cells.time);
  const source = readLumaPage(page);
  const notes = [];
  if (start.note) notes.push(start.note);

  const base = {
    row: row.row,
    name: row.cells.name?.value ?? null,
    link: row.link,
    sheet: {
      date: sheetDate,
      start: start.minutes === null ? null : formatClock(start.minutes),
      rawTime: row.cells.time ? String(row.cells.time.value) : null,
      rawDate: row.cells.date ? row.cells.date.value : null,
      hidden: Boolean(row.hidden),
    },
    page: {
      url: page.url,
      finalUrl: page.finalUrl ?? page.url,
      status: page.status ?? null,
      checkedAt: page.fetchedAt,
      state: source.state,
    },
    notes,
  };

  if (source.state !== "event") {
    return { ...base, result: "unchecked", summary: source.detail };
  }

  const ev = source.event;
  const local = zonedParts(ev.startAt, timeZone);
  const end = ev.endAt ? zonedParts(ev.endAt, timeZone) : null;
  const ownZone = ev.timezone && ev.timezone !== timeZone ? zonedParts(ev.startAt, ev.timezone) : null;
  base.page = {
    ...base.page,
    name: ev.name,
    date: local.date,
    start: formatClock(local.minutes),
    zoneAbbr: local.zoneAbbr,
    endDate: end?.date ?? null,
    end: end ? formatClock(end.minutes) : null,
    pageTimezone: ev.timezone,
    evidence: { path: source.evidencePath, start_at: ev.startAt, end_at: ev.endAt, timezone: ev.timezone },
  };

  if (ownZone) {
    notes.push(
      `The page is set to ${ev.timezone}, where it starts at ${formatClock(ownZone.minutes)} ${ownZone.zoneAbbr}. In Austin time that's ${formatClock(local.minutes)} ${local.zoneAbbr}.`,
    );
  }
  if (namesDiffer(base.name, ev.name)) {
    notes.push(`The page uses a different name: "${ev.name}". Worth a look to make sure the link points to the right event.`);
  }

  if (!sheetDate) {
    return { ...base, result: "unchecked", summary: "The sheet row has no readable date." };
  }

  const durationHours = ev.endAt ? (Date.parse(ev.endAt) - Date.parse(ev.startAt)) / 3600000 : 0;
  const isMultiDay = end && durationHours >= 24 && end.date !== local.date;

  if (sheetDate !== local.date) {
    if (isMultiDay && sheetDate > local.date && sheetDate <= end.date) {
      return {
        ...base,
        result: "unchecked",
        summary: `The page lists one start time for an event that runs ${formatDate(local.date)} to ${formatDate(end.date)}. The date fits, but the page doesn't say when ${formatDate(sheetDate)} starts.`,
      };
    }
    return {
      ...base,
      result: "review",
      summary: `The sheet says ${formatDate(sheetDate)}; the page says ${formatDate(local.date)}.`,
    };
  }

  if (start.minutes === null) {
    return { ...base, result: "unchecked", summary: `The date matches. ${start.reason}` };
  }

  const diff = local.minutes - start.minutes;
  if (diff === 0) {
    return { ...base, result: "match", summary: `Same date and start time (${formatClock(local.minutes)}).` };
  }
  if (Math.abs(diff) === 60) {
    notes.push("Exactly an hour apart. That can come from a timezone setting on either side.");
  }
  return {
    ...base,
    result: "review",
    summary: `Same date. The page starts ${describeShift(diff)} than the sheet (${formatClock(local.minutes)} vs ${formatClock(start.minutes)}).`,
  };
}
