import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { crc32, deflateRawSync } from "node:zlib";
import { fetchLumaPage, readSheetRows } from "../scripts/lib/sources.mjs";

const run = promisify(execFile);

// Builds a small .xlsx with the same parts Google's export has: shared strings,
// a hidden row, a hyperlink in column A and a time stored as a number.
function makeXlsx(rows) {
  const strings = [];
  const s = (v) => {
    const i = strings.indexOf(v);
    if (i >= 0) return i;
    strings.push(v);
    return strings.length - 1;
  };
  const esc = (v) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  const cell = (ref, v) =>
    typeof v === "number" ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="s"><v>${s(v)}</v></c>`;
  const rowXml = [`<row r="1">${cell("A1", "Event Name")}${cell("B1", "Date")}${cell("C1", "Time")}</row>`];
  const links = [];
  const rels = [];
  rows.forEach((r, i) => {
    const n = i + 2;
    rowXml.push(`<row r="${n}"${r.hidden ? ' hidden="1"' : ""}>${cell(`A${n}`, r.name)}${cell(`B${n}`, r.date)}${cell(`C${n}`, r.time)}</row>`);
    if (r.link) {
      links.push(`<hyperlink r:id="rId${i + 1}" ref="A${n}"/>`);
      rels.push(`<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${esc(r.link)}" TargetMode="External"/>`);
    }
  });
  const files = {
    "xl/workbook.xml": `<workbook><sheets><sheet name="Events" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${rowXml.join("")}</sheetData><hyperlinks>${links.join("")}</hyperlinks></worksheet>`,
    "xl/worksheets/_rels/sheet1.xml.rels": `<Relationships>${rels.join("")}</Relationships>`,
    "xl/sharedStrings.xml": `<sst>${strings.map((v) => `<si><t>${esc(v)}</t></si>`).join("")}</sst>`,
  };
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text);
    const data = deflateRawSync(raw);
    const nameBuf = Buffer.from(name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(8, 8);
    head.writeUInt32LE(crc32(raw), 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt32LE(raw.length, 22);
    head.writeUInt16LE(nameBuf.length, 26);
    locals.push(head, nameBuf, data);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(8, 10);
    dir.writeUInt32LE(crc32(raw), 16);
    dir.writeUInt32LE(data.length, 20);
    dir.writeUInt32LE(raw.length, 24);
    dir.writeUInt16LE(nameBuf.length, 28);
    dir.writeUInt32LE(offset, 42);
    central.push(dir, nameBuf);
    offset += head.length + nameBuf.length + data.length;
  }
  const dirBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dirBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dirBuf, end]);
}

const lumaHtml = (initialData) =>
  `<html><head><title>x</title></head><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
    props: { pageProps: { initialData } },
  })}</script></body></html>`;

test("reads rows, hidden flags, numeric times and links from an .xlsx", () => {
  const xlsx = makeXlsx([
    { name: "A & B Mixer", date: 46093, time: "6:00 PM - 8:00 PM", link: "https://luma.com/a?x=1&y=2" },
    { name: "Late Party", date: 46094, time: 0.875, link: "https://luma.com/b", hidden: true },
  ]);
  const sheet = readSheetRows(xlsx, [2, 3]);
  assert.equal(sheet.firstSheetName, "Events");
  assert.deepEqual(sheet.header.columns.slice(0, 3), ["Event Name", "Date", "Time"]);
  assert.equal(sheet.rows[0].cells.name.value, "A & B Mixer");
  assert.equal(sheet.rows[0].link, "https://luma.com/a?x=1&y=2");
  assert.equal(sheet.rows[0].hidden, false);
  assert.deepEqual(sheet.rows[1].cells.time, { type: "number", value: 0.875 });
  assert.equal(sheet.rows[1].hidden, true);
});

test("keeps only event timing fields from a Luma page", async () => {
  const html = lumaHtml({
    kind: "event",
    data: {
      event: { api_id: "evt-1", name: "Mixer", start_at: "2026-03-13T23:00:00.000Z", end_at: null, timezone: "America/Chicago", url: "m", visibility: "public" },
      featured_guests: [{ name: "Someone" }],
      hosts: [{ email: "host@example.com" }],
    },
  });
  const fakeFetch = async () => new Response(html, { status: 200 });
  const page = await fetchLumaPage("https://luma.com/m", fakeFetch);
  assert.equal(page.status, 200);
  assert.equal(page.nextData.props.pageProps.initialData.data.event.start_at, "2026-03-13T23:00:00.000Z");
  assert.doesNotMatch(JSON.stringify(page), /Someone|host@example\.com/);
});

