// Gym Log sync helper: a Cloudflare Worker that sits between the app and Notion.
// It holds the Notion key (secret NOTION_TOKEN) so the app never sees it. The app proves
// itself with a passcode (secret APP_KEY) sent in the X-Key header.
//
//   GET  /planned    Planned rows from Workouts, with their body as Gym Log text
//   GET  /exercises  the Exercises library
//   POST /done       save a finished workout (updates its Planned row, or creates a Done row)
//
// One file, no dependencies, so it can be pasted straight into the Cloudflare dashboard.

const WORKOUTS_DB = '43540958ff0a810abe0aefadc341ccb2';
const EXERCISES_DB = '43540958ff0a81598c6fcbfb93e6e9ed';
const ALLOWED_ORIGINS = ['https://tomsnowden1.github.io', 'http://localhost:8080'];
const NOTION = 'https://api.notion.com/v1';

/* ---------- pure helpers (tested in worker/worker.test.js) ---------- */

const plain = rich => (rich || []).map(r => r.plain_text ?? r.text?.content ?? '').join('');
const norm = s => String(s).trim().toLowerCase().replace(/\s+/g, ' ');

// Notion blocks -> Gym Log body text.
export function blocksToText(blocks) {
  const out = [];
  for (const b of blocks) {
    const v = b[b.type] || {};
    if (b.type === 'heading_3' || b.type === 'heading_2' || b.type === 'heading_1') out.push('', `### ${plain(v.rich_text)}`);
    else if (b.type === 'bulleted_list_item' || b.type === 'numbered_list_item') out.push(`- ${plain(v.rich_text)}`);
    else if (b.type === 'paragraph' || b.type === 'code' || b.type === 'quote') out.push(...plain(v.rich_text).split('\n'));
  }
  return out.join('\n').trim() + '\n';
}

const rt = s => {
  // Notion caps one text run at 2000 characters.
  const parts = [];
  for (let i = 0; i < s.length; i += 2000) parts.push({ type: 'text', text: { content: s.slice(i, i + 2000) } });
  return parts;
};

// Gym Log body text -> Notion blocks (### heading_3, "- " bullets, anything else a paragraph).
export function textToBlocks(text) {
  const blocks = [];
  for (const raw of String(text).split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('### ')) blocks.push({ object: 'block', type: 'heading_3', heading_3: { rich_text: rt(line.slice(4)) } });
    else if (line.startsWith('- ')) blocks.push({ object: 'block', type: 'bulleted_list_item', bulleted_list_item: { rich_text: rt(line.slice(2)) } });
    else blocks.push({ object: 'block', type: 'paragraph', paragraph: { rich_text: rt(line) } });
  }
  return blocks;
}

export function exerciseFromPage(p) {
  const pr = p.properties || {};
  return {
    notionId: p.id,
    name: plain(pr.Name?.title),
    aliases: plain(pr.Aliases?.rich_text).split(';').map(s => s.trim()).filter(Boolean),
    equipment: pr.Equipment?.select?.name || '',
    type: pr.Type?.select?.name || '',
    bodyPart: pr['Body part']?.select?.name || '',
    notes: plain(pr.Notes?.rich_text),
    appId: plain(pr['App ID']?.rich_text) || null,
    archived: !!pr.Archived?.checkbox,
  };
}

export function matchExercise(list, name, appId) {
  if (appId) { const hit = list.find(e => e.appId === appId); if (hit) return hit; }
  const n = norm(name);
  return list.find(e => norm(e.name) === n) || list.find(e => e.aliases.some(a => norm(a) === n));
}

export function workoutFromPage(p, text) {
  const pr = p.properties || {};
  return {
    notionId: p.id,
    title: plain(pr.Title?.title),
    date: pr.Date?.date?.start?.slice(0, 10) || null,
    coach: plain(pr['Coach notes']?.rich_text),
    status: pr.Status?.select?.name || null,
    edited: p.last_edited_time,
    text,
  };
}

// Notion's Type options; the app calls the last one "Distance".
const notionType = t => t === 'Distance' ? 'Distance & time' : t;

/* ---------- Notion calls ---------- */

async function notion(env, path, method = 'GET', body) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(NOTION + path, {
      method,
      headers: { Authorization: `Bearer ${env.NOTION_TOKEN}`, 'Notion-Version': '2022-06-28', 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.status === 429 && attempt < 3) { await new Promise(s => setTimeout(s, 1000 * (attempt + 1))); continue; }
    const j = await r.json();
    if (!r.ok) throw new Error(`Notion ${r.status}: ${j.message || 'error'}`);
    return j;
  }
}

async function queryAll(env, db, filter) {
  const rows = [];
  let cursor;
  do {
    const j = await notion(env, `/databases/${db}/query`, 'POST', { filter, start_cursor: cursor, page_size: 100 });
    rows.push(...j.results);
    cursor = j.has_more ? j.next_cursor : undefined;
  } while (cursor);
  return rows;
}

