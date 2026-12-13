# Gym Log

Personal Strong-style gym logger (home-screen web app) that syncs with a Claude workout-guide Project through Notion.

**Status:** Phase 1 done (Notion schema, workout text format, parser, Claude Project instructions). Moves to its own private `gym-log` repo in Phase 2.

| Path | What |
|---|---|
| `format/parse.js` | Parser for the workout body format. Spec lives on the Notion "Gym Log" page. |
| `format/parse.test.js` | Tests, including the exact body Notion returned for the Phase 1 test workout. Run `node --test format/parse.test.js`. |
| `docs/claude-project-instructions.md` | Paste-ready instructions for the Claude Project. |

## Notion IDs

- Gym Log page: `43540958ff0a810ea4a9e37f46a5ef13`
- Exercises data source: `43540958-ff0a-8116-9a26-000bc7718f73`
- Workouts data source: `43540958-ff0a-813c-9630-000ba74bd82b`

## Phases

0. Accounts: GitHub repo, Cloudflare, Notion integration
1. Notion schema + format + Claude Project instructions ✅
2. Core logging app (offline, local-first)
3. Strong CSV import, stats and PRs
4. Cloudflare relay and sync to Notion
5. Polish, update training skills to read from Notion
