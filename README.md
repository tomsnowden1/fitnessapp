# Gym Log

Personal Strong-style gym logger. It is a home-screen web app (PWA) that works offline and keeps your data on the phone. Later phases sync it with a Claude workout-guide Project through Notion.

**Status:** Phase 1 done (Notion schema, workout text format, parser, Claude Project instructions). Phase 2 done (core logging app, below). Everything now lives in this one repo (`fitnessapp`); there is no separate `gym-log` repo.

## What Phase 2 does

- Installable to the Android home screen, works with no signal, data stored on the phone (no syncing yet).
- Exercise library you can edit, seeded from the Notion Exercises database (34 exercises), plus about 145 more taken from the Strong history export, using Strong's names (Strong's own spellings are kept as aliases).
- Templates and folders, plus "Start empty workout".
- Previous session's numbers next to each set (tap to copy them in).
- Add sets, swipe a set left to delete it (with Undo); warm-up, drop and failure set types; supersets.
- Reorder exercises mid-workout: hold an exercise's name, then drag (or ⋯ menu, Reorder exercises).
- Plate calculator (⋯ menu on an exercise; bar weight and plates in Settings). kg only. No rest timer.
- The three Planned workouts from Notion (Community, Calisthenics, Condo) are bundled in `data/planned/` and load as Planned workouts. You can paste more from Notion under Settings > Import a workout from text.
- Backup and restore as a file (Settings).

## Run it

No build step. `npm start` serves the folder at http://localhost:8080 (needs Python 3). `npm test` runs the tests (Node 20+).

## Put it on your phone

Turn on GitHub Pages once: repo **Settings > Pages > Build and deployment**, Source **Deploy from a branch**, pick the branch and folder **/ (root)**, Save. The site appears at `https://tomsnowden1.github.io/fitnessapp/` after a minute or two. Open it in Chrome on Android, tap the three dots, then **Add to Home screen** (or **Install app**). Open it once with signal so it can save itself for offline use.

After an update, open the app once with signal, close it fully and open it again to get the new version.

## Layout

| Path | What |
|---|---|
| `index.html`, `styles.css`, `manifest.webmanifest`, `sw.js`, `icons/` | The installable app shell and offline cache. |
| `src/app.js` | Screens and interactions. |
| `src/store.js` | Local storage and first-run seeding. |
| `src/lib.js` | Plain logic (matching names, plate maths, text output). Tested in `src/lib.test.js`. |
| `format/parse.js` | Parser for the workout body format. The app uses it for everything that reads workout text. Spec lives on the Notion "Gym Log" page. |
| `format/parse.test.js` | Parser tests. |
| `data/exercises.json` | Exercise library snapshot from Notion (Notion is the source of truth). |
| `data/planned/` | The three Planned workout bodies from Notion, used as test fixtures and first-run content. |
| `docs/claude-project-instructions.md` | Paste-ready instructions for the Claude Project. |

If you change app files, bump `VERSION` in `sw.js` so phones fetch the new copy.

## Notion IDs

- Gym Log page: `43540958ff0a810ea4a9e37f46a5ef13`
- Exercises data source: `43540958-ff0a-8116-9a26-000bc7718f73`
- Workouts data source: `43540958-ff0a-813c-9630-000ba74bd82b`

## Phases

0. Accounts: GitHub repo, Cloudflare, Notion integration
1. Notion schema + format + Claude Project instructions ✅
2. Core logging app (offline, local-first) ✅
3. Strong CSV import, stats and PRs
4. Cloudflare relay and sync to Notion
5. Polish, update training skills to read from Notion
