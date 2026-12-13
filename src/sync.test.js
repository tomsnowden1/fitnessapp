import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mergePlanned, mergeExercises, donePayload, backfill, enqueue, workoutPRs } from './sync.js';
import { addPlannedTo } from './sync.testutil.js';
import { newSet, uid } from './lib.js';

const lib = () => JSON.parse(readFileSync(new URL('../data/exercises.json', import.meta.url)));
const read = f => readFileSync(new URL('../data/planned/' + f, import.meta.url), 'utf8');
const fresh = () => ({ exercises: lib(), templates: [], history: [], active: null, settings: {} });
const row = (over = {}) => ({ notionId: 'n1', title: 'Community', date: '2026-12-14', coach: 'go hard', edited: 't1', text: read('community.txt'), ...over });

test('a new Planned row becomes a planned template', () => {
  const s = fresh();
  const r = mergePlanned(s, [row()]);
  assert.equal(r.added, 1);
  assert.equal(s.templates[0].planned.notionId, 'n1');
  assert.equal(s.templates[0].planned.coach, 'go hard');
  assert.ok(s.templates[0].exercises.length >= 10);
});

test('the bundled copy is adopted, not duplicated, and Notion wins', () => {
  const s = fresh();
  addPlannedTo(s, 'Community', '2026-12-14', 'old', read('community.txt'));
  const r = mergePlanned(s, [row({ text: '### Pull Up\n- BW x 5\n' })]);
  assert.equal(s.templates.length, 1);
  assert.equal(r.updated, 1);
  assert.equal(s.templates[0].exercises.length, 1);
  assert.equal(s.templates[0].planned.coach, 'go hard');
});

test('unchanged rows are left alone; edited rows update; started or done ones are kept', () => {
  const s = fresh();
  mergePlanned(s, [row()]);
  const id = s.templates[0].exercises[0].id;
  assert.equal(mergePlanned(s, [row()]).updated, 0);
  assert.equal(s.templates[0].exercises[0].id, id);
  s.active = { templateId: s.templates[0].id };
  mergePlanned(s, [row({ edited: 't2', text: '### Pull Up\n- BW x 5\n' })]);
  assert.equal(s.templates[0].exercises[0].id, id, 'running workout not touched');
  s.active = null;
  mergePlanned(s, [row({ edited: 't2', text: '### Pull Up\n- BW x 5\n' })]);
  assert.equal(s.templates[0].exercises.length, 1);
});

test('rows gone from Notion are removed unless done here', () => {
  const s = fresh();
  mergePlanned(s, [row(), row({ notionId: 'n2', title: 'Condo', text: read('condo.txt') })]);
  s.templates[1].planned.doneWorkoutId = 'w1';
  const r = mergePlanned(s, []);
  assert.equal(r.removed, 1);
  assert.equal(s.templates.length, 1);
  assert.equal(s.templates[0].name, 'Condo');
});

test('unknown exercise names in a plan are added to the library', () => {
  const s = fresh();
  const r = mergePlanned(s, [row({ text: '### Zercher Squat (Barbell)\n- 60 x 5\n' })]);
  assert.deepEqual(r.created, ['Zercher Squat (Barbell)']);
});

test('mergeExercises adds new ones, adds aliases, skips archived', () => {
  const l = lib();
  const n = l.length;
  const added = mergeExercises(l, [
    { name: 'Zercher Squat (Barbell)', aliases: ['Zercher'], type: 'Weight & reps', equipment: 'Barbell', bodyPart: 'Legs', notes: '', appId: null, archived: false },
    { name: 'Old Thing', aliases: [], type: '', archived: true },
    { name: 'Pull Up', aliases: ['Pull-up', 'Strict pull up'], appId: null, archived: false },
  ]);
  assert.equal(added, 1);
  assert.equal(l.length, n + 1);
  assert.ok(l.find(e => e.name === 'Pull Up').aliases.includes('Strict pull up'));
});

function workout(s, at, sets, exName = 'Bench Press (Barbell)') {
  const ex = s.exercises.find(e => e.name === exName);
  return { id: uid(), name: 'Upper', startedAt: at, endedAt: at + 50 * 60000,
    exercises: [{ id: uid(), exId: ex.id, sets: sets.map(([w, r, type = 'normal']) => newSet({ weight: w, reps: r, type, done: true })) }] };
}

test('donePayload: text in the Gym Log format with summary, PRs and linked exercises', () => {
  const s = fresh();
  const old = workout(s, Date.parse('2026-12-01T10:00:00'), [[80, 5]]);
  const w = workout(s, Date.parse('2026-12-08T10:00:00'), [[40, 10, 'warmup'], [90, 5]]);
  s.history.push(old, w);
  w.plannedNotionId = 'n9';
  const p = donePayload(w, s);
  assert.equal(p.notionId, 'n9');
  assert.equal(p.date, '2026-12-08');
  assert.equal(p.durationMin, 50);
  assert.equal(p.volume, 450);
  assert.match(p.text, /^Summary: 50 min · 450 kg volume · PRs: Bench Press \(Barbell\) 90 x 5\n/);
  assert.match(p.text, /### Bench Press \(Barbell\)\n\n- W 40 x 10\n- 90 x 5/);
  assert.deepEqual(p.exercises.map(e => e.name), ['Bench Press (Barbell)']);
  assert.deepEqual(workoutPRs(old, s.history, s.exercises), [], 'first session is not a PR');
});

test('backfill queues only the last 8 weeks, once', () => {
  const s = fresh();
  const now = Date.parse('2026-12-13T10:00:00');
  s.history.push(workout(s, now - 70 * 864e5, [[80, 5]]), workout(s, now - 10 * 864e5, [[80, 5]]), workout(s, now - 2 * 864e5, [[80, 5]]));
  assert.equal(backfill(s, now), 2);
  enqueue(s, s.history[2].id);
  assert.equal(s.sync.queue.length, 2, 'no duplicates');
  assert.equal(backfill(s, now), 0);
});