async function children(env, id) {
  const out = [];
  let cursor;
  do {
    const j = await notion(env, `/blocks/${id}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ''}`);
    out.push(...j.results);
    cursor = j.has_more ? j.next_cursor : undefined;
  } while (cursor);
  return out;
}

async function replaceBody(env, pageId, text) {
  for (const b of await children(env, pageId)) {
    if (b.type === 'child_database' || b.type === 'child_page') continue;
    await notion(env, `/blocks/${b.id}`, 'DELETE');
  }
  const blocks = textToBlocks(text);
  for (let i = 0; i < blocks.length; i += 100) await notion(env, `/blocks/${pageId}/children`, 'PATCH', { children: blocks.slice(i, i + 100) });
}

const exercisesAll = async env => (await queryAll(env, EXERCISES_DB, undefined)).map(exerciseFromPage);

async function getPlanned(env) {
  const pages = await queryAll(env, WORKOUTS_DB, { property: 'Status', select: { equals: 'Planned' } });
  return Promise.all(pages.map(async p => workoutFromPage(p, blocksToText(await children(env, p.id)))));
}

// Save a finished workout. Body: { id, notionId?, title, date, durationMin, volume, text, source, exercises: [{name, appId, equipment, type, bodyPart}] }
async function saveDone(env, w) {
  if (!w || !w.id || !w.text) throw Object.assign(new Error('Missing workout'), { status: 400 });
  const lib = await exercisesAll(env);
  const rel = [];
  const createdExercises = [];
  for (const e of w.exercises || []) {
    let hit = matchExercise(lib, e.name, e.appId);
    if (!hit) {
      // Notion rule: every exercise must exist in Exercises before it is linked.
      const props = { Name: { title: rt(e.name) } };
      if (e.appId) props['App ID'] = { rich_text: rt(e.appId) };
      if (e.equipment) props.Equipment = { select: { name: e.equipment } };
      if (e.type) props.Type = { select: { name: notionType(e.type) } };
      if (e.bodyPart) props['Body part'] = { select: { name: e.bodyPart } };
      const page = await notion(env, '/pages', 'POST', { parent: { database_id: EXERCISES_DB }, properties: props });
      hit = exerciseFromPage(page);
      lib.push(hit);
      createdExercises.push(hit.name);
    }
    if (!rel.some(r => r.id === hit.notionId)) rel.push({ id: hit.notionId });
  }
  const tag = `gymlog:${w.id}`;
  let pageId = w.notionId || null;
  let wasPlanned = false;
  if (pageId) {
    // Make sure the row still exists (it may have been deleted in Notion).
    try { const p = await notion(env, `/pages/${pageId}`); if (p.archived || p.in_trash) pageId = null; else wasPlanned = p.properties?.Status?.select?.name === 'Planned'; }
    catch { pageId = null; }
  }
  if (!pageId) {
    // A retry after a lost reply: find the row by its tag instead of making a second one.
    const found = await queryAll(env, WORKOUTS_DB, { property: 'App data', rich_text: { contains: tag } });
    pageId = found[0]?.id || null;
  }
  const props = {
    Title: { title: rt(w.title || 'Workout') },
    Status: { select: { name: 'Done' } },
    'App data': { rich_text: rt(JSON.stringify({ app: tag, v: 1 })) },
    Exercises: { relation: rel },
  };
  if (w.date) props.Date = { date: { start: w.date } };
  if (w.durationMin != null) props['Duration (min)'] = { number: w.durationMin };
  if (w.volume != null) props['Volume (kg)'] = { number: w.volume };
  if (pageId) {
    // Source stays as whoever created the row (Claude for a planned session).
    await notion(env, `/pages/${pageId}`, 'PATCH', { properties: props });
  } else {
    props.Source = { select: { name: w.source === 'strong' ? 'Import' : 'App' } };
    pageId = (await notion(env, '/pages', 'POST', { parent: { database_id: WORKOUTS_DB }, properties: props })).id;
  }
  await replaceBody(env, pageId, w.text);
  return { notionId: pageId, wasPlanned, createdExercises };
}

/* ---------- HTTP ---------- */

function cors(req) {
  const o = req.headers.get('Origin');
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(o) ? o : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Key',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

export default {
  async fetch(req, env) {
    const h = cors(req);
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...h, 'Content-Type': 'application/json' } });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    if (!env.NOTION_TOKEN || !env.APP_KEY) return json({ error: 'Helper not set up: NOTION_TOKEN and APP_KEY are missing' }, 500);
    if (req.headers.get('X-Key') !== env.APP_KEY) return json({ error: 'Wrong passcode' }, 401);
    const path = new URL(req.url).pathname.replace(/\/+$/, '') || '/';
    try {
      if (req.method === 'GET' && path === '/') return json({ ok: true });
      if (req.method === 'GET' && path === '/planned') return json({ planned: await getPlanned(env) });
      if (req.method === 'GET' && path === '/exercises') return json({ exercises: await exercisesAll(env) });
      if (req.method === 'POST' && path === '/done') return json(await saveDone(env, await req.json()));
      return json({ error: 'Not found' }, 404);
    } catch (e) {
      return json({ error: e.message }, e.status || 502);
    }
  },
};
