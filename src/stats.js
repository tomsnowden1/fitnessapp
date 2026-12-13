// Personal records and weekly volume. Pure functions, tested in Node.
import { workoutVolume } from './lib.js';

// Estimated one-rep max (Epley). Only trusted up to 12 reps.
export const e1rm = (w, r) => (!w || !r || r > 12) ? null : r === 1 ? w : w * (1 + r / 30);

const working = s => s.done && s.type !== 'warmup';

// Records for every exercise that has history. Each record keeps the value, the set and the date.
// Weight & reps: heaviest weight, best estimated 1RM. (Strong's export doesn't flag warm-ups, so set volume and
// most-reps records would mostly be empty-bar warm-ups; left out on purpose.)
// Bodyweight: most reps, most added weight. Time: longest hold. Distance: longest, fastest pace.
export function personalRecords(history, library) {
  const out = new Map();
  const bump = (rec, key, value, set, at) => { if (value != null && value > 0 && (!rec[key] || value > rec[key].value)) rec[key] = { value, set, at }; };
  for (const w of [...history].sort((a, b) => a.startedAt - b.startedAt)) {
    for (const e of w.exercises) {
      const ex = library.find(x => x.id === e.exId);
      if (!ex) continue;
      let r = out.get(ex.id);
      if (!r) { r = { exId: ex.id, name: ex.name, type: ex.type, sessions: 0, sets: 0, last: 0, lastW: null, rec: {} }; out.set(ex.id, r); }
      const sets = e.sets.filter(working);
      if (!sets.length) continue;
      if (r.lastW !== w) { r.sessions++; r.lastW = w; } // an exercise can appear twice in one workout: count it once
      r.sets += sets.length; r.last = Math.max(r.last, w.startedAt);
      for (const s of sets) {
        if (ex.type === 'Time') bump(r.rec, 'longest', s.timeSec, s, w.startedAt);
        else if (ex.type === 'Distance') {
          bump(r.rec, 'distance', s.distanceKm, s, w.startedAt);
          if (s.distanceKm && s.timeSec) bump(r.rec, 'pace', s.distanceKm / s.timeSec, s, w.startedAt); // higher = faster
        } else if (ex.type === 'Bodyweight') {
          bump(r.rec, 'reps', s.reps, s, w.startedAt);
          bump(r.rec, 'added', s.weight, s, w.startedAt);
        } else {
          bump(r.rec, 'heaviest', s.weight, s, w.startedAt);
          bump(r.rec, 'e1rm', e1rm(s.weight, s.reps), s, w.startedAt);
        }
      }
    }
  }
  return [...out.values()].filter(r => r.sessions).map(({ lastW, ...r }) => r);
}

// Monday 00:00 local time of the week containing t.
export function weekStart(t) {
  const d = new Date(t); d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

// Last `weeks` weeks (oldest first), including empty ones: volume kg, workouts, working sets.
export function weeklyVolume(history, library, weeks = 12, now = Date.now()) {
  const end = weekStart(now);
  const rows = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const d = new Date(end); d.setDate(d.getDate() - 7 * i);
    rows.push({ start: d.getTime(), volume: 0, workouts: 0, sets: 0 });
  }
  const idx = new Map(rows.map((r, i) => [r.start, i]));
  for (const w of history) {
    const i = idx.get(weekStart(w.startedAt));
    if (i == null) continue;
    const r = rows[i];
    r.workouts++; r.volume += workoutVolume(w, library);
    r.sets += w.exercises.reduce((n, e) => n + e.sets.filter(working).length, 0);
  }
  return rows;
}

// Per-session best for one exercise, newest first (for the exercise's history list).
export function exerciseSessions(history, exId) {
  return history.filter(w => w.exercises.some(e => e.exId === exId))
    .sort((a, b) => b.startedAt - a.startedAt)
    .map(w => ({ at: w.startedAt, name: w.name, sets: w.exercises.filter(e => e.exId === exId).flatMap(e => e.sets.filter(s => s.done)) }));
}

// ---- records while logging, and the per-exercise chart ----
const KINDS = { 'Weight & reps': ['heaviest', 'e1rm'], Bodyweight: ['reps', 'added'], Time: ['longest'], Distance: ['distance', 'pace'] };
export function metricValue(kind, s) {
  if (kind === 'heaviest' || kind === 'added') return s.weight;
  if (kind === 'e1rm') return e1rm(s.weight, s.reps);
  if (kind === 'reps') return s.reps;
  if (kind === 'longest') return s.timeSec;
  if (kind === 'distance') return s.distanceKm;
  if (kind === 'pace') return s.distanceKm && s.timeSec ? s.distanceKm / s.timeSec : null;
  return null;
}

// Which of these ticked sets beat everything logged before (earlier workouts and earlier sets here)?
// Returns Map(setId -> [kind,...]). The first time you ever do an exercise nothing counts as a record.
export function setRecords(history, ex, sets) {
  const out = new Map();
  const kinds = KINDS[ex.type] || KINDS['Weight & reps'];
  const base = {}; let seen = false;
  for (const w of history) for (const e of w.exercises) {
    if (e.exId !== ex.id) continue;
    for (const s of e.sets.filter(working)) {
      seen = true;
      for (const k of kinds) { const v = metricValue(k, s); if (v > 0 && v > (base[k] || 0)) base[k] = v; }
    }
  }
  if (!seen) return out;
  for (const s of sets.filter(working)) {
    const hit = [];
    for (const k of kinds) { const v = metricValue(k, s); if (v > 0 && v > (base[k] || 0)) { hit.push(k); base[k] = v; } }
    if (hit.length) out.set(s.id, hit);
  }
  return out;
}

// One point per session for the exercise chart, oldest first. Weighted lifts chart estimated 1RM
// (falling back to heaviest weight for sets over 12 reps).
export function sessionBest(sessions, type) {
  return sessions.map(x => {
    const sets = x.sets.filter(s => s.type !== 'warmup');
    const best = k => Math.max(0, ...sets.map(s => metricValue(k, s) || 0));
    const value = type === 'Time' ? best('longest') : type === 'Distance' ? best('distance') : type === 'Bodyweight' ? best('reps') : (best('e1rm') || best('heaviest'));
    return { at: x.at, value };
  }).filter(p => p.value > 0).reverse();
}
