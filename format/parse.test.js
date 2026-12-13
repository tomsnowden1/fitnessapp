import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWorkout } from './parse.js';

// Exactly what Notion returned for the Phase 1 test page (TEST · Upper A).
const planned = `### Bench Press (Barbell)

Rest 3m · Note: placeholder 5/3/1-style top set, last set AMRAP

- W 40 x 10
- W 60 x 5
- 75 x 5 @7
- 80 x 5 @8
- 85 x 5+

### Lat Pulldown (Cable)

Rest 90s · Superset A

- 55 x 10-12 (x3)

### Chest Dip

Rest 90s · Superset A

- BW x 8-10 (x3)

### Dead Hang

- 45s (x2)
`;

test('planned workout from Notion parses with no errors', () => {
  const w = parseWorkout(planned);
  assert.deepEqual(w.errors, []);
  assert.deepEqual(w.exercises.map(e => e.name),
    ['Bench Press (Barbell)', 'Lat Pulldown (Cable)', 'Chest Dip', 'Dead Hang']);
  const bench = w.exercises[0];
  assert.equal(bench.restSec, 180);
  assert.equal(bench.sets.length, 5);
  assert.equal(bench.sets[0].type, 'warmup');
  assert.deepEqual(bench.sets[3], { type: 'normal', weight: { kg: 80 }, reps: { min: 5, max: 5, amrap: false }, timeSec: null, distanceKm: null, rpe: 8, note: null });
  assert.equal(bench.sets[4].reps.amrap, true);
  assert.equal(w.exercises[1].sets.length, 3);
  assert.deepEqual(w.exercises[1].sets[0].reps, { min: 10, max: 12, amrap: false });
  assert.equal(w.exercises[1].superset, 'A');
  assert.deepEqual(w.exercises[2].sets[0].weight, { bodyweight: true, added: 0 });
  assert.equal(w.exercises[3].sets.length, 2);
  assert.equal(w.exercises[3].sets[0].timeSec, 45);
});

test('done workout with summary, assisted/weighted BW, notes, drop sets', () => {
  const w = parseWorkout(`Summary: 48 min · 6,210 kg volume · PRs: none
### Pull Up
- BW+10 x 5 # felt strong
- BW-20 x 10
- D 50 x 12
### Run
- 2km in 10:30
- 1:30`);
  assert.deepEqual(w.errors, []);
  assert.equal(w.summary, '48 min · 6,210 kg volume · PRs: none');
  assert.deepEqual(w.exercises[0].sets[0].weight, { bodyweight: true, added: 10 });
  assert.equal(w.exercises[0].sets[0].note, 'felt strong');
  assert.deepEqual(w.exercises[0].sets[1].weight, { bodyweight: true, added: -20 });
  assert.equal(w.exercises[0].sets[2].type, 'drop');
  assert.equal(w.exercises[1].sets[0].distanceKm, 2);
  assert.equal(w.exercises[1].sets[0].timeSec, 630);
  assert.equal(w.exercises[1].sets[1].timeSec, 90);
});

test('bad lines are reported, not silently dropped', () => {
  const w = parseWorkout(`### Bench Press (Barbell)
- 3 sets of 5 at 80kg`);
  assert.equal(w.errors.length, 1);
});
