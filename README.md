# Gym Log

Personal Strong-style gym logger. It is a home-screen web app (PWA) that works offline and keeps your data on the phone. Later phases sync it with a Claude workout-guide Project through Notion.

**Status:** Phase 1 done (Notion schema, workout text format, parser, Claude Project instructions). Phase 2 done (core logging app, below). Phase 3 done (Strong import, records, weekly volume). Everything now lives in this one repo (`fitnessapp`); there is no separate `gym-log` repo.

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

## What Phase 3 does

- **Settings > Import Strong history.** Pick the CSV from Strong (Profile > Settings > Export Strong data). kg only; a pounds export is refused with a message. Exercise names are matched to the library by name or alias. Names that don't match are listed for you to check: keep "Add as a new exercise" or pick the library exercise it is the same as (the Strong name is saved as an alias, so the next import matches by itself). Near-identical names are pre-selected; variants such as incline or close-grip stay separate by default.
- Imported workouts show in History (marked "Strong") and feed the Previous column. Importing a newer export later only adds workouts you don't have yet.
- **Stats tab.** Weekly volume (kg × reps, warm-ups left out) for the last 12 weeks, 6 months or a year; tap a bar for that week. Personal records per exercise: heaviest and best estimated 1RM (Epley, sets of 12 reps or fewer) for weighted lifts, most reps and most added weight for bodyweight, longest hold for timed, longest distance and fastest pace for distance. Tap an exercise for its records and recent sessions.
- Known limit: Strong's current export doesn't say which sets were warm-ups, so imported warm-ups count as working sets (they show in the Previous column and add a little to weekly volume).
- `src/strong.js` (import) and `src/stats.js` (records, volume) are plain logic, tested in `src/strong.test.js` with a made-up sample, not your real export.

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
| `src/strong.js`, `src/stats.js` | Strong CSV import; records and weekly volume. Tested in `src/strong.test.js`. |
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
3. Strong CSV import, stats and PRs ✅
4. Cloudflare relay and sync to Notion
5. Polish, update training skills to read from Notion
