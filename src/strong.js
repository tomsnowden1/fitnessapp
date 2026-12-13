// Strong app CSV import. Pure functions (no browser APIs) so they can be tested in Node.
// Strong's export: one row per set. Columns (2024+ export): Date, Timezone, Workout, Workout Duration (s), Group,
// Exercise, Set, Weight (kg), Reps, RPE, Distance (m), Duration (s), Rest Timer (s), Workout Notes, Exercise Notes.
// Older exports used "Workout Name", "Exercise Name", "Set Order", "Weight", "Distance", "Seconds", "Notes", "Duration".
import { findExercise, uid } from './lib.js';

// RFC 4180 CSV: quoted fields, doubled quotes, commas and newlines inside quotes.
export function parseCsv(text) {
  const rows = [];
  let row = [], f = '', q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(f); f = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  if (!rows.length) return [];
  const head = rows[0].map(h => h.trim());
  return rows.slice(1).map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}

const col = (r, ...names) => { for (const n of names) if (r[n] != null && r[n] !== '') return r[n]; return ''; };
const num = v => { if (v === '' || v == null) return null; const n = parseFloat(String(v).replace(',', '.')); return Number.isNaN(n) ? null : n; };

// "2026-12-11 12:21:40" + "Asia/Singapore (+08:00) [device]" -> epoch ms. No timezone column: treat as device local time.
export function strongTime(date, tz) {
  const m = String(date).match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return NaN;
  const [, y, mo, d, h, mi, s] = m.map(Number);
  const off = String(tz || '').match(/([+-])(\d{2}):?(\d{2})\)/);
  if (!off) return new Date(y, mo - 1, d, h, mi, s || 0).getTime();
  const mins = (off[1] === '-' ? -1 : 1) * (Number(off[2]) * 60 + Number(off[3]));
  return Date.UTC(y, mo - 1, d, h, mi, s || 0) - mins * 60000;
}

// Rows -> workouts with exercises (by Strong name) and sets, oldest first.
export function groupWorkouts(rows) {
  const byKey = new Map();
  let skipped = 0;
  for (const r of rows) {
    const date = col(r, 'Date'), wname = col(r, 'Workout', 'Workout Name') || 'Workout';
    const exName = col(r, 'Exercise', 'Exercise Name').replace(/\s+/g, ' ').trim();
    const startedAt = strongTime(date, col(r, 'Timezone'));
    if (!exName || Number.isNaN(startedAt)) { skipped++; continue; }
    const key = `strong|${date}|${wname}`;
    let w = byKey.get(key);
    if (!w) {
      const durRaw = col(r, 'Workout Duration (s)', 'Duration');
      const dur = /^\d+$/.test(durRaw) ? +durRaw : parseDuration(durRaw);
      w = { key, name: wname, startedAt, endedAt: startedAt + Math.max(60, dur || 3600) * 1000,
        note: col(r, 'Workout Notes') || null, exercises: [] };
      byKey.set(key, w);
    }
    // A new exercise block starts when the name changes (Strong lists sets in order).
    let e = w.exercises[w.exercises.length - 1];
    if (!e || e.name !== exName) { e = { name: exName, note: col(r, 'Exercise Notes') || null, superset: col(r, 'Group') || null, sets: [] }; w.exercises.push(e); }
    const order = col(r, 'Set', 'Set Order');
    if (/rest/i.test(order)) continue;          // older exports have "Rest Timer" pseudo-rows
    const type = { W: 'warmup', D: 'drop', F: 'failure' }[order.toUpperCase()] || 'normal';
    const reps = num(col(r, 'Reps'));
    const distM = num(col(r, 'Distance (m)'));
    const set = { type, weight: num(col(r, 'Weight (kg)', 'Weight')), reps: reps == null ? null : Math.round(reps),
      timeSec: num(col(r, 'Duration (s)', 'Seconds')), distanceKm: distM == null ? (num(col(r, 'Distance')) ?? null) : distM / 1000 };
    if (set.weight == null && set.reps == null && set.timeSec == null && set.distanceKm == null) continue; // empty set
    e.sets.push(set);
  }
  const workouts = [...byKey.values()].map(w => ({ ...w, exercises: w.exercises.filter(e => e.sets.length) }))
    .filter(w => w.exercises.length).sort((a, b) => a.startedAt - b.startedAt);
  return { workouts, skipped };
}
function parseDuration(s) { // older exports: "1h 5m", "45m"
  const h = /(\d+)\s*h/.exec(s), m = /(\d+)\s*m/.exec(s);
  return h || m ? (h ? +h[1] * 3600 : 0) + (m ? +m[1] * 60 : 0) : null;
}

// Guess a type for an exercise that is new to the library, from its Strong sets.
export function guessType(sets) {
  if (sets.some(s => s.distanceKm)) return 'Distance';
  if (sets.every(s => s.reps == null && s.timeSec != null)) return 'Time';
  if (sets.every(s => !s.weight)) return 'Bodyweight';
  return 'Weight & reps';
}
const EQUIP = ['Barbell', 'Dumbbell', 'Cable', 'Machine', 'Kettlebell', 'Smith Machine', 'Band', 'Bands', 'Plate Loaded'];
export function guessEquipment(name) {
  const m = name.match(/\(([^)]+)\)/);
  const hit = m && EQUIP.find(e => m[1].toLowerCase().includes(e.toLowerCase()));
  return hit ? (hit === 'Bands' ? 'Band' : hit) : '';
}