test("records a network failure instead of inventing a status", async () => {
  const fakeFetch = async () => {
    throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
  };
  const page = await fetchLumaPage("https://luma.com/m", fakeFetch);
  assert.equal(page.error, "ECONNRESET");
  assert.equal(page.status, undefined);
});

test("live mode works end to end against a local server", async () => {
  const pages = {
    "/match": lumaHtml({ kind: "event", data: { event: { name: "Breakfast", start_at: "2026-03-13T14:00:00.000Z", end_at: "2026-03-13T16:00:00.000Z", timezone: "America/Chicago" } } }),
    "/moved": lumaHtml({ kind: "event", data: { event: { name: "Lunch", start_at: "2026-03-13T18:00:00.000Z", end_at: null, timezone: "America/Chicago" } } }),
  };
  let xlsx;
  const server = createServer((req, res) => {
    if (req.url === "/sheet.xlsx") {
      res.writeHead(200, { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      res.end(xlsx);
    } else if (req.url === "/refused") {
      res.writeHead(403).end("<html>Access denied</html>");
    } else if (pages[req.url]) {
      res.writeHead(200, { "content-type": "text/html" }).end(pages[req.url]);
    } else {
      res.writeHead(404).end("<html>Not found</html>");
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  xlsx = makeXlsx([
    { name: "Breakfast", date: 46094, time: "9:00 AM - 11:00 AM", link: `${base}/match` },
    { name: "Lunch", date: 46094, time: "12:00 PM - 2:00 PM", link: `${base}/moved` },
    { name: "Gone", date: 46094, time: "5:00 PM", link: `${base}/missing` },
    { name: "Blocked", date: 46094, time: "6:00 PM", link: `${base}/refused` },
  ]);
  const dir = await mkdtemp(join(tmpdir(), "elc-"));
  const config = join(dir, "sample.json");
  await writeFile(
    config,
    JSON.stringify({ documentTitle: "Test", sheetUrl: `${base}/edit#gid=0`, exportUrl: `${base}/sheet.xlsx`, compareTimezone: "America/Chicago", rows: [2, 3, 4, 5] }),
  );
  try {
    const out = join(dir, "snapshot.json");
    await run(process.execPath, ["scripts/snapshot.mjs", "--config", config, "--out", out, "--raw", join(dir, "raw"), "--delay", "0"]);
    const snap = JSON.parse(await readFile(out, "utf8"));
    assert.equal(snap.mode, "fetched live");
    assert.deepEqual(
      snap.results.map((r) => [r.name, r.result, r.page.state]),
      [
        ["Breakfast", "match", "event"],
        ["Lunch", "review", "event"],
        ["Gone", "unchecked", "not_found"],
        ["Blocked", "unchecked", "unavailable"],
      ],
    );
    assert.equal(snap.results[0].sheetRowUrl, `${base}/edit#gid=0&range=A2`);
    const offline = join(dir, "offline.json");
    await run(process.execPath, ["scripts/snapshot.mjs", "--offline", "--config", config, "--out", offline, "--raw", join(dir, "raw")]);
    const again = JSON.parse(await readFile(offline, "utf8"));
    assert.deepEqual(again.results, snap.results);
  } finally {
    server.close();
  }
});

test("the committed snapshot matches what the saved copies produce", async () => {
  const dir = await mkdtemp(join(tmpdir(), "elc-"));
  const out = join(dir, "snapshot.json");
  await run(process.execPath, ["scripts/snapshot.mjs", "--offline", "--out", out]);
  const rebuilt = JSON.parse(await readFile(out, "utf8"));
  const committed = JSON.parse(await readFile("docs/data/snapshot.json", "utf8"));
  assert.deepEqual(rebuilt.results, committed.results);
  assert.deepEqual(committed.counts, { match: 3, review: 3, unchecked: 3 });
  const byRow = Object.fromEntries(committed.results.map((r) => [r.row, r]));
  assert.equal(byRow[175].page.start, "2:00 PM");
  assert.equal(byRow[175].sheet.start, "3:30 PM");
  assert.equal(byRow[214].result, "match");
  assert.equal(byRow[198].page.status, 404);
});
