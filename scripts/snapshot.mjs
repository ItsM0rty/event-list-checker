#!/usr/bin/env node
// Builds docs/data/snapshot.json, which the static page displays.
//
//   node scripts/snapshot.mjs            fetch the sheet and Luma pages now, save them to raw/, then compare
//   node scripts/snapshot.mjs --offline  compare the copies already saved in raw/ (no network)
//
// GitHub Pages only serves files, so nothing refreshes on its own. Run this and commit the result.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compareRow } from "./lib/checker.mjs";
import { fetchLumaPage, fetchSheet } from "./lib/sources.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const args = { offline: false, delayMs: 1500, out: join(root, "docs/data/snapshot.json"), raw: join(root, "raw"), config: join(root, "sample.json") };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--offline") args.offline = true;
    else if (a === "--delay") args.delayMs = Number(argv[++i]);
    else if (a === "--out") args.out = resolve(argv[++i]);
    else if (a === "--raw") args.raw = resolve(argv[++i]);
    else if (a === "--config") args.config = resolve(argv[++i]);
    else throw new Error(`Unknown option: ${a}`);
  }
  return args;
}

const readJson = async (path) => JSON.parse(await readFile(path, "utf8"));
const writeJson = async (path, value) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = await readJson(args.config);
  let sheet;
  let pages;

  if (args.offline) {
    sheet = await readJson(join(args.raw, "sheet-rows.json"));
    pages = await readJson(join(args.raw, "luma-pages.json"));
  } else {
    sheet = await fetchSheet({ ...config, rowNumbers: config.rows });
    pages = [];
    const urls = [...new Set(sheet.rows.map((r) => r.link).filter(Boolean))];
    for (const [i, url] of urls.entries()) {
      // One request at a time with a pause; this is someone else's site.
      if (i > 0) await sleep(args.delayMs);
      pages.push(await fetchLumaPage(url));
      console.log(`${pages.at(-1).status ?? pages.at(-1).error}  ${url}`);
    }
    await writeJson(join(args.raw, "sheet-rows.json"), sheet);
    await writeJson(join(args.raw, "luma-pages.json"), pages);
  }

  const byUrl = new Map(pages.map((p) => [p.url, p]));
  const rowsByNumber = new Map(sheet.rows.map((r) => [r.row, r]));
  const results = [];
  for (const n of config.rows) {
    const row = rowsByNumber.get(n);
    if (!row) {
      results.push({ row: n, result: "unchecked", summary: "This row wasn't in the sheet when I fetched it.", notes: [] });
      continue;
    }
    const page = row.link ? byUrl.get(row.link) : null;
    if (!page) {
      results.push({ row: n, name: row.cells.name?.value ?? null, result: "unchecked", summary: "The row has no Luma link to check.", notes: [] });
      continue;
    }
    const result = compareRow(row, page, config.compareTimezone);
    result.sheetRowUrl = `${sheet.sheetUrl}&range=A${n}`;
    results.push(result);
  }

  const counts = { match: 0, review: 0, unchecked: 0 };
  for (const r of results) counts[r.result] += 1;

  const snapshot = {
    generatedAt: new Date().toISOString(),
    mode: args.offline ? "rebuilt from saved copies in raw/" : "fetched live",
    compareTimezone: config.compareTimezone,
    sheet: {
      title: sheet.documentTitle,
      url: sheet.sheetUrl,
      tab: sheet.firstSheetName,
      fetchedAt: sheet.fetchedAt,
    },
    counts,
    results,
  };
  await writeJson(args.out, snapshot);
  console.log(`Wrote ${args.out}: ${counts.match} match, ${counts.review} to review, ${counts.unchecked} couldn't check.`);
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
