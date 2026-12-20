// Renders data/snapshot.json. Everything from the sheet or Luma goes in as text, never HTML.

const LABELS = {
  match: "Matches",
  review: "Review difference",
  unchecked: "Couldn't check",
};

const ICONS = {
  match: '<path d="M4 10.5l4 4 8-9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  review: '<path d="M10 3.5l7.5 13h-15z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M10 8.5v3.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="10" cy="14.4" r="1.1" fill="currentColor"/>',
  unchecked: '<circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M6.5 10h7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
};

// Shown first because they're the rows someone would act on.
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

function icon(result) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.innerHTML = ICONS[result];
  return svg;
}

const formatDay = (iso) => {
  if (!iso) return null;
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
};

const formatInstant = (iso) =>
  `${new Date(iso).toLocaleString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })} UTC`;

function externalLink(href, text) {
  return el(
    "a",
    { href, rel: "noopener noreferrer", target: "_blank" },
    text,
    el("span", { "aria-hidden": "true" }, " ↗"),
    el("span", { class: "visually-hidden", text: " (opens in a new tab)" }),
  );
}

function compareTable(r) {
  const page = r.page ?? {};
  const hasPage = page.state === "event";
  const dateDiffers = hasPage && r.sheet.date && page.date !== r.sheet.date && r.result === "review";
  const startDiffers = hasPage && r.sheet.start && page.start !== r.sheet.start && page.date === r.sheet.date;

  const sheetCell = (value, differs, label) =>
    el("td", { "data-label": label, class: differs ? "differs" : null }, value ?? el("span", { class: "sub", text: "Not readable" }));

  const pageCell = (value, sub, differs, label) => {
    if (!hasPage) return el("td", { "data-label": label }, el("span", { class: "sub", text: "Not available" }));
    return el(
      "td",
      { "data-label": label, class: differs ? "differs" : null },
      value,
      differs ? el("span", { class: "differs-tag", text: " differs" }) : null,
      sub ? el("span", { class: "sub", text: sub }) : null,
    );
  };

  const multiDay = hasPage && page.endDate && page.endDate !== page.date && r.result === "unchecked";
  const dateSub = multiDay ? `Runs until ${formatDay(page.endDate)}` : null;
  let zoneSub = null;
  if (hasPage) {
    zoneSub =
      page.pageTimezone && page.pageTimezone !== "America/Chicago"
        ? `${page.zoneAbbr}, converted from the page's ${page.pageTimezone}`
        : `${page.zoneAbbr}, Austin time`;
    if (multiDay) zoneSub = `First day only (${formatDay(page.date)}), ${zoneSub}`;
  }

  return el(
    "table",
    { class: "compare" },
    el("caption", { class: "visually-hidden", text: `Sheet and Luma page values for row ${r.row}` }),
    el("thead", {}, el("tr", {}, el("th", { scope: "col" }, el("span", { class: "visually-hidden", text: "Field" })), el("th", { scope: "col", text: "In the sheet" }), el("th", { scope: "col", text: "On the Luma page" }))),
    el(
      "tbody",
      {},
      el("tr", {}, el("th", { scope: "row", text: "Date" }), sheetCell(formatDay(r.sheet.date), dateDiffers, "In the sheet"), pageCell(formatDay(page.date), dateSub, dateDiffers, "On the Luma page")),
      el("tr", {}, el("th", { scope: "row", text: "Start time" }), sheetCell(r.sheet.start, startDiffers, "In the sheet"), pageCell(page.start, zoneSub, startDiffers, "On the Luma page")),
    ),
  );
}

