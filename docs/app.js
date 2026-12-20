// Renders data/snapshot.json. Everything from the sheet or Luma goes in as text, never HTML.

const LABELS = { review: "Worth a look", unchecked: "Couldn't check", match: "Matches" };

// Rows someone would act on come first.
const ORDER = { review: 0, unchecked: 1, match: 2 };

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

const formatDay = (iso, withYear = false) => {
  if (!iso) return null;
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(withYear ? { year: "numeric" } : {}),
  });
};

const formatInstant = (iso) =>
  `${new Date(iso).toLocaleString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })} UTC`;

// Windows has no flag emoji and prints the letters instead ("US America House"), so flags are
// left out of the display name. The evidence panel still shows the sheet's text as is.
const displayName = (name) => String(name ?? "").replace(/[\u{1F1E6}-\u{1F1FF}]{2}\s*/gu, "").trim();

const toMinutes = (clock) => {
  const m = /^(\d{1,2}):(\d{2}) (AM|PM)$/.exec(clock ?? "");
  if (!m) return null;
  return ((Number(m[1]) % 12) + (m[3] === "PM" ? 12 : 0)) * 60 + Number(m[2]);
};

function shiftText(sheetClock, pageClock) {
  const a = toMinutes(sheetClock);
  const b = toMinutes(pageClock);
  if (a === null || b === null) return null;
  const diff = b - a;
  const abs = Math.abs(diff);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  const amount = [h ? `${h} hr` : "", m ? `${m} min` : ""].filter(Boolean).join(" ");
  return `Luma starts ${amount} ${diff > 0 ? "later" : "earlier"} than the sheet.`;
}

function externalLink(href, text) {
  return el(
    "a",
    { href, rel: "noopener noreferrer", target: "_blank" },
    text,
    el("span", { "aria-hidden": "true" }, " ↗"),
    el("span", { class: "visually-hidden", text: " (opens in a new tab)" }),
  );
}

function timeCell(label, value, { sub, differs, missing, dim } = {}) {
  const cls = ["time-value", differs && "differs", missing && "missing", dim && "dim"].filter(Boolean).join(" ");
  return el(
    "div",
    { class: "time" },
    el("span", { class: "time-label" }, label, el("span", { class: "visually-hidden", text: ": " })),
    el("span", { class: cls }, missing ? el("span", { "aria-hidden": "true", text: "—" }) : value, missing ? el("span", { class: "visually-hidden", text: "no time" }) : null),
    differs ? el("span", { class: "visually-hidden", text: " (differs)" }) : null,
    sub ? el("span", { class: "time-sub", text: sub }) : null,
  );
}

function times(r) {
  const page = r.page ?? {};
  const hasPage = page.state === "event";
  const sheetCell = timeCell("Sheet", r.sheet.start, { missing: !r.sheet.start });
  if (!hasPage) {
    return [sheetCell, timeCell("Luma", null, { missing: true, sub: page.status === 404 ? "Page not found" : "No single event" })];
  }
  const sameDay = page.date === r.sheet.date;
  const startDiffers = r.result === "review" && sameDay && page.start !== r.sheet.start;
  const dateDiffers = r.result === "review" && !sameDay;
  let sub;
  if (r.result === "unchecked" && page.endDate && page.endDate !== page.date) {
    sub = `First day only (${formatDay(page.date)})`;
  } else if (dateDiffers) {
    sub = formatDay(page.date);
  } else if (page.pageTimezone && page.pageTimezone !== "America/Chicago") {
    sub = `Page set to ${cityOf(page.pageTimezone)} time`;
  }
  return [
    sheetCell,
    timeCell("Luma", page.start, { differs: startDiffers || dateDiffers, dim: r.result === "unchecked", sub }),
  ];
}

