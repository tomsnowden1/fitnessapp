import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCsv, groupWorkouts, planMatches, buildHistory, strongTime, suggestExercise } from './strong.js';
import { personalRecords, weeklyVolume, e1rm, weekStart } from './stats.js';
import { previousSets, fmtSet, findExercise } from './lib.js';

// The 34 original Notion exercises, so these tests don't shift as the library grows.
const library = () => JSON.parse(readFileSync(new URL('../data/exercises.json', import.meta.url))).filter(e => +e.id.slice(2) <= 34);
// Made-up sample in Strong's current export layout (not real data).
const CSV = `﻿Date,Timezone,Workout,Workout Duration (s),Group,Exercise,Set,Weight (kg),Reps,RPE,Distance (m),Duration (s),Rest Timer (s),Workout Notes,Exercise Notes
2026-12-01 07:00:00,Asia/Singapore (+08:00) [device],Upper,3600,,Bench Press (Barbell),1,60,8,,,,,"Felt good, slept well",
2026-12-01 07:00:00,Asia/Singapore (+08:00) [device],Upper,3600,,Bench Press (Barbell),2,80,5,,,,,"Felt good, slept well",
2026-12-01 07:00:00,Asia/Singapore (+08:00) [device],Upper,3600,,Pull Up,1,0,10,,,,,"Felt good, slept well",
2026-12-01 07:00:00,Asia/Singapore (+08:00) [device],Upper,3600,,Plank,1,,,,,90,,"Felt good, slept well",
2026-12-01 07:00:00,Asia/Singapore (+08:00) [device],Upper,3600,,Standing Shoulder Press (DB) ,1,20,10,,,,,"Felt good, slept well",
2026-12-01 07:00:00,Asia/Singapore (+08:00) [device],Upper,3600,,Incline Bench Press (Barbell),1,50,10,,,,,"Felt good, slept well",
2026-12-01 07:00:00,Asia/Singapore (+08:00) [device],Upper,3600,,Pull Up,1,0,8,,,,,"Felt good, slept well",
2026-12-08 18:30:00,Australia/Sydney (+11:00),Upper,2700,,Bench Press (Barbell),1,85,3,,,,,,
2026-12-08 18:30:00,Australia/Sydney (+11:00),Upper,2700,,Bench Press (Barbell),2,70,10,,,,,,
2026-12-08 18:30:00,Australia/Sydney (+11:00),Upper,2700,,Cycling (Indoor),1,,,,5000,1200,,,
`;

test('CSV parser handles BOM, quotes and commas inside quotes', () => {
  const rows = parseCsv(CSV);
  assert.equal(rows.length, 10);
  assert.equal(rows[0].Date, '2026-12-01 07:00:00');
  assert.equal(rows[0]['Workout Notes'], 'Felt good, slept well');
  assert.equal(parseCsv('a,b\n"x ""y""",2\n')[0].a, 'x "y"');
});

test('times use the row timezone', () => {
  assert.equal(new Date(strongTime('2026-12-01 07:00:00', 'Asia/Singapore (+08:00) [device]')).toISOString(), '2026-11-30T23:00:00.000Z');
  assert.equal(new Date(strongTime('2026-12-08 18:30:00', 'Australia/Sydney (+11:00)')).toISOString(), '2026-12-08T07:30:00.000Z');
});

test('rows group into workouts, exercises and sets', () => {
  const { workouts } = groupWorkouts(parseCsv(CSV));
  assert.equal(workouts.length, 2);
  const [a, b] = workouts;
  assert.equal(a.name, 'Upper');
  assert.equal(a.endedAt - a.startedAt, 3600 * 1000);
  assert.equal(a.note, 'Felt good, slept well');
  assert.deepEqual(a.exercises.map(e => e.name), ['Bench Press (Barbell)', 'Pull Up', 'Plank', 'Standing Shoulder Press (DB)', 'Incline Bench Press (Barbell)', 'Pull Up']);
  assert.deepEqual(a.exercises[0].sets.map(s => [s.weight, s.reps]), [[60, 8], [80, 5]]);
  assert.equal(a.exercises[2].sets[0].timeSec, 90);
  assert.equal(b.exercises[1].sets[0].distanceKm, 5);
});

