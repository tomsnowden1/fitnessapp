// Sync with Notion through the Gym Log helper (worker/worker.js, hosted on Cloudflare).
// The merge and payload functions are plain logic (tested in src/sync.test.js); only syncNow() uses the network.
import { templateFromText, findExercise, toText, workoutVolume, uid, fmtNum, fmtTime } from './lib.js';
import { personalRecords } from './stats.js';

export const SYNC_URL = 'https://gymlog-sync.tomsnowden1.workers.dev';
export const BACKFILL_DAYS = 56; // first sync also sends the last 8 weeks of history

export function syncState(state) {
  state.sync ||= { queue: [], lastOk: null, lastError: null, backfilled: false };
  return state.sync;
}

const localDate = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// Merge Planned rows from Notion into templates. Notion wins, except for a workout that is running or already done here.
export function mergePlanned(state, rows) {
  const res = { added: 0, updated: 0, removed: 0, created: [] };
  const seen = new Set();
  for (const row of rows) {
    seen.add(row.notionId);
    let tpl = state.templates.find(t => t.planned?.notionId === row.notionId)
      || state.templates.find(t => t.planned && !t.planned.notionId && t.name === row.title && t.planned.date === row.date);
    if (tpl && (tpl.planned.doneWorkoutId || state.active?.templateId === tpl.id)) { tpl.planned.notionId = row.notionId; continue; }
    if (tpl && tpl.planned.notionId === row.notionId && tpl.planned.edited === row.edited) continue;
    const t = templateFromText(row.text, state.exercises);
    state.exercises.push(...t.created);
    res.created.push(...t.created.map(e => e.name));
    const planned = { date: row.date || localDate(Date.now()), coach: row.coach || '', doneWorkoutId: null, notionId: row.notionId, edited: row.edited };
    if (tpl) { Object.assign(tpl, { name: row.title || tpl.name, exercises: t.exercises, planned }); res.updated++; }
    else { state.templates.push({ id: uid(), name: row.title || 'Planned', folderId: null, exercises: t.exercises, planned }); res.added++; }
  }
  // Rows that are no longer Planned in Notion (deleted, skipped or done elsewhere) disappear here too.
  const before = state.templates.length;
  state.templates = state.templates.filter(t => !(t.planned?.notionId && !seen.has(t.planned.notionId)
    && !t.planned.doneWorkoutId && state.active?.templateId !== t.id));
  res.removed = before - state.templates.length;
  return res;
}

// Add exercises that exist in Notion but not on the phone (e.g. ones Claude created). Never overwrites your edits.
export function mergeExercises(library, notionList) {
  let added = 0;
  for (const n of notionList) {
    if (n.archived || !n.name) continue;
    const mine = (n.appId && library.find(e => e.id === n.appId)) || findExercise(library, n.name)
      || n.aliases.map(a => findExercise(library, a)).find(Boolean);
    if (mine) {
      for (const a of [n.name, ...n.aliases]) if (!findExercise(library, a)) mine.aliases.push(a);
      continue;
    }
    library.push({ id: n.appId && !library.some(e => e.id === n.appId) ? n.appId : uid(), name: n.name, aliases: n.aliases,
      equipment: n.equipment, type: n.type === 'Distance & time' ? 'Distance' : (n.type || 'Weight & reps'), bodyPart: n.bodyPart, notes: n.notes });
    added++;
  }
  return added;
}

