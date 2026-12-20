// Fetching and parsing the two public sources: the sheet's .xlsx export and Luma pages.
import { inflateRawSync } from "node:zlib";

const USER_AGENT = "event-list-checker/0.1 (public demo; https://github.com/ItsM0rty/event-list-checker)";

// Minimal .xlsx reader. The CSV export drops hyperlinks and the hidden flag, so the
// script reads the workbook's XML directly instead.
function unzip(buffer) {
  let eocd = -1;
  for (let i = buffer.length - 22; i >= 0; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("Not a zip file (no end of central directory).");
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const files = new Map();
  for (let k = 0; k < count; k += 1) {
    const method = buffer.readUInt16LE(offset + 10);
    const size = buffer.readUInt32LE(offset + 20);
    const nameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    const local = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString("utf8", offset + 46, offset + 46 + nameLen);
    files.set(name, { method, size, local });
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return (name) => {
    const f = files.get(name);
    if (!f) return null;
    const start = f.local + 30 + buffer.readUInt16LE(f.local + 26) + buffer.readUInt16LE(f.local + 28);
    const data = buffer.subarray(start, start + f.size);
    return (f.method === 0 ? data : inflateRawSync(data)).toString("utf8");
  };
}

const decode = (s) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

const textOf = (xml) => decode([...xml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(""));

const COLUMN_KEYS = { A: "name", B: "date", C: "time", D: "location", E: "cost" };

export function readSheetRows(buffer, rowNumbers) {
  const read = unzip(buffer);
  const shared = [...(read("xl/sharedStrings.xml") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
  const workbook = read("xl/workbook.xml") ?? "";
  const firstSheetName = decode(/<sheet [^>]*name="([^"]+)"/.exec(workbook)?.[1] ?? "");
  const relsXml = read("xl/worksheets/_rels/sheet1.xml.rels") ?? "";
  const rels = {};
  for (const m of relsXml.matchAll(/<Relationship ([^>]*)\/>/g)) {
    const id = /Id="([^"]+)"/.exec(m[1])?.[1];
    const target = /Target="([^"]+)"/.exec(m[1])?.[1];
    if (id && target) rels[id] = decode(target);
  }
  const sheetXml = read("xl/worksheets/sheet1.xml");
  if (!sheetXml) throw new Error("The workbook has no first sheet.");
  const links = {};
  for (const m of sheetXml.matchAll(/<hyperlink ([^>]*)\/>/g)) {
    const ref = /ref="([A-Z]+)(\d+)"/.exec(m[1]);
    const rid = /r:id="([^"]+)"/.exec(m[1])?.[1];
    if (ref?.[1] === "A" && rid && rels[rid]) links[Number(ref[2])] = rels[rid];
  }
  const wanted = new Set(rowNumbers);
  let header = null;
  const rows = [];
  for (const m of sheetXml.matchAll(/<row ([^>]*)>([\s\S]*?)<\/row>/g)) {
    const r = Number(/r="(\d+)"/.exec(m[1])[1]);
    const raw = {};
    for (const c of m[2].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[2];
      const body = c[3] ?? "";
      if (/t="inlineStr"/.test(attrs)) {
        raw[c[1]] = { type: "string", value: textOf(body) };
        continue;
      }
      const v = /<v>([\s\S]*?)<\/v>/.exec(body);
      if (!v) continue;
      if (/t="s"/.test(attrs)) raw[c[1]] = { type: "string", value: shared[Number(v[1])] };
      else if (/t="(str|e)"/.test(attrs)) raw[c[1]] = { type: "string", value: decode(v[1]) };
      else raw[c[1]] = { type: "number", value: Number(v[1]) };
    }
    if (raw.A?.value === "Event Name") {
      header = { row: r, columns: ["A", "B", "C", "D", "E", "F"].map((k) => raw[k]?.value ?? null) };
    }
    if (!wanted.has(r)) continue;
    const cells = {};
    for (const [col, key] of Object.entries(COLUMN_KEYS)) cells[key] = raw[col] ?? null;
    rows.push({ row: r, hidden: /hidden="1"/.test(m[1]), cells, link: links[r] ?? null });
  }
  return { firstSheetName, header, rows };
}

export async function fetchSheet({ exportUrl, sheetUrl, documentTitle, rowNumbers, fetchImpl = fetch }) {
  const res = await fetchImpl(exportUrl, { headers: { "user-agent": USER_AGENT } });
  if (!res.ok) throw new Error(`The sheet export answered HTTP ${res.status}.`);
  const parsed = readSheetRows(Buffer.from(await res.arrayBuffer()), rowNumbers);
  return {
    sheetUrl,
    exportUrl,
    documentTitle,
    firstSheetName: parsed.firstSheetName,
    fetchedAt: new Date().toISOString(),
    httpStatus: res.status,
    header: parsed.header,
    rows: parsed.rows,
  };
}

// Keeps only the fields the checker reads, so the saved copy stays small and has no guest data.
export function trimNextData(json) {
  const pageProps = json?.props?.pageProps ?? {};
  const initial = pageProps.initialData;
  if (!initial) return { props: { pageProps: { status: pageProps.status ?? null } } };
  const d = initial.data ?? {};
  const data = {};
  if (d.event) {
    const e = d.event;
    data.event = {
      api_id: e.api_id,
      name: e.name,
      start_at: e.start_at,
      end_at: e.end_at,
      timezone: e.timezone,
      url: e.url,
      visibility: e.visibility,
    };
  }
  if (d.calendar) data.calendar = { api_id: d.calendar.api_id, name: d.calendar.name, slug: d.calendar.slug };
  return { props: { pageProps: { initialData: { kind: initial.kind, data } } } };
}

export async function fetchLumaPage(url, fetchImpl = fetch) {
  const fetchedAt = new Date().toISOString();
  let res;
  try {
    res = await fetchImpl(url, { redirect: "follow", headers: { "user-agent": USER_AGENT } });
  } catch (err) {
    return { url, fetchedAt, error: err.cause?.code ?? err.message };
  }
  const html = await res.text();
  const match = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  let nextData = null;
  if (match) {
    try {
      nextData = trimNextData(JSON.parse(match[1]));
    } catch {
      nextData = null;
    }
  }
  return { url, status: res.status, finalUrl: res.url || url, fetchedAt, nextData };
}
