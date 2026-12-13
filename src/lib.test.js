import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseWorkout } from '../format/parse.js';
import { templateFromText, instantiate, platesPerSide, toText, previousSets, findExercise, fmtSet, workoutVolume } from './lib.js';

const library = JSON.parse(readFileSync(new URL('../data/exercises.json', import.meta.url)));
const planned = JSON.parse(readFileSync(new URL('../data/planned/index.json', import.meta.url)));
const read = f => readFileSync(new URL('../data/planned/' + f, import.meta.url), 'utf8');

test('seed library has the 34 Notion exercises plus Strong ones and old cable-row name resolves', () => {
  assert.ok(library.length > 34);
  assert.equal(library[33].name, 'Leg Press (Machine)'); // first 34 are the Notion seeds, the rest come from Strong history
  assert.equal(findExercise(library, 'Seated Row (Cable)').name, 'Seated Row (Machine)');
  assert.equal(findExercise(library, 'standing shoulder press').name, 'Standing Shoulder Press (Dumbbell)');
});

for (const p of planned) {
  test(`planned "${p.title}" loads: no parse errors, every exercise matches the library`, () => {
    const t = templateFromText(read(p.file), library);
    assert.deepEqual(t.errors, []);
    assert.deepEqual(t.created.map(e => e.name), [], 'no unknown exercises');
    assert.ok(t.exercises.length >= 10);
    assert.ok(t.exercises.every(e => e.sets.length > 0));
  });
}

test('Community: sets, warm-ups, AMRAP, supersets and prefill', () => {
  const t = templateFromText(read('community.txt'), library);
  const bench = t.exercises[0];
  assert.deepEqual(bench.sets.map(s => s.type), ['warmup', 'warmup', 'warmup', 'normal', 'normal', 'normal']);
  assert.equal(bench.restSec, 180);
  const top = bench.sets[5];
  assert.deepEqual([top.weight, top.tMin, top.amrap], [90, 1, true]);
  assert.equal(t.exercises[1].sets.length, 3);
  assert.equal(t.exercises[1].superset, 'A');
  const w = instantiate(t.exercises);
  assert.equal(w[0].sets[3].reps, 5);        // 72.5 x 5 prefilled
  assert.equal(w[0].sets[5].reps, null);     // AMRAP left for you
  assert.equal(w[1].sets[0].reps, null);     // 8-10 range left blank
  assert.equal(w[1].sets.length, 3);
});

test('Calisthenics: bodyweight, timed holds and ranges', () => {
  const t = templateFromText(read('calisthenics.txt'), library);
  const hang = t.exercises.find(e => library.find(l => l.id === e.exId).name === 'Dead Hang');
  assert.deepEqual(hang.sets.map(s => s.timeSec), [65, 35]);
  const pull = t.exercises[1];
  assert.equal(pull.restSec, 120);
  assert.equal(pull.sets[0].weight, 0);
});

test('Condo: decimal kg and single-rep carries', () => {
  const t = templateFromText(read('condo.txt'), library);
  assert.equal(t.exercises.length, 10);
  assert.equal(t.exercises[4].sets[0].weight, 14.5);
  assert.equal(t.exercises[9].sets.length, 3);
});

test('unknown exercise is created, not dropped', () => {
  const t = templateFromText('### Zercher Squat (Barbell)\n- 60 x 5', library);
  assert.equal(t.created.length, 1);
  assert.equal(t.exercises[0].exId, t.created[0].id);
});

test('plan text round-trips through the parser', () => {
  const t = templateFromText(read('community.txt'), library);
  const text = toText({ exercises: t.exercises }, [...library], { plan: true });
  const again = parseWorkout(text);
  assert.deepEqual(again.errors, []);
  assert.equal(again.exercises.length, 11);
  assert.equal(again.exercises[0].sets[5].reps.amrap, true);
});

test('done text only includes ticked sets, and previous/volume work', () => {
  const t = templateFromText('### Bench Press (Barbell)\n- 80 x 5 (x3)', library);
  const ex = instantiate(t.exercises);
  ex[0].sets[0].done = true; ex[0].sets[1].done = true;
  const w = { endedAt: 1, exercises: ex };
  assert.equal(toText(w, library).match(/^- /gm).length, 2);
  assert.equal(workoutVolume(w, library), 800);
  const prev = previousSets([w], ex[0].exId);
  assert.equal(prev.length, 2);
  assert.equal(fmtSet(prev[0], 'Weight & reps'), '80×5');
});

test('plate calculator', () => {
  const plates = [25, 20, 15, 10, 5, 2.5, 1.25];
  assert.deepEqual(platesPerSide(100, 20, plates).perSide, [{ plate: 25, count: 1 }, { plate: 15, count: 1 }]);
  assert.deepEqual(platesPerSide(72.5, 20, plates).perSide, [{ plate: 25, count: 1 }, { plate: 1.25, count: 1 }]);
  assert.equal(platesPerSide(72.5, 20, plates).remainder, 0);
  assert.equal(platesPerSide(21, 20, plates).remainder, 1 - 0); // 0.5/side can't be made
  assert.ok(platesPerSide(10, 20, plates).error);
});

test('distance sets keep their distance and round-trip', () => {
  const t = templateFromText('### Run\n- 2km in 10:30', library);
  assert.equal(t.created[0].type, 'Distance');
  const s = t.exercises[0].sets[0];
  assert.deepEqual([s.distanceKm, s.timeSec], [2, 630]);
  const ex = instantiate(t.exercises); ex[0].sets[0].done = true;
  assert.match(toText({ exercises: ex }, t.created), /- 2km in 10:30/);
});

test('Strong spellings resolve to library exercises (incl. trailing spaces)', () => {
  for (const [strong, canon] of [['Shoulder Press (Standing)', 'Standing Shoulder Press (Dumbbell)'],
    ['Tricep Cable Pull Down (one arm) ', 'Tricep Pushdown (Cable)'], ['Seated Leg Press (Machine)', 'Leg Press (Machine)'],
    ['Calf Press on Seated Leg Press', 'Calf Press (Machine)'], ['Incline DB Curl', 'Incline Curl (Dumbbell)']])
    assert.equal(findExercise(library, strong)?.name, canon, strong);
  assert.equal(new Set(library.map(e => e.name.toLowerCase())).size, library.length, 'no duplicate names');
});