const sameName = (a, b) => {
  const norm = (x) => String(x ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim();
  return norm(a) === norm(b);
};

const cityOf = (zone) => zone.split("/").pop().replace(/_/g, " ");

// Short notes built from the snapshot's fields. The checker's longer wording stays in snapshot.json.
function notes(r) {
  const page = r.page ?? {};
  const lines = [];
  if (r.result === "review" && page.date === r.sheet.date) {
    lines.push(shiftText(r.sheet.start, page.start) ?? r.summary);
    if (Math.abs(toMinutes(page.start) - toMinutes(r.sheet.start)) === 60) {
      lines.push("An exact hour apart, which can come from a timezone setting on either side.");
    }
  } else if (r.result === "unchecked") {
    if (page.state === "calendar") lines.push("The link opens a Luma calendar, not a single event.");
    else if (page.state === "not_found") lines.push("Luma returned 404 Not Found when I checked.");
    else if (page.state === "event" && page.endDate && page.endDate !== page.date) {
      lines.push(`One listing runs ${formatDay(page.date)} to ${formatDay(page.endDate)}, so the page only gives the first day's start.`);
    } else lines.push(r.summary);
  } else if (r.result === "review") {
    lines.push(r.summary);
  }
  if (r.result === "match" && page.pageTimezone && page.pageTimezone !== "America/Chicago") {
    lines.push(`The page is set to ${cityOf(page.pageTimezone)} time. Converted to Austin time it's the same start.`);
  }
  if (page.state === "event" && page.name && !sameName(page.name, r.name)) {
    lines.push(`Luma calls it "${page.name}".`);
  }
  return lines.map((t) => el("p", { class: "note", text: t }));
}

function evidence(r) {
  const page = r.page ?? {};
  const list = (rows) => el("dl", {}, rows.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", {}, v)]));
  const sheetRows = [
    ["Row", `${r.row}${r.sheet.hidden ? " (hidden in the sheet)" : ""}`],
    ["Event name", r.name ?? "(empty)"],
    ["Date cell", el("span", {}, el("code", { text: String(r.sheet.rawDate) }), ` = ${formatDay(r.sheet.date, true)}`)],
    ["Time cell", el("code", { text: r.sheet.rawTime ?? "(empty)" })],
  ];
  const pageRows = [
    ["URL", el("code", { text: page.finalUrl ?? page.url })],
    ["HTTP status", String(page.status ?? "no response")],
    ["Checked", formatInstant(page.checkedAt)],
  ];
  if (page.evidence) {
    pageRows.push(
      ["Event name", page.name ?? "(none)"],
      ["start_at", el("code", { text: page.evidence.start_at })],
      ["end_at", el("code", { text: page.evidence.end_at ?? "(none)" })],
      ["timezone", el("code", { text: page.evidence.timezone ?? "(none)" })],
    );
  }
  return el(
    "details",
    { class: "evidence" },
    el("summary", { text: "Evidence" }),
    el("div", { class: "evidence-panel" }, el("div", {}, el("h4", { text: "From the sheet export" }), list(sheetRows)), el("div", {}, el("h4", { text: "From the Luma page" }), list(pageRows))),
  );
}

function row(r) {
  const name = displayName(r.name) || `Row ${r.row}`;
  const when = `${formatDay(r.sheet.date)}, sheet row ${r.row}`;
  return el(
    "li",
    { class: "row", id: `row-${r.row}`, "data-result": r.result },
    el(
      "div",
      { class: "row-main" },
      el("div", { class: "event" }, el("h3", { class: "event-name", text: name }), el("p", { class: "when", text: when })),
      times(r),
      el("p", { class: "status", "data-result": r.result, text: LABELS[r.result] }),
    ),
    notes(r),
    el(
      "div",
      { class: "row-links" },
      r.sheetRowUrl ? externalLink(r.sheetRowUrl, `Sheet row ${r.row}`) : null,
      r.page?.url ? externalLink(r.page.url, "Luma page") : null,
      r.page ? evidence(r) : null,
    ),
  );
}

function renderFacts(snap) {
  const pageTimes = snap.results.map((r) => r.page?.checkedAt).filter(Boolean).sort();
  const facts = [
    ["Sheet", externalLink(snap.sheet.url, snap.sheet.title)],
    ["Sheet read", formatInstant(snap.sheet.fetchedAt)],
    ["Luma pages checked", pageTimes.length ? formatInstant(pageTimes[0]) : "Not recorded"],
    ["Times compared in", `Austin time (${snap.compareTimezone})`],
    ["Rows checked", `${snap.results.length} of the sheet's 2026 rows`],
  ];
  document.getElementById("facts").replaceChildren(...facts.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", {}, v)]));
}

function setupFilters(snap) {
  const buttons = [...document.querySelectorAll(".filter")];
  const status = document.getElementById("filter-status");
  const counts = { all: snap.results.length, ...snap.counts };
  for (const [key, value] of Object.entries(counts)) {
    const target = document.querySelector(`[data-count="${key}"]`);
    if (target) target.textContent = String(value);
  }
  const apply = (filter) => {
    let shown = 0;
    for (const li of document.querySelectorAll(".row")) {
      const visible = filter === "all" || li.dataset.result === filter;
      li.hidden = !visible;
      if (visible) shown += 1;
    }
    for (const b of buttons) b.setAttribute("aria-pressed", String(b.dataset.filter === filter));
    status.textContent = `Showing ${shown} of ${snap.results.length} rows.`;
  };
  for (const b of buttons) b.addEventListener("click", () => apply(b.dataset.filter));
  return apply;
}

// Rows are drawn after the snapshot loads, so the browser can't jump to #row-175 by itself.
function followHash(applyFilter) {
  for (const li of document.querySelectorAll(".row.is-target")) li.classList.remove("is-target");
  let id;
  try {
    id = decodeURIComponent(location.hash.slice(1));
  } catch {
    return;
  }
  if (id === "method") {
    document.getElementById("method").open = true;
    return;
  }
  const target = id.startsWith("row-") ? document.getElementById(id) : null;
  if (!target) return;
  if (target.hidden) applyFilter("all");
  target.classList.add("is-target");
  target.scrollIntoView({ block: "start" });
}

async function main() {
  const list = document.getElementById("rows");
  try {
    const res = await fetch("data/snapshot.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const snap = await res.json();
    const sorted = [...snap.results].sort((a, b) => ORDER[a.result] - ORDER[b.result] || a.row - b.row);
    list.replaceChildren(...sorted.map(row));
    renderFacts(snap);
    const applyFilter = setupFilters(snap);
    followHash(applyFilter);
    window.addEventListener("hashchange", () => followHash(applyFilter));
  } catch (err) {
    list.replaceChildren(el("li", { class: "empty", text: `The saved snapshot didn't load (${err.message}). The raw file is data/snapshot.json.` }));
  }
}

// The snapshot link opens "How I checked this" before the jump, so it lands on the open section.
document.getElementById("method-link").addEventListener("click", () => {
  document.getElementById("method").open = true;
});

main();