test('names match by name or alias; near-identical names pre-selected, variants kept separate', () => {
  const lib = library();
  const plan = planMatches(groupWorkouts(parseCsv(CSV)).workouts, lib);
  const by = n => plan.find(p => p.name === n);
  assert.ok(by('Bench Press (Barbell)').exId);
  assert.ok(by('Plank').exId);
  assert.equal(by('Standing Shoulder Press (DB)').likely, true);
  assert.equal(lib.find(x => x.id === by('Standing Shoulder Press (DB)').suggestion).name, 'Standing Shoulder Press (Dumbbell)');
  assert.equal(by('Incline Bench Press (Barbell)').suggestion, null, 'variants are not offered as the same lift');
  assert.equal(by('Cycling (Indoor)').type, 'Distance');
  assert.equal(suggestExercise(lib, 'Bench Press (Dumbbell)'), null, 'different equipment is never suggested');
});

test('import builds history, aliases, new exercises; re-import adds nothing', () => {
  const lib = library();
  const { workouts } = groupWorkouts(parseCsv(CSV));
  const plan = planMatches(workouts, lib);
  const choices = Object.fromEntries(plan.filter(p => !p.exId).map(p => [p.name, p.likely ? p.suggestion : 'new']));
  const r = buildHistory(workouts, plan, choices, lib, []);
  assert.equal(r.added.length, 2);
  assert.deepEqual(r.created.map(e => e.name).sort(), ['Cycling (Indoor)', 'Incline Bench Press (Barbell)']);
  assert.equal(findExercise(lib, 'Standing Shoulder Press (DB)').name, 'Standing Shoulder Press (Dumbbell)');
  assert.ok(r.added.every(w => w.source === 'strong' && w.exercises.every(e => e.exId && e.sets.every(s => s.done))));
  // Previous column reads the newest imported session
  const bench = findExercise(lib, 'Bench Press (Barbell)');
  assert.deepEqual(previousSets(r.added, bench.id).map(s => fmtSet(s, bench.type)), ['85×3', '70×10']);
  const again = buildHistory(workouts, planMatches(workouts, lib), {}, lib, r.added);
  assert.equal(again.added.length, 0);
  assert.equal(again.created.length, 0);
});

test('personal records and weekly volume', () => {
  const lib = library();
  const { workouts } = groupWorkouts(parseCsv(CSV));
  const plan = planMatches(workouts, lib);
  const { added } = buildHistory(workouts, plan, {}, lib, []);
  const prs = personalRecords(added, lib);
  const bench = prs.find(p => p.name === 'Bench Press (Barbell)');
  assert.equal(bench.rec.heaviest.value, 85);
  assert.equal(Math.round(bench.rec.e1rm.value * 10) / 10, 93.5); // 85 x 3 beats 70 x 10 (93.3)
  assert.equal(bench.rec.setVolume, undefined);
  assert.equal(bench.sessions, 2);
  assert.equal(prs.find(p => p.name === 'Plank').rec.longest.value, 90);
  assert.equal(prs.find(p => p.name === 'Pull Up').rec.reps.value, 10);
  assert.equal(prs.find(p => p.name === 'Pull Up').sessions, 1, 'two blocks in one workout = one session');
  assert.equal(e1rm(100, 15), null);
  const weeks = weeklyVolume(added, lib, 3, Date.parse('2026-12-10T12:00:00Z'));
  assert.equal(weeks.length, 3);
  assert.equal(weeks.at(-1).start, weekStart(Date.parse('2026-12-10T12:00:00Z')));
  assert.equal(weeks.reduce((n, w) => n + w.workouts, 0), 2);
  assert.equal(weeks.reduce((n, w) => n + w.volume, 0), 60 * 8 + 80 * 5 + 20 * 10 + 50 * 10 + 85 * 3 + 70 * 10);
});
