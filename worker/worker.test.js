import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blocksToText, textToBlocks, matchExercise, exerciseFromPage } from './worker.js';
import { parseWorkout } from '../format/parse.js';

const t = s => [{ plain_text: s }];
const blk = (type, s) => ({ type, [type]: { rich_text: t(s) } });

test('Notion blocks turn into Gym Log text the app parser reads', () => {
  const text = blocksToText([
    blk('heading_3', 'Pull Up'), blk('paragraph', 'Superset A · Rest 2m · Note: cap at 8'), blk('bulleted_list_item', 'BW x 8 (x3)'),
    blk('heading_3', 'Dead Hang'), blk('bulleted_list_item', '65s'), { type: 'divider', divider: {} },
  ]);
  const p = parseWorkout(text);
  assert.deepEqual(p.errors, []);
  assert.equal(p.exercises[0].superset, 'A');
  assert.equal(p.exercises[0].sets.length, 3);
  assert.equal(p.exercises[1].sets[0].timeSec, 65);
});

test('text to blocks and back is lossless for the body format', () => {
  const body = 'Summary: 50 min · 450 kg volume\n\n### Bench Press (Barbell)\nRest 3m\n\n- W 40 x 10\n- 90 x 5 # paused\n';
  const blocks = textToBlocks(body);
  assert.deepEqual(blocks.map(b => b.type), ['paragraph', 'heading_3', 'paragraph', 'bulleted_list_item', 'bulleted_list_item']);
  const back = blocksToText(blocks.map(b => ({ type: b.type, [b.type]: { rich_text: b[b.type].rich_text.map(r => ({ plain_text: r.text.content })) } })));
  assert.deepEqual(parseWorkout(back), parseWorkout(body));
});

test('long lines are split into 2000-character runs', () => {
  const [b] = textToBlocks('x'.repeat(4500));
  assert.deepEqual(b.paragraph.rich_text.map(r => r.text.content.length), [2000, 2000, 500]);
});

test('exercise matching: App ID, then name, then alias, ignoring case', () => {
  const page = { id: 'p1', properties: { Name: { title: t('Seated Row (Machine)') }, Aliases: { rich_text: t('Seated row; Seated Row (Cable)') },
    'App ID': { rich_text: t('ex31') }, Type: { select: { name: 'Weight & reps' } }, Archived: { checkbox: false } } };
  const list = [exerciseFromPage(page)];
  assert.equal(list[0].aliases.length, 2);
  assert.equal(matchExercise(list, 'whatever', 'ex31').notionId, 'p1');
  assert.equal(matchExercise(list, 'seated row (cable)').notionId, 'p1');
  assert.equal(matchExercise(list, 'Lat Pulldown'), undefined);
});

// End-to-end through the Worker's fetch handler with a fake Notion.
import worker from './worker.js';
function fakeNotion() {
  const calls = [];
  const exercises = [{ id: 'ex-bench', properties: { Name: { title: t('Bench Press (Barbell)') }, Aliases: { rich_text: [] }, 'App ID': { rich_text: [] } } }];
  const pages = { planned1: { id: 'planned1', properties: { Status: { select: { name: 'Planned' } }, Title: { title: t('Upper') } } } };
  const blocks = { planned1: [{ id: 'b1', type: 'heading_3', heading_3: { rich_text: t('Bench Press (Barbell)') } }, { id: 'b2', type: 'bulleted_list_item', bulleted_list_item: { rich_text: t('80 x 5 (x3)') } }] };
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url); const body = init.body ? JSON.parse(init.body) : null;
    calls.push([init.method || 'GET', u.pathname, body]);
    let res = {};
    if (u.pathname.endsWith('/43540958ff0a81598c6fcbfb93e6e9ed/query')) res = { results: exercises, has_more: false };
    else if (u.pathname.endsWith('/43540958ff0a810abe0aefadc341ccb2/query'))
      res = { results: body.filter.select ? [{ ...pages.planned1, last_edited_time: 'T' }] : [], has_more: false };
    else if (u.pathname.match(/\/blocks\/(\w+)\/children/) && (init.method || 'GET') === 'GET') res = { results: blocks[u.pathname.split('/')[3]] || [], has_more: false };
    else if (u.pathname === '/v1/pages' && init.method === 'POST') { const id = 'new' + calls.length; res = { id, properties: body.properties }; if (body.parent.database_id.startsWith('43540958ff0a8159')) res.properties = { Name: body.properties.Name, Aliases: { rich_text: [] } }; }
    else if (u.pathname.startsWith('/v1/pages/') && (init.method || 'GET') === 'GET') res = pages[u.pathname.split('/')[3]];
    return new Response(JSON.stringify(res), { status: 200 });
  };
  return calls;
}
const env = { NOTION_TOKEN: 'secret', APP_KEY: 'pass' };
const req = (path, body, key = 'pass') => new Request('https://h.example' + path, { method: body ? 'POST' : 'GET', headers: { 'X-Key': key, Origin: 'https://tomsnowden1.github.io' }, body: body && JSON.stringify(body) });

test('helper refuses a wrong passcode', async () => {
  fakeNotion();
  const r = await worker.fetch(req('/planned', null, 'nope'), env);
  assert.equal(r.status, 401);
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), 'https://tomsnowden1.github.io');
});

test('helper returns Planned rows as text', async () => {
  fakeNotion();
  const j = await (await worker.fetch(req('/planned'), env)).json();
  assert.equal(j.planned[0].title, 'Upper');
  assert.equal(j.planned[0].text, '### Bench Press (Barbell)\n- 80 x 5 (x3)\n');
});

test('helper marks a planned row Done, keeps its Source, links exercises and creates unknown ones', async () => {
  const calls = fakeNotion();
  const r = await worker.fetch(req('/done', { id: 'w1', notionId: 'planned1', title: 'Upper', date: '2026-12-14', durationMin: 50, volume: 1200,
    text: '### Bench Press (Barbell)\n- 80 x 5\n\n### Zercher Squat (Barbell)\n- 60 x 5\n',
    exercises: [{ name: 'Bench Press (Barbell)', appId: 'ex25' }, { name: 'Zercher Squat (Barbell)', appId: 'x1', type: 'Weight & reps', equipment: 'Barbell', bodyPart: 'Legs' }] }), env);
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  assert.equal(j.notionId, 'planned1');
  assert.deepEqual(j.createdExercises, ['Zercher Squat (Barbell)']);
  const patch = calls.find(c => c[0] === 'PATCH' && c[1] === '/v1/pages/planned1')[2];
  assert.equal(patch.properties.Status.select.name, 'Done');
  assert.equal(patch.properties.Source, undefined);
  assert.equal(patch.properties.Exercises.relation.length, 2);
  assert.equal(calls.filter(c => c[0] === 'DELETE').length, 2, 'old body removed');
  const append = calls.find(c => c[0] === 'PATCH' && c[1] === '/v1/blocks/planned1/children')[2];
  assert.equal(append.children.length, 4);
});

test('helper creates a Done row with Source App when there is no planned row', async () => {
  const calls = fakeNotion();
  const j = await (await worker.fetch(req('/done', { id: 'w2', title: 'Extra', date: '2026-12-15', text: '### Bench Press (Barbell)\n- 80 x 5\n', exercises: [{ name: 'Bench Press (Barbell)' }] }), env)).json();
  assert.match(j.notionId, /^new/);
  const create = calls.find(c => c[0] === 'POST' && c[1] === '/v1/pages')[2];
  assert.equal(create.properties.Source.select.name, 'App');
  assert.match(create.properties['App data'].rich_text[0].text.content, /gymlog:w2/);
});