function evidence(r) {
  const page = r.page ?? {};
  const sheetRows = [
    ["Row", `${r.row}${r.sheet.hidden ? " (hidden in the sheet)" : ""}`],
    ["Date cell", el("span", {}, el("code", { text: String(r.sheet.rawDate) }), ` is a day count; that's ${formatDay(r.sheet.date)}`)],
    ["Time cell", el("code", { text: r.sheet.rawTime ?? "(empty)" })],
  ];
  const pageRows = [
    ["URL", el("code", { text: page.finalUrl ?? page.url })],
    ["HTTP status", String(page.status ?? "no response")],
    ["Checked", formatInstant(page.checkedAt)],
  ];
  if (page.evidence) {
    pageRows.push(
      ["start_at", el("code", { text: page.evidence.start_at })],
      ["end_at", el("code", { text: page.evidence.end_at ?? "(none)" })],
      ["timezone", el("code", { text: page.evidence.timezone ?? "(none)" })],
      ["Read from", el("code", { text: page.evidence.path })],
    );
  }
  const list = (rows) => el("dl", {}, rows.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", {}, v)]));
  return el(
    "details",
    { class: "evidence" },
    el("summary", { text: "Source evidence" }),
    el(
      "div",
      { class: "evidence-grid" },
      el("div", {}, el("h4", { text: "Sheet export" }), list(sheetRows)),
      el("div", {}, el("h4", { text: "Luma page" }), list(pageRows)),
    ),
  );
}

function card(r) {
  const label = LABELS[r.result];
  const name = r.name ?? `Row ${r.row}`;
  const meta = [`Sheet row ${r.row}`, r.sheet?.hidden ? "hidden in the sheet" : null, r.page?.checkedAt ? `page checked ${formatInstant(r.page.checkedAt)}` : null]
    .filter(Boolean)
    .join(" · ");
  return el(
    "li",
    { class: "card", "data-result": r.result },
    el(
      "div",
      { class: "card-head" },
      el("div", {}, el("h3", { text: name }), el("p", { class: "meta", text: meta })),
      el("span", { class: "badge", "data-result": r.result }, icon(r.result), label),
    ),
    el("p", { class: "verdict", text: r.summary }),
    r.sheet ? compareTable(r) : null,
    r.notes?.length ? el("ul", { class: "notes" }, r.notes.map((n) => el("li", { text: n }))) : null,
    el(
      "ul",
      { class: "links" },
      r.sheetRowUrl
        ? el("li", {}, externalLink(r.sheetRowUrl, `Open sheet row ${r.row}`))
        : null,
      r.page?.url ? el("li", {}, externalLink(r.page.url, "Open the Luma page")) : null,
    ),
    r.sheet && r.page ? evidence(r) : null,
  );
}

function renderInfo(snap) {
  const box = document.getElementById("snapshot-info");
  const pageTimes = snap.results.map((r) => r.page?.checkedAt).filter(Boolean).sort();
  const checked =
    pageTimes.length > 0
      ? `${formatInstant(pageTimes[0])}${pageTimes.length > 1 && pageTimes.at(-1).slice(0, 16) !== pageTimes[0].slice(0, 16) ? ` to ${new Date(pageTimes.at(-1)).toLocaleTimeString("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit" })} UTC` : ""}`
      : "Not recorded";
  box.replaceChildren(
    el(
      "dl",
      {},
      el("div", {}, el("dt", { text: "Source sheet" }), el("dd", {}, externalLink(snap.sheet.url, snap.sheet.title))),
      el("div", {}, el("dt", { text: "Sheet read" }), el("dd", { text: formatInstant(snap.sheet.fetchedAt) })),
      el("div", {}, el("dt", { text: "Luma pages checked" }), el("dd", { text: checked })),
      el("div", {}, el("dt", { text: "Times compared in" }), el("dd", { text: `Austin time (${snap.compareTimezone})` })),
    ),
    el(
      "p",
      { class: "static-note" },
      `This is a saved snapshot, not a live check. The page doesn't fetch anything and won't update on its own. The script that made it is in the repo; re-running it builds a new snapshot.`,
    ),
  );
}

function setupFilters(snap) {
  const buttons = [...document.querySelectorAll(".filter")];
  const status = el("p", { class: "visually-hidden", role: "status", "aria-live": "polite" });
  document.querySelector(".summary").append(status);
  const counts = { all: snap.results.length, ...snap.counts };
  for (const [key, value] of Object.entries(counts)) {
    const target = document.querySelector(`[data-count="${key}"]`);
    if (target) target.textContent = String(value);
  }
  const apply = (filter) => {
    let shown = 0;
    for (const li of document.querySelectorAll(".card")) {
      const visible = filter === "all" || li.dataset.result === filter;
      li.hidden = !visible;
      if (visible) shown += 1;
    }
    for (const b of buttons) b.setAttribute("aria-pressed", String(b.dataset.filter === filter));
    status.textContent = `Showing ${shown} of ${snap.results.length} rows.`;
  };
  for (const b of buttons) b.addEventListener("click", () => apply(b.dataset.filter));
}

async function main() {
  const list = document.getElementById("cards");
  try {
    const res = await fetch("data/snapshot.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const snap = await res.json();
    renderInfo(snap);
    const sorted = [...snap.results].sort((a, b) => ORDER[a.result] - ORDER[b.result] || a.row - b.row);
    list.replaceChildren(...sorted.map(card));
    setupFilters(snap);
  } catch (err) {
    document.getElementById("snapshot-info").replaceChildren(el("p", { text: "The snapshot file didn't load." }));
    list.replaceChildren(el("li", { class: "empty", text: `Couldn't load data/snapshot.json (${err.message}).` }));
  }
}

main();
