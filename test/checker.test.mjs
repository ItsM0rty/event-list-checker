import assert from "node:assert/strict";
import { test } from "node:test";
import { compareRow, parseSheetStart, readLumaPage, serialToIsoDate } from "../scripts/lib/checker.mjs";

const row = (overrides = {}) => ({
  row: 10,
  hidden: false,
  cells: {
    name: { type: "string", value: "Founder Breakfast" },
    date: { type: "number", value: 46094 }, // 2026-03-13
    time: { type: "string", value: "9:00 AM - 11:00 AM" },
    ...overrides,
  },
  link: "https://luma.com/example",
});

const page = (event, extra = {}) => ({
  url: "https://luma.com/example",
  status: 200,
  fetchedAt: "2026-12-20T12:00:00.000Z",
  nextData: { props: { pageProps: { initialData: { kind: "event", data: { event } } } } },
  ...extra,
});

const event = (start_at, end_at, timezone = "America/Chicago", name = "Founder Breakfast") => ({
  name,
  start_at,
  end_at,
  timezone,
});

test("reads sheet dates stored as serial numbers", () => {
  assert.equal(serialToIsoDate(46093), "2026-03-12");
  assert.equal(serialToIsoDate(46094), "2026-03-13");
  assert.equal(serialToIsoDate("46093"), null);
});

test("reads the start of the sheet's time text", () => {
  assert.equal(parseSheetStart({ type: "string", value: "10:00 AM - 1:00 PM " }).minutes, 600);
  assert.equal(parseSheetStart({ type: "string", value: "12:00 PM - 11:00 PM" }).minutes, 720);
  assert.equal(parseSheetStart({ type: "string", value: "12:30 AM" }).minutes, 30);
  assert.equal(parseSheetStart({ type: "string", value: "9 PM – Late" }).minutes, 1260);
  assert.equal(parseSheetStart({ type: "string", value: "7:00\u202fPM - 10:00 PM" }).minutes, 1140);
});