// Fuzzy suggestion for names that don't match exactly: shared words, and never across different equipment.
const words = s => String(s).toLowerCase().replace(/\bdb\b/g, 'dumbbell').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/)
  .filter(w => w && !['the', 'a', 'of', 'w'].includes(w)).map(w => w.length > 3 ? w.replace(/s$/, '') : w);
// Words that make a different lift: if one name has one and the other doesn't, don't suggest it at all.
const VARIANT = ['incline', 'decline', 'close', 'assisted', 'speed', 'alternating', 'weighted', 'hammer', 'preacher', 'reverse',
  'wide', 'pause', 'iso', 'kickout', 'stretch', 'single', 'pike', 'explosive', 'front', 'concentration', 'hold', 'tricep', 'standing', 'seated'];
export function suggestExercise(library, name) {
  const a = new Set(words(name)), eqA = guessEquipment(name);
  let best = null, bestScore = 0, bestWords = null;
  for (const ex of library) {
    if (ex.archived) continue;
    const eqB = guessEquipment(ex.name);
    for (const n of [ex.name, ...(ex.aliases || [])]) {
      const eqN = guessEquipment(n) || eqB;
      if (eqA && eqN && eqA !== eqN) continue;
      const b = new Set(words(n));
      const inter = [...a].filter(w => b.has(w)).length;
      const score = inter / new Set([...a, ...b]).size;
      if (score > bestScore) { bestScore = score; best = ex; bestWords = b; }
    }
  }
  if (bestScore < 0.6) return null;
  if (VARIANT.some(v => a.has(v) !== bestWords.has(v))) return null;
  return { ex: best, score: bestScore };
}

// Work out which Strong names match the library. Returns one entry per distinct Strong name.
export function planMatches(workouts, library) {
  const seen = new Map();
  for (const w of workouts) for (const e of w.exercises) {
    let m = seen.get(e.name);
    if (!m) { m = { name: e.name, count: 0, sets: [], last: 0 }; seen.set(e.name, m); }
    m.count += e.sets.length; m.sets.push(...e.sets); m.last = Math.max(m.last, w.startedAt);
  }
  return [...seen.values()].map(m => {
    const ex = findExercise(library, m.name);
    const sug = ex ? null : suggestExercise(library, m.name);
    // `suggestion` is offered in the list; `likely` (near-identical wording) is pre-selected. Variants such as
    // incline/close-grip/assisted stay separate by default so their records don't mix with the main lift.
    return { name: m.name, sets: m.count, last: m.last, exId: ex?.id ?? null,
      suggestion: sug?.ex.id ?? null, likely: !!sug && sug.score >= 0.75,
      type: guessType(m.sets), equipment: guessEquipment(m.name) };
  }).sort((a, b) => b.sets - a.sets);
}

// Turn grouped Strong workouts into Gym Log history entries.
// choices: { [strongName]: exId | 'new' }. Mutates `library` (adds new exercises, adds Strong names as aliases).
// Skips workouts already imported (same importKey) so re-importing a newer export only adds what's new.
export function buildHistory(workouts, plan, choices, library, history) {
  const have = new Set(history.map(h => h.importKey).filter(Boolean));
  const created = [], aliased = [];
  const idFor = new Map();
  for (const p of plan) {
    let id = p.exId;
    if (!id) {
      const c = choices[p.name];
      if (c && c !== 'new') {
        id = c;
        const ex = library.find(x => x.id === c);
        if (ex && !findExercise([ex], p.name)) { ex.aliases = [...(ex.aliases || []), p.name]; aliased.push(p.name); }
      } else {
        const ex = { id: uid(), name: p.name, aliases: [], bodyPart: '', equipment: p.equipment, type: p.type, notes: '', fromStrong: true };
        library.push(ex); created.push(ex); id = ex.id;
      }
    }
    idFor.set(p.name, id);
  }
  const added = [];
  let dupes = 0;
  for (const w of workouts) {
    if (have.has(w.key)) { dupes++; continue; }
    added.push({
      id: uid(), name: w.name, templateId: null, startedAt: w.startedAt, endedAt: w.endedAt, importKey: w.key, source: 'strong',
      note: w.note,
      exercises: w.exercises.map(e => ({ id: uid(), exId: idFor.get(e.name), restSec: null, superset: e.superset, note: e.note,
        // Compact sets (only what Strong has) to keep phone storage small.
        sets: e.sets.map(s => compact({ id: uid().slice(0, 6), type: s.type, weight: s.weight, reps: s.reps, timeSec: s.timeSec, distanceKm: s.distanceKm, done: true })) })),
    });
  }
  return { added, created, aliased, dupes };
}
function compact(o) { for (const k of Object.keys(o)) if (o[k] == null) delete o[k]; return o; }
