// Pure helpers (no browser APIs) so they can be tested in Node.
import { parseWorkout } from '../format/parse.js';

export const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
const norm = s => String(s).trim().toLowerCase().replace(/\s+/g, ' ');

export const TYPES = ['Weight & reps', 'Bodyweight', 'Time', 'Distance'];

export function findExercise(exercises, name) {
  const n = norm(name);
  return exercises.find(e => norm(e.name) === n)
    || exercises.find(e => (e.aliases || []).some(a => norm(a) === n));
}

export function newSet(over = {}) {
  return { id: uid(), type: 'normal', weight: null, reps: null, tMin: null, tMax: null, amrap: false,
    timeSec: null, distanceKm: null, rpe: null, note: null, done: false, ...over };
}

// Convert parser output into app exercises. Unknown names are added to the library (returned in `created`).
export function fromParsed(parsed, library) {
  const created = [];
  const exercises = parsed.exercises.map(pe => {
    let ex = findExercise([...library, ...created], pe.name);
    if (!ex) {
      const allDist = pe.sets.length && pe.sets.every(s => s.distanceKm != null);
      const allTime = pe.sets.length && pe.sets.every(s => s.timeSec != null);
      const allBW = pe.sets.length && pe.sets.every(s => s.weight?.bodyweight);
      ex = { id: uid(), name: pe.name, aliases: [], bodyPart: '', equipment: '', notes: '',
        type: allDist ? 'Distance' : allTime ? 'Time' : allBW ? 'Bodyweight' : 'Weight & reps' };
      created.push(ex);
    }
    const sets = pe.sets.map(s => newSet({
      type: s.type,
      weight: s.weight ? (s.weight.kg ?? s.weight.added) : null,
      tMin: s.reps?.min ?? null, tMax: s.reps?.max ?? null, amrap: !!s.reps?.amrap,
      timeSec: s.timeSec, distanceKm: s.distanceKm, rpe: s.rpe, note: s.note,
    }));
    return { id: uid(), exId: ex.id, restSec: pe.restSec, superset: pe.superset, note: pe.note, sets };
  });
  return { exercises, created, errors: parsed.errors, summary: parsed.summary };
}

export const templateFromText = (text, library) => fromParsed(parseWorkout(text), library);

// Turn a template's exercises into a fresh workout's exercises (prefill what the plan states).
export function instantiate(exercises) {
  return exercises.map(e => ({
    ...e, id: uid(),
    sets: e.sets.map(s => ({
      ...s, id: uid(), done: false,
      reps: s.reps ?? (s.tMin != null && s.tMin === s.tMax && !s.amrap ? s.tMin : null),
    })),
  }));
}

export const fmtNum = n => (n == null || Number.isNaN(n)) ? '' : String(Math.round(n * 100) / 100);

export function fmtTime(sec) {
  if (sec == null) return '';
  return sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}
export const fmtClock = sec => sec == null ? '' : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
export function parseTime(str) {
  const t = String(str).trim();
  if (!t) return null;
  if (t.includes(':')) { const [m, s] = t.split(':').map(Number); return (m * 60 + s) || null; }
  const n = parseFloat(t);
  return Number.isNaN(n) ? null : Math.round(n);
}
export function parseRepsText(str) {
  const m = String(str).trim().match(/^(\d+)(?:-(\d+))?(\+)?$/);
  if (!m) return null;
  return { tMin: +m[1], tMax: m[2] ? +m[2] : +m[1], amrap: !!m[3] };
}
export const fmtRepsPlan = s => s.tMin == null ? '' :
  (s.tMin === s.tMax ? `${s.tMin}` : `${s.tMin}-${s.tMax}`) + (s.amrap ? '+' : '');

// Short "80×5" style text for the Previous column.
export function fmtSet(s, type) {
  if (type === 'Time') return fmtTime(s.timeSec);
  if (type === 'Distance') return `${fmtNum(s.distanceKm)}km ${fmtClock(s.timeSec)}`;
  const w = s.weight;
  const wt = type === 'Bodyweight' ? (!w ? 'BW' : w > 0 ? `BW+${fmtNum(w)}` : `BW${fmtNum(w)}`) : fmtNum(w ?? 0);
  return `${wt}×${s.reps ?? '?'}`;
}

// Most recent finished workout's done sets for an exercise.
export function previousSets(history, exId) {
  const hit = [...history].sort((a, b) => b.endedAt - a.endedAt)
    .flatMap(w => w.exercises.filter(e => e.exId === exId && e.sets.some(s => s.done)))[0];
  return hit ? hit.sets.filter(s => s.done) : [];
}

export function workoutVolume(workout, library) {
  let v = 0;
  for (const e of workout.exercises) {
    const type = library.find(x => x.id === e.exId)?.type;
    if (type === 'Time' || type === 'Distance') continue;
    for (const s of e.sets) if (s.done && s.type !== 'warmup' && s.reps) v += Math.max(0, s.weight || 0) * s.reps;
  }
  return Math.round(v);
}

// Serialise back into the Gym Log body format (what Notion stores). plan=true writes planned ranges.
export function toText(workout, library, { plan = false, summary = null } = {}) {
  const out = [];
  if (summary) out.push(`Summary: ${summary}`, '');
  for (const e of workout.exercises) {
    const ex = library.find(x => x.id === e.exId);
    const type = ex?.type;
    out.push(`### ${ex?.name ?? 'Unknown'}`);
    const meta = [];
    if (e.restSec) meta.push(`Rest ${e.restSec % 60 === 0 ? e.restSec / 60 + 'm' : e.restSec + 's'}`);
    if (e.superset) meta.push(`Superset ${e.superset}`);
    if (e.note) meta.push(`Note: ${e.note}`);
    if (meta.length) out.push(meta.join(' · '));
    out.push('');
    for (const s of e.sets) {
      if (!plan && !s.done) continue;
      const pre = { warmup: 'W ', drop: 'D ', failure: 'F ' }[s.type] || '';
      let body;
      if (type === 'Time') body = fmtTime(s.timeSec);
      else if (type === 'Distance') body = `${fmtNum(s.distanceKm)}km in ${fmtClock(s.timeSec)}`;
      else {
        const w = s.weight;
        const wt = type === 'Bodyweight' ? (!w ? 'BW' : w > 0 ? `BW+${fmtNum(w)}` : `BW${fmtNum(w)}`) : fmtNum(w ?? 0);
        body = `${wt} x ${plan ? fmtRepsPlan(s) : s.reps}`;
      }
      out.push(`- ${pre}${body}${s.rpe ? ` @${s.rpe}` : ''}${s.note ? ` # ${s.note}` : ''}`);
    }
    out.push('');
  }
  return out.join('\n').trim() + '\n';
}

// Plate maths. Everything in grams-free integers (x100) to dodge float errors.
export function platesPerSide(target, bar, plates) {
  const side = Math.round((target - bar) * 100) / 2;
  if (side < 0) return { perSide: [], remainder: null, error: 'Lighter than the bar' };
  let left = Math.round(side);
  const perSide = [];
  for (const p of [...plates].sort((a, b) => b - a)) {
    const unit = Math.round(p * 100);
    const n = Math.floor(left / unit);
    if (n > 0) { perSide.push({ plate: p, count: n }); left -= n * unit; }
  }
  return { perSide, remainder: left ? (left * 2) / 100 : 0 };
}