// "Bench Press (Barbell) 90 x 5" for each exercise where this workout set a record.
export function workoutPRs(w, history, library) {
  const before = new Map(personalRecords(history.filter(h => h.id !== w.id && h.startedAt < w.startedAt), library).map(r => [r.exId, r.rec]));
  const after = personalRecords([...history.filter(h => h.id !== w.id && h.startedAt < w.startedAt), w], library);
  const out = [];
  for (const r of after) {
    if (!w.exercises.some(e => e.exId === r.exId)) continue;
    const old = before.get(r.exId) || {};
    const key = Object.keys(r.rec).find(k => r.rec[k].at === w.startedAt && (!old[k] || r.rec[k].value > old[k].value));
    if (!key || !before.has(r.exId)) continue; // a first-ever session isn't a PR
    const s = r.rec[key].set;
    const txt = r.type === 'Time' ? fmtTime(s.timeSec) : r.type === 'Distance' ? `${fmtNum(s.distanceKm)}km`
      : r.type === 'Bodyweight' ? `${!s.weight ? 'BW' : s.weight > 0 ? 'BW+' + fmtNum(s.weight) : 'BW' + fmtNum(s.weight)} x ${s.reps}`
      : `${fmtNum(s.weight)} x ${s.reps}`;
    out.push(`${r.name} ${txt}`);
  }
  return out;
}

// What the helper needs to write a Done row.
export function donePayload(w, state) {
  const lib = state.exercises;
  const mins = Math.max(1, Math.round((w.endedAt - w.startedAt) / 60000));
  const vol = workoutVolume(w, lib);
  const prs = workoutPRs(w, state.history, lib);
  const summary = `${mins} min · ${vol.toLocaleString('en-AU')} kg volume${prs.length ? ' · PRs: ' + prs.join(', ') : ''}`;
  const ids = [...new Set(w.exercises.map(e => e.exId))];
  return {
    id: w.id, notionId: w.notionId || w.plannedNotionId || null, title: w.name, date: localDate(w.startedAt),
    durationMin: mins, volume: vol, source: w.source === 'strong' ? 'strong' : 'app',
    text: toText(w, lib, { summary }),
    exercises: ids.map(id => lib.find(e => e.id === id)).filter(Boolean)
      .map(e => ({ name: e.name, appId: e.id, equipment: e.equipment || '', type: e.type || '', bodyPart: e.bodyPart || '' })),
  };
}

// Queue a finished workout to be sent (kept until Notion confirms it).
export function enqueue(state, id) {
  const s = syncState(state);
  if (!s.queue.includes(id)) s.queue.push(id);
}

// First sync only: queue the last 8 weeks so Claude sees recent training.
export function backfill(state, now = Date.now()) {
  const s = syncState(state);
  if (s.backfilled) return 0;
  const from = now - BACKFILL_DAYS * 864e5;
  const list = state.history.filter(w => w.startedAt >= from && !w.notionId).sort((a, b) => a.startedAt - b.startedAt);
  list.forEach(w => enqueue(state, w.id));
  s.backfilled = true;
  return list.length;
}

/* ---------- network ---------- */
let running = null;

async function call(key, path, body) {
  const r = await fetch(SYNC_URL + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-Key': key, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(r.status === 401 ? 'Wrong passcode' : (j.error || `Helper error ${r.status}`));
  return j;
}

// Send queued workouts, then pull exercises and Planned workouts. Safe to call often: runs once at a time.
export function syncNow(state, save) {
  if (running) return running;
  running = (async () => {
    const s = syncState(state);
    const key = state.settings.syncKey;
    if (!key) return { skipped: 'no passcode' };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return { skipped: 'offline' };
    const out = { sent: 0, planned: null, exercises: 0 };
    try {
      backfill(state);
      for (const id of [...s.queue]) {
        const w = state.history.find(h => h.id === id);
        if (!w) { s.queue = s.queue.filter(x => x !== id); continue; }
        const r = await call(key, '/done', donePayload(w, state));
        w.notionId = r.notionId;
        s.queue = s.queue.filter(x => x !== id);
        out.sent++;
        save();
      }
      out.exercises = mergeExercises(state.exercises, (await call(key, '/exercises')).exercises);
      out.planned = mergePlanned(state, (await call(key, '/planned')).planned);
      s.lastOk = Date.now(); s.lastError = null;
    } catch (e) {
      s.lastError = e.message || String(e);
      out.error = s.lastError;
    }
    save();
    return out;
  })().finally(() => { running = null; });
  return running;
}
