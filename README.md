# Event list checker

A small demo that compares rows in a public events sheet w/ the Luma pages they link to, and marks each row as **matches**, **worth a look** or **couldn't check**.

Live demo: https://itsm0rty.github.io/event-list-checker/

I built it around one public list: [Unofficial] Events List for SXSW 2026 (By Andrew Yeung) ([sheet](https://docs.google.com/spreadsheets/d/1yNnnzEFYqa0N4p4kcIx4JQDz62dUR27wdMipnMy1ddg/edit#gid=0)). It's an independent project. It isn't made by or for Fibe, Luma or SXSW, and it only reads public pages.

![Screenshot of the demo](media/preview.png)

## What it checks

For each sampled row it reads the sheet's date and start time, opens the row's Luma link, reads the event's `start_at` and `timezone` from the data embedded in the page, converts that to Austin time and compares the two.

- **Matches**: same date and start time.
- **Worth a look**: both times were readable and the date or start time differs. That's something for a person to look at, not a confirmed mistake. A sheet might list a later session or doors time, and a page can be edited after the event.
- **Couldn't check**: the link is a calendar instead of an event, Luma returned 404, the request was refused, the page had no start time, or the row is a later day of a multi-day event. The card says which.

It doesn't check location, price, capacity or anything else yet.

## The current snapshot

Nine rows from the 2026 sheet, picked to cover each case:

| Row | Event | Result | Why |
| --- | --- | --- | --- |
| 159 | Blueprints, hosted by Entreprenista and The Riveter | Matches | 10:00 AM in both |
| 171 | AI Builders, Founders, & Execs • 2Hr SXSW Kickoff Cocktail Party | Matches | 2:00 PM in both |
| 214 | Mercury Pop-Up at SXSW | Matches | The page is set to Pacific time (8:00 AM PDT); that's 10:00 AM in Austin, same as the sheet |
| 175 | America House | Worth a look | Sheet 3:30 PM, page 2:00 PM. The page's description lists 2 PM doors and a schedule after that |
| 204 | Travel Tech Breakfast | Worth a look | Sheet 7:30 AM, page 8:30 AM; exactly an hour apart |
| 249 | South Asian Collective @ SXSW | Worth a look | Sheet 7:00 PM, page 10:30 AM; the page is called "South Asian Advantage @ SXSW" |
| 224 | Hotel Bubbl Club | Couldn't check | The page is one event from Mar 12 to Mar 18; it doesn't give a start time for Mar 13 |
| 156 | OpenCoffee Club Austin | Couldn't check | The link opens a Luma calendar, not an event |
| 198 | THE COOL KIDS HOUSE SXSW | Couldn't check | Luma returned 404 |

These events were in March 2026 and I checked them in December 2026. A difference today doesn't show the sheet was wrong at the time.

Each row has its own link, so you can point to one directly, like [#row-175](https://itsm0rty.github.io/event-list-checker/#row-175).

## Running it

Needs Node 22 or later. No dependencies.

```sh
npm test                  # unit tests plus an end-to-end run against a local fake server
npm run snapshot          # fetch the sheet and Luma pages now; saves copies in raw/ and writes docs/data/snapshot.json
npm run snapshot:offline  # rebuild docs/data/snapshot.json from the copies in raw/, no network
npm run serve             # preview docs/ at http://127.0.0.1:4173/
```

The sample rows and the sheet URL are in `sample.json`. The live run fetches one page at a time w/ a 1.5 second pause.

GitHub Pages only serves files, so the demo shows whatever `docs/data/snapshot.json` held when it was last committed. Nothing refreshes on its own. To update it, run `npm run snapshot` and commit the new files.

## How the committed snapshot was made

The machine I built this on couldn't reach Google Sheets or Luma directly. So I read the same public sources in a browser on Dec 20, 2026 (12:23 to 12:24 UTC), kept the same fields the script keeps, and saved them in `raw/`. The committed snapshot comes from `npm run snapshot:offline` on those files.

SHA-256 of the saved copies, checked against the browser's own hash of the same text:

- `raw/luma-pages.json`: `2d1ad165990ffc380aadb08d2b55ec2b7ac90fb31f52f2bba421ff8a48c1dd36`
- `raw/sheet-rows.json`: `ba96e02e7cb185246ee8612a13dc961eed4b99adb01d1d0d32726603cb23f31e`

I also opened four of the Luma pages and compared the date and time they show w/ the snapshot (rows 175, 204, 214 and 249). They agreed.

## Limits

- It's a small hand-picked sample, not the whole sheet.
- Luma links only. Eventbrite, Partiful and other sites aren't read yet.
- The sheet doesn't say what timezone it uses. I assume Austin local time (America/Chicago).
- The script reads Luma's embedded page data (`__NEXT_DATA__`). That's not a documented API, so it can break if Luma changes the page.
- A 403 or 429 is reported as "couldn't check", never as a missing event.
- It only saves event timing fields and calendar names. It doesn't save guest lists, hosts' contact details or anything behind a login.
- A different time is shown as something to review. The checker can't tell whether the difference was intentional.

## License

MIT for the code. The page uses Schibsted Grotesk, self-hosted under the SIL Open Font License (`docs/fonts/OFL.txt`).
