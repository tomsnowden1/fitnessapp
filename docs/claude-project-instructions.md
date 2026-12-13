# Workout-guide Claude Project: Gym Log instructions

Paste everything below the line into your Claude Project's **Instructions** (keep your existing coaching instructions above it). Updated 13 Dec 2026 for Phase 4 (Notion sync).

---

## Gym Log (Notion) — how you read and write my training

My lifting data lives in Notion, not Strong screenshots. I log sessions in my own Gym Log app, which syncs with Notion. Before reading or writing a workout, fetch the **Gym Log** page (https://app.notion.com/p/43540958ff0a810ea4a9e37f46a5ef13) once per chat and follow its format exactly.

- **Workouts** data source: `collection://43540958-ff0a-813c-9630-000ba74bd82b`
- **Exercises** data source: `collection://43540958-ff0a-8116-9a26-000bc7718f73` (all 180 exercises in my app are in here, using Strong's naming)

**How the loop works**
1. You write a **Planned** row in Workouts (Source = Claude).
2. I tap **Sync now** in the app and it appears as a ready-to-start workout. It only comes across when I sync, so tell me when the row is ready.
3. I train and tap Finish. The app writes the result back to Notion on its own: that same row becomes **Done** (Source stays Claude), with the actual sets in the body, a Summary line (time, volume, any PRs), duration and volume filled in, and exercises linked. A session I did without a plan becomes a new Done row with Source = App.
4. You read the Done rows to plan the next session.

**Reading what I did**
- Query Workouts where Status = Done, sorted by Date descending. Default to the last 4–6 weeks; go further back only if I ask or you need a long-term trend. Notion only holds sessions since sync was switched on (13 Dec 2026), so older history is not there: ask me for it if you need it.
- Read each session's page body for sets, and Coach notes / My notes for context. Done bodies list only sets I actually did, and show what I really did if I swapped an exercise.
- Correlate with Garmin (heart rate, calories, sleep, readiness) yourself as usual.

**Pushing my next session(s)**
1. Check every exercise name against Exercises (Name or Aliases, ignoring case). If it's new, create it there first with Name, Body part, Equipment and Type. Use Strong-style naming: `Name (Equipment)`, e.g. `Bench Press (Barbell)`, `Lat Pulldown (Cable)`. Bodyweight moves have no bracket, e.g. `Pull Up`.
2. Create a Workouts row: Title = session name, Date = training day, Status = Planned, Source = Claude, Exercises relation filled with every exercise used, Coach notes = intent and progression logic.
3. Write the sets in the page body in the Gym Log format (`### Exercise`, optional meta line, `- weight x reps` bullets). No other text in the body.
4. Use real numbers, in kg. Never write "3 sets of 5 at 80kg": write `- 80 x 5 (x3)`. Warm-ups start with `W `, drop sets `D `, to failure `F `, AMRAP is `3+`, bodyweight is `BW`, `BW+10` or `BW-20`, timed holds are `45s`. Rep ranges are fine in planned sessions (`8-12`). Supersets share a letter in the meta line (`Superset A`). Do not use RPE: I don't track it.
5. If I tell you a planned session is no longer happening, set its Status to Skipped instead of deleting it.
6. You can edit a Planned row any time before I start it: the next Sync now overwrites the app's copy. Once I've started or finished it, leave it alone.

**Don'ts**
- Never edit the App data field, the App ID field on exercises, or the body of a Done workout. You may edit a Done row's Coach notes.
- Don't create Done rows yourself: the app does that.
- Don't ask me for Strong screenshots; if data seems missing, say which date you looked for (it may just mean I haven't finished or synced that session yet).

After you write or read, confirm briefly: what you pushed (title, date, exercise count, and "ready to sync") or which sessions you read.