test("borrows AM/PM from the end time when the start leaves it out", () => {
  const r = parseSheetStart({ type: "string", value: "6:00–9:00 PM" });
  assert.equal(r.minutes, 1080);
  assert.match(r.note, /end time's PM/);
});

test("reads a time stored as a fraction of a day", () => {
  const r = parseSheetStart({ type: "number", value: 0.875 });
  assert.equal(r.minutes, 1260);
  assert.match(r.note, /9:00 PM/);
});

test("returns no start for missing or unreadable times", () => {
  assert.equal(parseSheetStart(null).minutes, null);
  assert.equal(parseSheetStart({ type: "string", value: "" }).minutes, null);
  assert.equal(parseSheetStart({ type: "string", value: "Sign up for more info" }).minutes, null);
  assert.equal(parseSheetStart({ type: "string", value: "13:00 PM" }).minutes, null);
  assert.equal(parseSheetStart({ type: "number", value: 46094.5 }).minutes, null);
});

test("tells a missing page apart from a refused request", () => {
  assert.equal(readLumaPage({ status: 404 }).state, "not_found");
  assert.equal(readLumaPage({ status: 410 }).state, "not_found");
  assert.equal(readLumaPage({ status: 403 }).state, "unavailable");
  assert.equal(readLumaPage({ status: 429 }).state, "unavailable");
  assert.equal(readLumaPage({ status: 503 }).state, "unavailable");
  assert.equal(readLumaPage({ error: "ENOTFOUND" }).state, "fetch_failed");
  assert.equal(readLumaPage({ status: 200, nextData: null }).state, "no_event_data");
});

test("matches when date and start time agree", () => {
  const r = compareRow(row(), page(event("2026-03-13T14:00:00.000Z", "2026-03-13T16:00:00.000Z")));
  assert.equal(r.result, "match");
  assert.equal(r.page.start, "9:00 AM");
  assert.equal(r.page.zoneAbbr, "CDT");
});

test("flags a different start time for review, not as an error", () => {
  const r = compareRow(row(), page(event("2026-03-13T15:30:00.000Z", "2026-03-13T17:00:00.000Z")));
  assert.equal(r.result, "review");
  assert.match(r.summary, /1 hr 30 min later/);
});

test("compares in Austin time when the page uses another timezone", () => {
  // 7:00 AM in Los Angeles is 9:00 AM in Austin.
  const r = compareRow(row(), page(event("2026-03-13T14:00:00.000Z", "2026-03-13T16:00:00.000Z", "America/Los_Angeles")));
  assert.equal(r.result, "match");
  assert.match(r.notes.join(" "), /America\/Los_Angeles, where it starts at 7:00 AM PDT/);
});

test("points out an exact one-hour gap", () => {
  // 9:00 AM Eastern is 8:00 AM in Austin, an hour before the sheet.
  const r = compareRow(row(), page(event("2026-03-13T13:00:00.000Z", "2026-03-13T15:00:00.000Z", "America/New_York")));
  assert.equal(r.result, "review");
  assert.match(r.notes.join(" "), /Exactly an hour apart/);
});

test("uses daylight time after the March switch", () => {
  // US clocks moved forward on 2026-03-08, so 15:00 UTC is 10:00 AM CDT, not 9:00 AM CST.
  const r = compareRow(row({ time: { type: "string", value: "10:00 AM" } }), page(event("2026-03-13T15:00:00.000Z", null)));
  assert.equal(r.result, "match");
});

test("can't check a later day of a multi-day event", () => {
  const r = compareRow(
    row({ date: { type: "number", value: 46095 } }),
    page(event("2026-03-13T14:00:00.000Z", "2026-03-16T02:00:00.000Z")),
  );
  assert.equal(r.result, "unchecked");
  assert.match(r.summary, /doesn't say when Sat, Mar 14 starts/);
});

test("doesn't treat an event that ends after midnight as multi-day", () => {
  const r = compareRow(
    row({ date: { type: "number", value: 46095 }, time: { type: "string", value: "7:30 PM - 1:00 AM" } }),
    page(event("2026-03-15T00:30:00.000Z", "2026-03-15T06:00:00.000Z")),
  );
  assert.equal(r.result, "match");
});

test("flags a different date", () => {
  const r = compareRow(row(), page(event("2026-03-14T14:00:00.000Z", "2026-03-14T16:00:00.000Z")));
  assert.equal(r.result, "review");
  assert.match(r.summary, /Fri, Mar 13; the page says Sat, Mar 14/);
});

test("can't check when the sheet has no readable start time", () => {
  const r = compareRow(
    row({ time: { type: "string", value: "Sign up for more info" } }),
    page(event("2026-03-13T14:00:00.000Z", "2026-03-13T16:00:00.000Z")),
  );
  assert.equal(r.result, "unchecked");
  assert.match(r.summary, /^The date matches\./);
});

test("can't check a calendar link or a missing page, and says why", () => {
  const cal = compareRow(row(), {
    url: "https://luma.com/club",
    status: 200,
    nextData: { props: { pageProps: { initialData: { kind: "calendar", data: { calendar: { name: "Club" } } } } } },
  });
  assert.equal(cal.result, "unchecked");
  assert.match(cal.summary, /Luma calendar \("Club"\)/);

  const gone = compareRow(row(), { url: "https://luma.com/x", status: 404, nextData: null });
  assert.equal(gone.result, "unchecked");
  assert.match(gone.summary, /404/);

  const refused = compareRow(row(), { url: "https://luma.com/x", status: 403, nextData: null });
  assert.equal(refused.result, "unchecked");
  assert.doesNotMatch(refused.summary, /not found|gone|deleted/i);
});

test("notes a different event name", () => {
  const r = compareRow(row(), page(event("2026-03-13T14:00:00.000Z", null, "America/Chicago", "Investor Breakfast")));
  assert.match(r.notes.join(" "), /different name: "Investor Breakfast"/);
  const same = compareRow(row(), page(event("2026-03-13T14:00:00.000Z", null, "America/Chicago", "founder  breakfast!")));
  assert.equal(same.notes.length, 0);
});
