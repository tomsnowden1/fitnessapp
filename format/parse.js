// Parser for the Gym Log workout body format (spec: Notion page "Gym Log").
// Input: the page body as plain text lines (### headings, meta line, "- " set bullets).
// Output: { summary, exercises: [{ name, rest, superset, note, sets: [...] }], errors }

const SET_RE = new RegExp(
  '^(?:(?<type>[WDF])\\s+)?' +                       // optional set type
  '(?:' +
    '(?<time>\\d+s|\\d+:\\d{2})' +                    // time-only set: 45s or 1:30
  '|' +
    '(?<dist>[\\d.]+km)\\s+in\\s+(?<dtime>\\d+:\\d{2})' + // distance set: 2km in 10:00
  '|' +
    '(?<weight>BW(?:[+-][\\d.]+)?|[\\d.]+)\\s*x\\s*' + // weight: 80, BW, BW+10, BW-20
    '(?<reps>\\d+(?:-\\d+)?\\+?)' +                   // reps: 5, 8-12, 5+
  ')' +
  '(?:\\s*@(?<rpe>\\d+(?:\\.\\d)?))?' +              // @RPE
  '(?:\\s*\\(x(?<repeat>\\d+)\\))?' +                // (xN)
  '(?:\\s*#\\s*(?<note>.*))?$'                       // # note
);

function parseWeight(w) {
  if (w === undefined) return null;
  if (w === 'BW') return { bodyweight: true, added: 0 };
  if (w.startsWith('BW')) return { bodyweight: true, added: Number(w.slice(2)) };
  return { kg: Number(w) };
}

function parseReps(r) {
  if (r === undefined) return null;
  const amrap = r.endsWith('+');
  const core = amrap ? r.slice(0, -1) : r;
  const [min, max] = core.split('-').map(Number);
  return { min, max: max ?? min, amrap };
}

function parseMeta(line, ex) {
  for (const part of line.split('·').map(s => s.trim())) {
    let m;
    if ((m = part.match(/^Rest\s+(\d+)(s|m)$/i))) ex.restSec = Number(m[1]) * (m[2] === 'm' ? 60 : 1);
    else if ((m = part.match(/^Superset\s+([A-Z])$/i))) ex.superset = m[1].toUpperCase();
    else if ((m = part.match(/^Note:\s*(.*)$/i))) ex.note = m[1];
    else return false; // not a meta line
  }
  return true;
}

export function parseWorkout(text) {
  const out = { summary: null, exercises: [], errors: [] };
  let ex = null;
  text.split('\n').forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    if (line.startsWith('Summary:')) { out.summary = line.slice(8).trim(); return; }
    if (line.startsWith('### ')) {
      ex = { name: line.slice(4).trim(), restSec: null, superset: null, note: null, sets: [] };
      out.exercises.push(ex);
      return;
    }
    if (!ex) { out.errors.push(`line ${i + 1}: text before first exercise: "${line}"`); return; }
    if (line.startsWith('- ')) {
      const m = line.slice(2).trim().match(SET_RE);
      if (!m) { out.errors.push(`line ${i + 1}: can't read set "${line}"`); return; }
      const g = m.groups;
      const set = {
        type: { W: 'warmup', D: 'drop', F: 'failure' }[g.type] ?? 'normal',
        weight: parseWeight(g.weight),
        reps: parseReps(g.reps),
        timeSec: (g.time || g.dtime) ? (g.time?.endsWith('s') ? Number(g.time.slice(0, -1))
          : (g.time || g.dtime).split(':').reduce((a, b) => a * 60 + Number(b), 0)) : null,
        distanceKm: g.dist ? Number(g.dist.slice(0, -2)) : null,
        rpe: g.rpe ? Number(g.rpe) : null,
        note: g.note ?? null,
      };
      const n = g.repeat ? Number(g.repeat) : 1;
      for (let k = 0; k < n; k++) ex.sets.push({ ...set });
      return;
    }
    if (ex.sets.length === 0 && parseMeta(line, ex)) return;
    out.errors.push(`line ${i + 1}: unexpected text "${line}"`);
  });
  return out;
}
