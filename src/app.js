import { state, load, save, flush, seed, addPlanned, startWorkout, replaceAll } from './store.js';
import {
  uid, newSet, TYPES, fmtNum, fmtTime, fmtClock, parseTime, parseRepsText, fmtRepsPlan, fmtSet, previousSets,
  workoutVolume, toText, platesPerSide, findExercise,
} from './lib.js';
import { parseCsv, groupWorkouts, planMatches, buildHistory } from './strong.js';
import { personalRecords, weeklyVolume, exerciseSessions, e1rm, setRecords, sessionBest, metricValue } from './stats.js';
import { backupIfDue, saveBackup, listBackups, getBackup } from './backup.js';
import { syncNow, syncState, enqueue } from './sync.js';
import * as M from './motion.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = d => {
  const x = typeof d === 'string' ? new Date(d + 'T00:00:00') : new Date(d);
  return `${String(x.getDate()).padStart(2, '0')} ${MON[x.getMonth()]} ${x.getFullYear()}`;
};
const exById = id => state.exercises.find(e => e.id === id);
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const clone = o => JSON.parse(JSON.stringify(o));

/* ---------- the extra exercise catalogue: searchable, but only joins your list once you use one ---------- */
let catalog = [];
const catFor = q => !q ? [] : catalog.filter(c => !exById(c.id) && !findExercise(state.exercises, c.name) && (c.name + ' ' + c.aliases.join(' ')).toLowerCase().includes(q));
function adopt(id) { if (!exById(id)) { const c = catalog.find(x => x.id === id); if (!c) return null; state.exercises.push(clone(c)); save(); } return id; }

const ui = { replace: null, reorder: false, tab: 'workout', editing: null /* 'active' | 'template' */, draft: null, search: '', part: '', open: {}, histOpen: null, modalResolve: null, histLimit: 40, statWeeks: 12, statQ: '', statWeek: null };

/* ---------- small modal helpers ---------- */
function modal(html) {
  const m = $('#modal'), swap = M.cancelClose(m) || !m.hidden; // one sheet straight after another: fade, don't slide again
  m.innerHTML = `<div class="sheet-bg" data-act="m-cancel"></div><div class="sheet">${html}</div>`; m.classList.toggle('swap', swap); m.hidden = false;
}
function closeModal(v = null) {
  const m = $('#modal'), r = ui.modalResolve; ui.modalResolve = null; ui.replace = null;
  M.closeSheet(m, () => { m.hidden = true; m.innerHTML = ''; m.classList.remove('out', 'swap'); });
  r && r(v);
}
const modalShowing = () => !$('#modal').hidden && !$('#modal').classList.contains('out');
function ask(html) { return new Promise(res => { ui.modalResolve = res; modal(html); }); }
const askText = (title, value = '', ph = '') => ask(`<h3>${esc(title)}</h3><input id="m-text" class="txt" value="${esc(value)}" placeholder="${esc(ph)}" autofocus>
  <div class="row end"><button class="btn ghost" data-act="m-cancel">Cancel</button><button class="btn" data-act="m-text-ok">OK</button></div>`);
const choose = (title, opts) => ask(`<h3>${esc(title)}</h3>${opts.map((o, i) =>
  `<button class="opt ${o.danger ? 'danger' : ''}" data-act="m-pick" data-i="${i}">${esc(o.label)}</button>`).join('')}
  <button class="opt ghost" data-act="m-cancel">Cancel</button>`).then(i => i == null ? null : opts[i].value);
const confirmBox = (title, msg, ok = 'OK', danger = false) => ask(`<h3>${esc(title)}</h3><p>${esc(msg)}</p>
  <div class="row end"><button class="btn ghost" data-act="m-cancel">Cancel</button><button class="btn ${danger ? 'dangerbtn' : ''}" data-act="m-yes">${esc(ok)}</button></div>`).then(v => v === true);
let undoFn = null;
function toast(msg, undo = null) {
  const t = $('#toast'); t.textContent = undo ? `${msg} · Undo` : msg; undoFn = undo; t.classList.toggle('undo', !!undo); t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; undoFn = null; }, undo ? 4000 : 1800);
}
document.addEventListener('click', e => { if (e.target.id === 'toast' && undoFn) { const f = undoFn; undoFn = null; $('#toast').hidden = true; f(); } });

/* ---------- current editor target ---------- */
const cur = () => ui.editing === 'active' ? state.active : ui.draft;
const mode = () => ui.editing === 'active' ? 'workout' : 'template';

/* ---------- rendering ---------- */
let lastScreen = null;
function render() {
  const y = window.scrollY;
  const app = $('#app');
  if (ui.editing && cur()) app.innerHTML = renderEditor();
  else { ui.editing = null; app.innerHTML = renderTab() + renderNav(); }
  // Screen changed: the workout screen slides up, tabs fade across.
  const screen = ui.editing ? 'ed' : 'tab:' + ui.tab;
  if (lastScreen && screen !== lastScreen) {
    M.after('#app main', screen === 'ed' ? 'fx-up' : 'fx-fade');
    if (lastScreen === 'ed') M.after('.resume', 'fx-rise');
    else if (screen !== 'ed') M.after('nav .on span', 'fx-pop');
  }
  lastScreen = screen;
  window.scrollTo(0, y);
  M.apply();
  tick();
  syncWake();
}

function renderNav() {
  const tabs = [['workout', '🏋️', 'Workout'], ['history', '🕘', 'History'], ['exercises', '📚', 'Exercises'], ['stats', '📈', 'Stats'], ['settings', '⚙️', 'Settings']];
  const bar = state.active ? `<div class="resume" data-act="resume"><span>Workout in progress · <b id="clock2"></b></span><span>Resume ›</span></div>` : '';
  return bar + `<nav>${tabs.map(([k, i, l]) => `<button class="${ui.tab === k ? 'on' : ''}" data-act="tab" data-tab="${k}"><span>${i}</span>${l}</button>`).join('')}</nav>`;
}

function renderTab() {
  return { workout: tabWorkout, history: tabHistory, exercises: tabExercises, stats: tabStats, settings: tabSettings }[ui.tab]();
}

/* Workout tab: start, planned, folders/templates */
function tabWorkout() {
  const planned = state.templates.filter(t => t.planned && !t.planned.doneWorkoutId).sort((a, b) => a.planned.date.localeCompare(b.planned.date));
  const plain = state.templates.filter(t => !t.planned);
  const tplCard = t => `<div class="card tpl">
      <div class="grow" data-act="tpl-menu" data-id="${t.id}">
        <b>${esc(t.name)}</b>${t.planned ? `<span class="pill">${fmtDate(t.planned.date)}</span>` : ''}
        <div class="sub">${t.exercises.length} exercises · ${esc(t.exercises.slice(0, 3).map(e => exById(e.exId)?.name.replace(/ \(.*\)/, '')).join(', '))}…</div>
      </div>
      <button class="btn small" data-act="tpl-start" data-id="${t.id}">Start</button>
      <button class="icon" data-act="tpl-menu" data-id="${t.id}">⋯</button></div>`;
  const folderBlock = (f) => {
    const items = plain.filter(t => t.folderId === (f ? f.id : null));
    if (!f && !items.length) return '';
    const open = f ? ui.open[f.id] !== false : true;
    return `<div class="folder">${f ? `<div class="fhead"><button class="link" data-act="folder-toggle" data-id="${f.id}">${open ? '▾' : '▸'} ${esc(f.name)} <small>(${items.length})</small></button><button class="icon" data-act="folder-menu" data-id="${f.id}">⋯</button></div>` : ''}${open ? items.map(tplCard).join('') || '<div class="sub pad">Empty folder</div>' : ''}</div>`;
  };
  return `<header><h1>Workout</h1>${state.settings.syncKey ? '<button class="btn small ghost" data-act="sync-now">↻ Sync now</button>' : ''}</header><main>
    <button class="btn big" data-act="start-empty">＋ Start empty workout</button>
    ${planned.length ? `<h2>Planned</h2>${planned.map(tplCard).join('')}` : ''}
    <div class="row between"><h2>Templates</h2><span><button class="btn small ghost" data-act="folder-new">＋ Folder</button> <button class="btn small ghost" data-act="tpl-new">＋ Template</button></span></div>
    ${folderBlock(null)}${state.folders.map(folderBlock).join('')}
    ${!plain.length && !state.folders.length ? '<div class="sub pad">No templates yet. Finish a workout and save it as one, or tap ＋ Template.</div>' : ''}
  </main>`;
}

/* History */
function tabHistory() {
  const all = [...state.history].sort((a, b) => b.endedAt - a.endedAt);
  const list = all.slice(0, ui.histLimit);
  const more = all.length > list.length ? `<button class="btn big ghost" data-act="hist-more">Show more (${all.length - list.length} older)</button>` : '';
  return `<header><h1>History</h1></header><main>${list.map(w => {
    const open = ui.histOpen === w.id;
    return `<div class="card col"><div class="row between" data-act="hist-toggle" data-id="${w.id}">
      <div><b>${esc(w.name)}</b>${w.source === 'strong' ? '<span class="pill">Strong</span>' : ''}<div class="sub">${fmtDate(w.startedAt)} · ${Math.max(1, Math.round((w.endedAt - w.startedAt) / 60000))} min · ${workoutVolume(w, state.exercises).toLocaleString('en-AU')} kg</div></div><span>${open ? '▾' : '▸'}</span></div>
      ${open ? `<div class="hist">${w.exercises.map(e => `<div><b>${esc(exById(e.exId)?.name)}</b><div class="sub">${e.sets.filter(s => s.done).map(s => `${{ warmup: 'W ', drop: 'D ', failure: 'F ' }[s.type] || ''}${fmtSet(s, exById(e.exId)?.type)}`).join(' · ')}</div></div>`).join('')}
      <div class="row"><button class="btn small ghost" data-act="hist-copy" data-id="${w.id}">Copy as text</button><button class="btn small ghost" data-act="hist-template" data-id="${w.id}">Save as template</button><button class="btn small ghost" data-act="hist-again" data-id="${w.id}">Repeat</button><button class="btn small dangerbtn" data-act="hist-del" data-id="${w.id}">Delete</button></div></div>` : ''}</div>`;
  }).join('') || '<div class="sub pad">No workouts yet. Finish one and it shows up here.</div>'}${more}</main>`;
}

/* Exercise library */
function tabExercises() {
  const parts = [...new Set([...state.exercises, ...catalog].map(e => e.bodyPart).filter(Boolean))].sort();
  const q = ui.search.toLowerCase();
  const list = state.exercises.filter(e => (!q || (e.name + ' ' + e.aliases.join(' ')).toLowerCase().includes(q)) && (!ui.part || e.bodyPart === ui.part))
    .sort((a, b) => a.name.localeCompare(b.name));
  const more = catFor(q).filter(c => !ui.part || c.bodyPart === ui.part).sort((a, b) => a.name.localeCompare(b.name));
  return `<header><h1>Exercises</h1><button class="btn small" data-act="ex-new">＋ New</button></header><main>
    <input class="txt" id="ex-search" placeholder="Search ${state.exercises.length} exercises" value="${esc(ui.search)}">
    <div class="chips"><button class="chip ${!ui.part ? 'on' : ''}" data-act="part" data-p="">All</button>${parts.map(p => `<button class="chip ${ui.part === p ? 'on' : ''}" data-act="part" data-p="${esc(p)}">${esc(p)}</button>`).join('')}</div>
    ${list.map(e => `<div class="card" data-act="ex-detail" data-id="${e.id}"><div class="grow"><b>${esc(e.name)}</b>${e.archived ? ' <span class="pill">archived</span>' : ''}<div class="sub">${esc([e.bodyPart, e.equipment, e.type].filter(Boolean).join(' · '))}</div></div><span>›</span></div>`).join('')}
    ${more.length ? `<h2>More exercises</h2>${more.map(c => `<div class="card" data-act="cat-add" data-id="${c.id}"><div class="grow"><b>${esc(c.name)}</b><div class="sub">${esc([c.bodyPart, c.equipment, c.type].filter(Boolean).join(' · '))}</div></div><span class="pill">＋ Add</span></div>`).join('')}` : ''}</main>`;
}

/* Settings */
function tabSettings() {
  return `<header><h1>Settings</h1></header><main>
    <div class="card col"><b>Plate calculator</b>
      <label>Bar weight (kg)<input class="txt" id="set-bar" inputmode="decimal" value="${state.settings.bar}"></label>
      <label>Plates you have, kg per plate<input class="txt" id="set-plates" value="${state.settings.plates.join(', ')}"></label></div>
    <div class="card col"><b>Notion sync</b><div class="sub">${syncStatus()}</div>
      <label>Passcode<input class="txt" id="set-synckey" type="password" autocomplete="off" value="${esc(state.settings.syncKey || '')}" placeholder="From the sync set-up"></label>
      <button class="btn" data-act="sync-now">Sync now</button></div>
    <div class="card col"><b>Import a workout from text</b><div class="sub">Not needed once sync is on. Paste a Planned workout body from Notion (the ### Exercise format). It becomes a Planned workout.</div>
      <button class="btn" data-act="import-text">Paste workout text</button></div>
    <div class="card col"><b>Import Strong history</b><div class="sub">In Strong: Profile > Settings > Export Strong data, then pick the CSV file here. kg only. Safe to run again with a newer export: workouts already imported are skipped.</div>
      <button class="btn" data-act="strong-pick">Choose Strong CSV</button>
      <input type="file" id="strong-file" accept=".csv,text/csv,text/comma-separated-values" hidden></div>
    <div class="card col"><b>Backup</b><div class="sub">Your data lives only on this phone. Save a backup file now and then.</div>
      <div class="row"><button class="btn" data-act="export">Save backup</button><button class="btn ghost" data-act="import-file">Restore backup</button></div>
      <input type="file" id="file" accept="application/json" hidden></div>
    <div class="card col"><b>Automatic backups</b><div class="sub">Once a week the app saves a copy inside this phone and keeps the last 4. They survive "Erase everything", but not deleting the app, so still use Save backup above now and then.</div>
      <div id="bk-list" class="sub">Checking…</div><button class="btn ghost" data-act="bk-now">Back up now</button></div>
    <div class="card col"><b>Storage</b><div class="sub" id="persist">Checking…</div><button class="btn ghost" data-act="persist">Ask the phone to keep my data</button></div>
    <div class="card col"><b>Danger zone</b><button class="btn dangerbtn" data-act="reset">Erase everything on this phone</button></div>
    <div class="sub pad">Gym Log · Phase 4 · kg only</div></main>`;
}

/* ---------- workout / template editor ---------- */
function renderEditor() {
  const w = cur(), m = mode();
  const head = m === 'workout'
    ? `<button class="link danger" data-act="ed-cancel">Cancel</button><div class="clock"><span id="clock"></span></div><button class="btn small" data-act="ed-finish">Finish</button>`
    : `<button class="link" data-act="ed-cancel">Cancel</button><div class="clock">Template</div><button class="btn small" data-act="ed-save">Save</button>`;
  return `<header class="edhead">${head}</header><main class="editor ${ui.reorder ? 'reorder' : ''}">
    ${ui.reorder ? '<div class="rbar"><span>Hold and drag an exercise to reorder</span><button class="btn small" data-act="reorder-done">Done</button></div>' : ''}
    <input class="title" data-f="wname" value="${esc(w.name)}" placeholder="Name">
    ${m === 'workout' ? `<div class="wstat"><span>⏱ <b id="clock3"></b></span><span><b>${workoutVolume(w, state.exercises).toLocaleString('en-AU')}</b> kg</span><span><b>${w.exercises.flatMap(e => e.sets).filter(x => x.done).length}</b> sets</span></div>` : ''}
    ${w.planned ? `<div class="sub">Planned ${fmtDate(w.planned.date)}${w.planned.coach ? ' · ' + esc(w.planned.coach) : ''}</div>` : ''}
    ${w.exercises.map((e, i) => exCard(w, e, i, m)).join('')}
    <button class="btn big ghost" data-act="ex-add">＋ Add exercise</button>
    <div class="spacer"></div></main>`;
}

function exCard(w, e, i, m) {
  const lib = exById(e.exId) || { name: 'Unknown', type: 'Weight & reps' };
  const type = lib.type;
  const prev = m === 'workout' ? previousSets(state.history, e.exId) : [];
  const hue = e.superset ? (e.superset.charCodeAt(0) - 65) * 67 + 190 : 0;
  const cols = type === 'Time' ? 'time' : type === 'Distance' ? 'dist' : 'wr';
  let normalN = 0;
  const recs = m === 'workout' ? setRecords(state.history, lib, e.sets) : new Map();
  const lastNote = m === 'workout' && !e.note ? lastNoteFor(e.exId) : null;
  const rows = e.sets.map((s, j) => {
    const label = { warmup: 'W', drop: 'D', failure: 'F' }[s.type] || String(++normalN);
    const p = prev[j];
    const prevTxt = p ? fmtSet(p, type) : '–';
    const wPh = p?.weight != null ? fmtNum(p.weight) : (s.weight != null ? '' : '');
    const repPh = s.tMin != null ? fmtRepsPlan(s) : (p?.reps ?? '');
    let cells;
    if (type === 'Distance') {
      cells = `<input class="in" data-f="distanceKm" data-s="${s.id}" inputmode="decimal" value="${fmtNum(s.distanceKm)}" placeholder="${p ? fmtNum(p.distanceKm) : 'km'}">
        <input class="in" data-f="dtime" data-s="${s.id}" inputmode="numeric" value="${fmtClock(s.timeSec)}" placeholder="${p ? fmtClock(p.timeSec) : 'm:ss'}">`;
    } else if (type === 'Time') {
      cells = `<input class="in" data-f="timeSec" data-s="${s.id}" inputmode="numeric" value="${s.timeSec != null ? fmtTime(s.timeSec) : ''}" placeholder="${p ? fmtTime(p.timeSec) : 's or m:ss'}">`;
    } else {
      const repVal = m === 'template' ? fmtRepsPlan(s) : (s.reps ?? '');
      cells = `<input class="in" data-f="weight" data-s="${s.id}" inputmode="decimal" value="${fmtNum(s.weight)}" placeholder="${type === 'Bodyweight' ? 'BW' : wPh}">
        <input class="in" data-f="reps" data-s="${s.id}" ${m === 'template' ? 'inputmode="text"' : 'inputmode="numeric"'} value="${repVal}" placeholder="${repPh}">`;
    }
    return `<div class="set ${cols} ${m} ${s.done ? 'done' : ''}" data-e="${e.id}" data-s="${s.id}">
      <button class="setno t-${s.type}" data-act="set-type" data-e="${e.id}" data-s="${s.id}">${label}</button>
      ${m === 'workout' ? `<button class="prev" data-act="use-prev" data-e="${e.id}" data-s="${s.id}" data-j="${j}">${esc(prevTxt)}</button>` : ''}
      ${cells}
      ${m === 'workout' ? `<button class="chk" data-act="set-done" data-e="${e.id}" data-s="${s.id}">✓</button>` : `<button class="icon" data-act="set-del" data-e="${e.id}" data-s="${s.id}">✕</button>`}
    </div>${s.done && recs.has(s.id) ? prLine(s, recs.get(s.id)) : ''}`;
  }).join('');
  const heads = type === 'Distance' ? ['SET', m === 'workout' ? 'PREVIOUS' : null, 'KM', 'TIME'] : type === 'Time' ? ['SET', m === 'workout' ? 'PREVIOUS' : null, 'TIME'] : ['SET', m === 'workout' ? 'PREVIOUS' : null, type === 'Bodyweight' ? '+KG' : 'KG', 'REPS'];
  return `<section class="ex" style="${e.superset ? `--ss:hsl(${hue} 80% 60%)` : ''}" data-ex="${e.id}">
    <div class="exhead"><div class="grow"><b class="exname">${esc(lib.name)}</b>${e.superset ? `<span class="ss">Superset ${e.superset}</span>` : ''}${e.restSec ? `<span class="pill">rest ${fmtTime(e.restSec)}</span>` : ''}</div>
      <button class="icon" data-act="ex-menu" data-e="${e.id}">⋯</button></div>
    ${e.note ? `<div class="note" data-act="ex-note" data-e="${e.id}">${esc(e.note)}</div>` : lastNote ? `<div class="note faint" data-act="ex-note" data-e="${e.id}">Last time: ${esc(lastNote)}</div>` : ''}
    <div class="set head ${cols} ${m}">${heads.filter(Boolean).map(h => `<span>${h}</span>`).join('')}<span></span></div>
    ${rows}
    <button class="addset" data-act="set-add" data-e="${e.id}">＋ Add set</button></section>`;
}

function tick() {
  const w = state.active;
  if (!w) return;
  const s = Math.max(0, Math.floor((Date.now() - w.startedAt) / 1000));
  const t = `${Math.floor(s / 3600) ? Math.floor(s / 3600) + ':' : ''}${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  const a = $('#clock'), b = $('#clock2'), c = $('#clock3');
  if (c) c.textContent = t;
  if (a) a.textContent = t;
  if (b) b.textContent = t;
}
setInterval(tick, 1000);

/* ---------- editor actions ---------- */
const findEx = id => cur().exercises.find(e => e.id === id);
const findSet = (e, sid) => e.sets.find(s => s.id === sid);

async function exMenu(eid) {
  const w = cur(), i = w.exercises.findIndex(e => e.id === eid), e = w.exercises[i];
  const lib = exById(e.exId);
  const opts = [
    { label: '🧮 Plate calculator', value: 'plates' },
    { label: '📈 History & records', value: 'detail' },
    { label: '🔄 Replace exercise', value: 'replace' },
    { label: '📝 Edit note', value: 'note' },
    { label: '⏱ Set rest hint', value: 'rest' },
    { label: '↕ Reorder exercises', value: 'reorder' },
  ];
  if (i > 0) opts.push({ label: e.superset && w.exercises[i - 1].superset === e.superset ? '🔗 Remove from superset' : '🔗 Superset with the one above', value: 'ss' });
  else if (e.superset) opts.push({ label: '🔗 Remove from superset', value: 'ss' });
  if (i > 0) opts.push({ label: '⬆ Move up', value: 'up' });
  if (i < w.exercises.length - 1) opts.push({ label: '⬇ Move down', value: 'down' });
  opts.push({ label: '🗑 Remove exercise', value: 'del', danger: true });
  const v = await choose(lib?.name || 'Exercise', opts);
  if (!v) return;
  if (v === 'plates') { plateCalc(e); return; }
  if (v === 'detail') { exerciseStats(e.exId); return; }
  if (v === 'replace') { addExercises(e.id); return; }
  if (v === 'reorder') { ui.reorder = true; M.after('.rbar', 'fx-in'); render(); return; }
  if (v === 'note') { await editNote(e); }
  if (v === 'rest') { const n = await askText('Rest hint (e.g. 90s, 2m). No timer, just a reminder.', e.restSec ? fmtTime(e.restSec) : ''); if (n !== null) { const t = /m$/.test(n.trim()) ? parseFloat(n) * 60 : parseTime(n); e.restSec = t || null; } }
  if (v === 'up' || v === 'down') { M.flipNext(); const j = v === 'up' ? i - 1 : i + 1;[w.exercises[i], w.exercises[j]] = [w.exercises[j], w.exercises[i]]; }
  if (v === 'ss') {
    const prev = w.exercises[i - 1];
    if (e.superset && prev && prev.superset === e.superset || (!prev && e.superset)) e.superset = null;
    else { const used = new Set(w.exercises.map(x => x.superset).filter(Boolean)); const L = prev.superset || [...'ABCDEFGHIJ'].find(c => !used.has(c)); prev.superset = L; e.superset = L; }
    for (const L of new Set(w.exercises.map(x => x.superset).filter(Boolean))) if (w.exercises.filter(x => x.superset === L).length < 2) w.exercises.forEach(x => { if (x.superset === L) x.superset = null; });
  }
  if (v === 'del') { if (!await confirmBox('Remove exercise?', `${lib?.name} and its sets will be removed.`, 'Remove', true)) return; await M.collapse($(`.ex[data-ex="${e.id}"]`)); w.exercises.splice(w.exercises.indexOf(e), 1); }
  save(); render();
}

function plateCalc(e) {
  const w = cur();
  const last = [...e.sets].reverse().find(s => s.weight);
  const t = last?.weight || 60;
  modal(`<h3>Plate calculator</h3><label>Target weight (kg)<input class="txt" id="pc-target" inputmode="decimal" value="${t}"></label>
    <div id="pc-out"></div><div class="sub">Bar ${state.settings.bar} kg · plates ${state.settings.plates.join(', ')} (change in Settings)</div>
    <div class="row end"><button class="btn" data-act="m-cancel">Done</button></div>`);
  const upd = () => {
    const r = platesPerSide(parseFloat($('#pc-target').value) || 0, state.settings.bar, state.settings.plates);
    $('#pc-out').innerHTML = r.error ? `<p class="warn">${r.error}</p>` :
      `<p class="big">Each side: <b>${r.perSide.map(p => `${p.count}×${p.plate}`).join(' + ') || 'just the bar'}</b></p>${r.remainder ? `<p class="warn">Closest you can make is ${fmtNum(parseFloat($('#pc-target').value) - r.remainder)} kg (${r.remainder} kg short).</p>` : ''}`;
  };
  $('#pc-target').addEventListener('input', upd); upd();
}

function addExercises(replaceEid = null) {
  const draw = () => {
    const q = ($('#pick-q')?.value || '').toLowerCase();
    const row = (x, extra = '') => `<button class="opt" data-act="pick-ex" data-id="${x.id}">${esc(x.name)}<small>${esc(extra || x.bodyPart || '')}</small></button>`;
    const mine = state.exercises.filter(x => !x.archived && (!q || (x.name + ' ' + x.aliases.join(' ')).toLowerCase().includes(q)))
      .sort((a, b) => a.name.localeCompare(b.name));
    const more = catFor(q).sort((a, b) => a.name.localeCompare(b.name));
    $('#pick-list').innerHTML = mine.map(x => row(x)).join('') + more.map(x => row(x, `${x.bodyPart} · new`)).join('') || '<div class="sub">No match</div>';
  };
  modal(`<h3>${replaceEid ? 'Replace with…' : 'Add exercise'}</h3><input class="txt" id="pick-q" placeholder="Search ${state.exercises.length + catalog.length} exercises" autofocus><div id="pick-list" class="picklist"></div>
    <div class="row between"><button class="btn ghost" data-act="pick-new">＋ New exercise</button><button class="btn" data-act="m-cancel">${replaceEid ? 'Cancel' : 'Done'}</button></div>`);
  ui.replace = replaceEid;
  $('#pick-q').addEventListener('input', draw); draw();
}
async function replaceExercise(eid, exId) {
  const w = cur(), e = findEx(eid);
  if (!e || e.exId === exId) { closeModal(); return; }
  if (e.sets.some(s => s.done || s.weight != null || s.reps != null || s.timeSec != null || s.distanceKm != null)) { closeModal(); if (!await confirmBox('Replace exercise?', 'The numbers you have entered for this exercise will be cleared.', 'Replace')) return; }
  e.exId = exId;
  e.sets = e.sets.map(s => newSet({ type: s.type, tMin: s.tMin, tMax: s.tMax, amrap: s.amrap }));
  closeModal(); save(); M.after(`.ex[data-ex="${e.id}"]`, 'fx-in'); toast(`Now ${exById(exId).name}`);
}
async function editNote(e) { const n = await askText('Note', e.note || ''); if (n !== null) { e.note = n.trim() || null; save(); } }
const lastNoteFor = exId => { for (const w of [...state.history].sort((a, b) => b.endedAt - a.endedAt)) { const e = w.exercises.find(x => x.exId === exId && x.note); if (e) return e.note; } return null; };

function pushExercise(exId) {
  const lib = exById(exId), w = cur();
  const s = newSet({ type: 'normal' });
  const id = uid();
  w.exercises.push({ id, exId, restSec: null, superset: null, note: null, sets: [s] });
  M.after(`.ex[data-ex="${id}"]`, 'fx-in');
  save(); render(); toast(`Added ${lib.name}`);
}

function exerciseForm(ex) {
  const isNew = !ex;
  ex = ex || { id: uid(), name: '', aliases: [], bodyPart: '', equipment: '', type: 'Weight & reps', notes: '' };
  return ask(`<h3>${isNew ? 'New exercise' : 'Edit exercise'}</h3>
    <label>Name<input class="txt" id="f-name" value="${esc(ex.name)}" placeholder="Bench Press (Barbell)"></label>
    <label>Also known as (separate with ;)<input class="txt" id="f-alias" value="${esc(ex.aliases.join('; '))}"></label>
    <div class="two"><label>Body part<input class="txt" id="f-part" value="${esc(ex.bodyPart)}"></label><label>Equipment<input class="txt" id="f-eq" value="${esc(ex.equipment)}"></label></div>
    <label>Type<select class="txt" id="f-type">${TYPES.map(t => `<option ${t === ex.type ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
    <label>Notes<textarea class="txt" id="f-notes" rows="2">${esc(ex.notes)}</textarea></label>
    <div class="row between">${isNew ? '<span></span>' : `<span><button class="btn small ghost" data-act="f-archive">${ex.archived ? 'Unarchive' : 'Archive'}</button> <button class="btn small dangerbtn" data-act="f-del">Delete</button></span>`}
    <span><button class="btn ghost" data-act="m-cancel">Cancel</button> <button class="btn" data-act="f-save">Save</button></span></div>`)
    .then(r => {
      if (!r) return null;
      if (r.del) {
        const used = state.templates.some(t => t.exercises.some(e => e.exId === ex.id)) || state.history.some(h => h.exercises.some(e => e.exId === ex.id));
        if (used) { toast('In use. Archive it instead.'); return null; }
        state.exercises = state.exercises.filter(x => x.id !== ex.id); save(); return 'deleted';
      }
      if (r.archive) ex.archived = !ex.archived;
      else {
        const name = r.name.trim();
        if (!name) { toast('Needs a name'); return null; }
        const clash = findExercise(state.exercises.filter(x => x.id !== ex.id), name);
        if (clash) { toast(`"${clash.name}" already exists`); return null; }
        Object.assign(ex, { name, aliases: r.alias.split(';').map(s => s.trim()).filter(Boolean), bodyPart: r.part.trim(), equipment: r.eq.trim(), type: r.type, notes: r.notes.trim() });
      }
      if (isNew) state.exercises.push(ex);
      save(); return ex;
    });
}
const formVals = () => ({ name: $('#f-name').value, alias: $('#f-alias').value, part: $('#f-part').value, eq: $('#f-eq').value, type: $('#f-type').value, notes: $('#f-notes').value });

/* finishing */
async function finish() {
  const w = state.active;
  const open = w.exercises.flatMap(e => e.sets).filter(s => !s.done).length;
  const doneCount = w.exercises.flatMap(e => e.sets).filter(s => s.done).length;
  if (!doneCount) { toast('Tick at least one set first'); return; }
  if (open) {
    const c = await choose(`${open} set${open > 1 ? 's' : ''} not ticked`, [
      { label: `Finish and discard the ${open} unticked`, value: 'drop' },
      { label: 'Keep going', value: null }]);
    if (c !== 'drop') return;
  }
  w.exercises.forEach(e => e.sets = e.sets.filter(s => s.done));
  w.exercises = w.exercises.filter(e => e.sets.length);
  w.endedAt = Date.now();
  state.history.push(w);
  const tpl = state.templates.find(t => t.id === w.templateId);
  if (tpl?.planned) { tpl.planned.doneWorkoutId = w.id; if (tpl.planned.notionId) w.plannedNotionId = tpl.planned.notionId; }
  enqueue(state, w.id);
  state.active = null; ui.editing = null; ui.tab = 'history'; ui.histOpen = w.id;
  flush(); render();
  summary(w);
  navigator.storage?.persist?.();
  setTimeout(() => runSync(false), 2000);
}

/* what you just did: time, volume, sets and any new records */
function summary(w) {
  const prior = state.history.filter(h => h.id !== w.id);
  const prs = [];
  for (const e of w.exercises) {
    const ex = exById(e.exId); if (!ex) continue;
    const recs = setRecords(prior.filter(h => h.startedAt < w.startedAt), ex, e.sets);
    const best = {};
    for (const s of e.sets) for (const k of recs.get(s.id) || []) if (!best[k] || metricValue(k, s) > metricValue(k, best[k])) best[k] = s;
    for (const [k, s] of Object.entries(best)) prs.push({ name: ex.name, k, s });
  }
  const mins = Math.max(1, Math.round((w.endedAt - w.startedAt) / 60000));
  const sets = w.exercises.reduce((n, e) => n + e.sets.length, 0);
  modal(`<h3>Workout saved</h3><div class="sumgrid"><div><b>${mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins} min`}</b><span>Time</span></div>
    <div><b>${workoutVolume(w, state.exercises).toLocaleString('en-AU')}</b><span>Volume (kg)</span></div><div><b>${sets}</b><span>Sets</span></div></div>
    ${prs.length ? `<h2>New records</h2>${[...new Set(prs.map(p => p.name))].map(n => `<div class="prrow prbadge"><span>🏆</span><div><b>${esc(n)}</b>${prs.filter(p => p.name === n).map(p => `<div class="sub">${PR_LABEL[p.k]}: ${esc(prValue(p.k, { value: metricValue(p.k, p.s), set: p.s }))}</div>`).join('')}</div></div>`).join('')}` : '<p class="sub">No new records this time. Consistency is the win.</p>'}
    <div class="row end"><button class="btn" data-act="m-cancel">Done</button></div>`);
  M.after('.prbadge span', 'fx-pop');
}
function prLine(s, kinds) {
  const k = kinds[0];
  return `<div class="prline" data-s="${s.id}">🏆 <b>PR</b> ${PR_LABEL[k]} ${esc(prValue(k, { value: metricValue(k, s), set: s }))}</div>`;
}

/* keep the screen on while a workout is open */
let wake = null, wakeBusy = false;
async function syncWake() {
  if (!navigator.wakeLock || wakeBusy) return;
  const want = ui.editing === 'active' && !document.hidden;
  wakeBusy = true;
  try {
    if (want && !wake) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); }
    else if (!want && wake) { const w = wake; wake = null; await w.release(); }
  } catch { wake = null; }
  wakeBusy = false;
}
document.addEventListener('visibilitychange', syncWake);

/* ---------- click routing ---------- */
const H = {
  tab: el => { ui.tab = el.dataset.tab; },
  resume: () => { ui.editing = 'active'; },
  'start-empty': async () => {
    if (state.active && !await confirmBox('Workout already running', 'Resume it, or discard it and start a new one?', 'Resume')) { return; }
    if (!state.active) startWorkout(null);
    ui.editing = 'active';
  },
  'tpl-start': async el => {
    if (state.active) { if (!await confirmBox('A workout is already running', 'Resume it instead? Finish or cancel it first to start another.', 'Resume')) return; ui.editing = 'active'; return; }
    startWorkout(state.templates.find(t => t.id === el.dataset.id)); ui.editing = 'active';
  },
  'tpl-new': async () => { const n = await askText('Template name'); if (!n) return; ui.draft = { id: uid(), name: n.trim(), folderId: null, exercises: [], isNew: true }; ui.editing = 'template'; },
  'tpl-menu': async el => {
    const t = state.templates.find(x => x.id === el.dataset.id);
    const v = await choose(t.name, [{ label: 'Start workout', value: 'start' }, { label: 'Edit', value: 'edit' }, { label: 'Rename', value: 'rename' }, { label: 'Move to folder', value: 'move' }, { label: 'Duplicate', value: 'dup' }, { label: 'Delete', value: 'del', danger: true }]);
    if (v === 'start') return H['tpl-start'](el);
    if (v === 'edit') { ui.draft = clone(t); ui.editing = 'template'; }
    if (v === 'rename') { const n = await askText('Name', t.name); if (n) t.name = n.trim(); }
    if (v === 'move') {
      const f = await choose('Move to', [{ label: 'No folder', value: '' }, ...state.folders.map(f => ({ label: f.name, value: f.id }))]);
      if (f !== null) t.folderId = f || null;
    }
    if (v === 'dup') { const c = clone(t); c.id = uid(); c.name += ' copy'; delete c.planned; state.templates.push(c); }
    if (v === 'del' && await confirmBox('Delete template?', t.name, 'Delete', true)) state.templates = state.templates.filter(x => x !== t);
    save();
  },
  'folder-new': async () => { const n = await askText('Folder name'); if (n) { state.folders.push({ id: uid(), name: n.trim() }); save(); } },
  'folder-toggle': el => { ui.open[el.dataset.id] = ui.open[el.dataset.id] === false; },
  'folder-menu': async el => {
    const f = state.folders.find(x => x.id === el.dataset.id);
    const v = await choose(f.name, [{ label: 'Rename', value: 'rename' }, { label: 'Delete folder (keeps templates)', value: 'del', danger: true }]);
    if (v === 'rename') { const n = await askText('Folder name', f.name); if (n) f.name = n.trim(); }
    if (v === 'del') { state.templates.forEach(t => { if (t.folderId === f.id) t.folderId = null; }); state.folders = state.folders.filter(x => x !== f); }
    save();
  },
  'hist-toggle': el => { ui.histOpen = ui.histOpen === el.dataset.id ? null : el.dataset.id; if (ui.histOpen) M.after('.hist', 'fx-fade'); },
  'hist-copy': async el => {
    const w = state.history.find(x => x.id === el.dataset.id);
    const text = toText(w, state.exercises, { summary: `${Math.round((w.endedAt - w.startedAt) / 60000)} min · ${workoutVolume(w, state.exercises)} kg volume` });
    try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { await ask(`<h3>Copy this</h3><textarea class="txt" rows="12">${esc(text)}</textarea><div class="row end"><button class="btn" data-act="m-cancel">Close</button></div>`); }
  },
  'hist-template': async el => {
    const w = state.history.find(x => x.id === el.dataset.id);
    const n = await askText('Template name', w.name); if (!n) return;
    state.templates.push({ id: uid(), name: n.trim(), folderId: null, exercises: clone(w.exercises).map(e => ({ ...e, id: uid(), sets: e.sets.map(s => ({ ...s, id: uid(), done: false, tMin: s.reps, tMax: s.reps, reps: null })) })) });
    save(); toast('Template saved');
  },
  'hist-again': async el => {
    if (state.active) { toast('Finish the current workout first'); return; }
    const w = state.history.find(x => x.id === el.dataset.id);
    startWorkout({ name: w.name, id: null, exercises: clone(w.exercises).map(e => ({ ...e, sets: e.sets.map(s => ({ ...s, tMin: s.reps, tMax: s.reps, reps: null })) })) });
    ui.editing = 'active';
  },
  'hist-del': async el => { if (await confirmBox('Delete this workout?', state.history.find(x => x.id === el.dataset.id)?.notionId ? 'This cannot be undone. Its copy in Notion stays: delete that in Notion if you want it gone.' : 'This cannot be undone.', 'Delete', true)) { state.history = state.history.filter(x => x.id !== el.dataset.id); ui.histOpen = null; save(); } },
  part: el => { ui.part = el.dataset.p; },
  'ex-new': async () => { await exerciseForm(null); },
  'ex-edit': async el => { await exerciseForm(exById(el.dataset.id)); },
  'import-text': async () => {
    const r = await ask(`<h3>Paste workout text</h3><label>Name<input class="txt" id="i-name" placeholder="e.g. Upper A"></label><label>Date (YYYY-MM-DD)<input class="txt" id="i-date" value="${localToday()}"></label>
      <textarea class="txt" id="i-text" rows="10" placeholder="### Bench Press (Barbell)&#10;- 80 x 5 (x3)"></textarea>
      <div class="row end"><button class="btn ghost" data-act="m-cancel">Cancel</button><button class="btn" data-act="i-ok">Import</button></div>`);
    if (!r) return;
    const { tpl, errors, created } = addPlanned(r.name.trim() || 'Imported', r.date.trim(), '', r.text);
    save();
    toast(errors.length ? `Imported with ${errors.length} line(s) I couldn't read` : `Imported ${tpl.exercises.length} exercises${created.length ? `, ${created.length} new` : ''}`);
    if (errors.length) await ask(`<h3>Couldn't read</h3><pre>${esc(errors.join('\n'))}</pre><div class="row end"><button class="btn" data-act="m-cancel">OK</button></div>`);
    ui.tab = 'workout';
  },
  export: () => {
    flush();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(state, null, 1)], { type: 'application/json' }));
    const d = new Date(); a.download = `gym-log-backup-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`; a.click();
  },
  // Listen on the input itself: the screen re-renders after this click, so a change event wouldn't reach document.
  'import-file': () => { const f = $('#file'); f.onchange = () => importFile(f.files[0]); f.click(); },
  'strong-pick': () => { const f = $('#strong-file'); f.onchange = () => importStrong(f.files[0]); f.click(); },
  'strong-ok': () => closeModal(Object.fromEntries([...document.querySelectorAll('[data-strong]')].map(x => [x.dataset.strong, x.value]))),
  'hist-more': () => { ui.histLimit += 100; },
  'stat-weeks': el => { ui.statWeeks = +el.dataset.w; ui.statWeek = null; },
  'stat-bar': el => { ui.statWeek = ui.statWeek === +el.dataset.t ? null : +el.dataset.t; },
  'stat-ex': el => exerciseStats(el.dataset.id),
  'sync-now': () => runSync(true),
  persist: async () => { const ok = navigator.storage?.persist ? await navigator.storage.persist() : false; toast(ok ? 'Done: the phone will keep your data' : 'The phone did not agree (it may still be fine)'); persistInfo(); },
  reset: async () => { if (await confirmBox('Erase everything?', 'All workouts, templates and exercises on this phone will be deleted.', 'Erase', true)) { localStorage.removeItem('gymlog.v1'); location.reload(); } },
  /* editor */
  'ed-cancel': async () => {
    if (ui.editing === 'active') {
      const v = await choose('Leave this workout?', [{ label: 'Keep it and go back', value: 'back' }, { label: 'Discard workout', value: 'discard', danger: true }]);
      if (v === 'discard') { state.active = null; ui.editing = null; }
      else if (v === 'back') ui.editing = null;
    } else { ui.editing = null; ui.draft = null; }
    save();
  },
  'ed-finish': () => finish(),
  'ed-save': () => {
    const d = ui.draft; delete d.isNew;
    const i = state.templates.findIndex(t => t.id === d.id);
    if (i >= 0) state.templates[i] = d; else state.templates.push(d);
    ui.editing = null; ui.draft = null; save(); toast('Template saved');
  },
  'ex-add': () => addExercises(),
  'reorder-done': () => { ui.reorder = false; },
  'pick-ex': el => { const id = adopt(el.dataset.id); if (!id) return; if (ui.replace) return replaceExercise(ui.replace, id); pushExercise(id); },
  'ex-detail': el => exerciseStats(el.dataset.id),
  'cat-add': el => { const id = adopt(el.dataset.id); if (id) { toast(`Added ${exById(id).name}`); exerciseStats(id); } },
  'ex-note': el => editNote(findEx(el.dataset.e)),
  'bk-now': async () => { await saveBackup(state); toast('Backed up'); },
  'bk-restore': async el => {
    const at = +el.dataset.at, d = await getBackup(at);
    if (!d) { toast('That backup could not be read'); return; }
    if (!await confirmBox('Restore this backup?', `${fmtDate(at)}: ${d.history.length} workouts, ${d.exercises.length} exercises. This replaces what is on this phone now.`, 'Restore', true)) return;
    replaceAll(d); toast('Restored'); ui.editing = null;
  },
  'pick-new': async () => { const rep = ui.replace; closeModal(); const ex = await exerciseForm(null); if (ex && ex !== 'deleted') { if (rep) await replaceExercise(rep, ex.id); else pushExercise(ex.id); } },
  'ex-menu': el => exMenu(el.dataset.e),
  'set-add': el => {
    const e = findEx(el.dataset.e), last = e.sets[e.sets.length - 1];
    const s = newSet({ weight: last?.weight ?? null, tMin: last?.tMin ?? null, tMax: last?.tMax ?? null, amrap: false, timeSec: mode() === 'template' ? last?.timeSec ?? null : null });
    e.sets.push(s); M.after(`.set[data-s="${s.id}"]`, 'fx-grow');
    save();
  },
  'set-del': async el => { await M.collapse(el.closest('.set')); const e = findEx(el.dataset.e); e.sets = e.sets.filter(s => s.id !== el.dataset.s); save(); },
  'set-type': async el => {
    const e = findEx(el.dataset.e), s = findSet(e, el.dataset.s);
    const v = await choose('Set type', [{ label: 'Normal set', value: 'normal' }, { label: 'W · Warm-up', value: 'warmup' }, { label: 'D · Drop set', value: 'drop' }, { label: 'F · Failure', value: 'failure' }, { label: 'Delete set', value: 'del', danger: true }]);
    if (!v) return;
    if (v === 'del') { await M.collapse($(`.set[data-s="${s.id}"]`)); e.sets = e.sets.filter(x => x !== s); } else s.type = v;
    save();
  },
  'use-prev': el => {
    const e = findEx(el.dataset.e), s = findSet(e, el.dataset.s);
    const p = previousSets(state.history, e.exId)[+el.dataset.j];
    if (!p) return;
    s.weight = p.weight; s.reps = p.reps; s.timeSec = p.timeSec; s.distanceKm = p.distanceKm ?? null; save();
  },
  'set-done': el => {
    const e = findEx(el.dataset.e), s = findSet(e, el.dataset.s), type = exById(e.exId)?.type;
    if (!s.done) {
      const p = previousSets(state.history, e.exId)[e.sets.indexOf(s)];
      if (type === 'Distance') { if (s.distanceKm == null || s.timeSec == null) { toast('Enter the distance and time first'); return; } }
      else if (type === 'Time') { if (s.timeSec == null) s.timeSec = p?.timeSec ?? null; if (s.timeSec == null) { toast('Enter the time first'); return; } }
      else {
        if (s.weight == null && type === 'Weight & reps') s.weight = p?.weight ?? null;
        if (s.reps == null && s.amrap) { toast('Enter how many reps you got'); return; }
        if (s.reps == null) s.reps = (s.tMin != null ? s.tMin : null) ?? p?.reps ?? null;
        if (s.reps == null || (type === 'Weight & reps' && s.weight == null)) { toast('Enter the numbers first'); return; }
        if (s.weight == null) s.weight = 0;
      }
    }
    s.done = !s.done; if (s.done) { M.after(`.set[data-s="${s.id}"]`, 'fx-done'); const lib = exById(e.exId); if (lib && setRecords(state.history, lib, e.sets).has(s.id)) M.after(`.prline[data-s="${s.id}"]`, 'fx-in'); }
    save();
  },
  'm-cancel': () => closeModal(null),
  'm-yes': () => closeModal(true),
  'm-pick': el => closeModal(+el.dataset.i),
  'm-text-ok': () => closeModal($('#m-text').value),
  'f-save': () => closeModal(formVals()),
  'f-archive': () => closeModal({ archive: true }),
  'f-del': async () => { const r = ui.modalResolve; ui.modalResolve = null; closeModal(); if (await confirmBox('Delete exercise?', 'This cannot be undone.', 'Delete', true)) r({ del: true }); else r(null); },
  'i-ok': () => closeModal({ name: $('#i-name').value, date: $('#i-date').value, text: $('#i-text').value }),
};

document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const h = H[el.dataset.act];
  if (!h) return;
  const modalAct = el.dataset.act.startsWith('m-') || el.dataset.act.startsWith('f-') || el.dataset.act === 'i-ok' || el.dataset.act === 'pick-ex' || el.dataset.act === 'pick-new';
  const replacing = !!ui.replace;
  await h(el);
  if (el.dataset.act === 'pick-ex' && !replacing) return;
  if (modalAct && modalShowing() && el.dataset.act !== 'm-pick') { /* keep open for forms handled above */ }
  render();
});

/* field edits (no re-render so the keyboard stays up) */
document.addEventListener('change', e => {
  const el = e.target, f = el.dataset.f;
  if (el.id === 'ex-search') return;
  if (el.id === 'set-synckey') { state.settings.syncKey = el.value.trim(); save(); runSync(true); return; }
  if (el.id === 'set-bar') { state.settings.bar = parseFloat(el.value) || 20; save(); return; }
  if (el.id === 'set-plates') { const p = el.value.split(/[ ,;]+/).map(Number).filter(n => n > 0); if (p.length) state.settings.plates = p; save(); return; }
  if (el.id === 'file' || el.id === 'strong-file') return; // handled by the input's own onchange
  if (!f) return;
  const w = cur(); if (!w) return;
  if (f === 'wname') { w.name = el.value; save(); return; }
  const card = el.closest('[data-ex]'); const ex = w.exercises.find(x => x.id === card.dataset.ex);
  const s = ex.sets.find(x => x.id === el.dataset.s);
  const num = v => { const n = parseFloat(String(v).replace(',', '.')); return Number.isNaN(n) ? null : n; };
  if (f === 'weight') s.weight = num(el.value);
  else if (f === 'distanceKm') s.distanceKm = num(el.value);
  else if (f === 'dtime') { s.timeSec = parseTime(el.value); el.value = fmtClock(s.timeSec); }
  else if (f === 'timeSec') { s.timeSec = parseTime(el.value); el.value = s.timeSec != null ? fmtTime(s.timeSec) : ''; }
  else if (f === 'reps') {
    if (mode() === 'template') {
      const r = parseRepsText(el.value);
      if (r) Object.assign(s, r, { reps: null }); else if (!el.value.trim()) Object.assign(s, { tMin: null, tMax: null, amrap: false });
      el.value = fmtRepsPlan(s);
    } else s.reps = num(el.value) != null ? Math.round(num(el.value)) : null;
  }
  save();
});
document.addEventListener('input', e => {
  if (e.target.id === 'stat-q') { ui.statQ = e.target.value; const pos = e.target.selectionStart; render(); const i = $('#stat-q'); i.focus(); i.setSelectionRange(pos, pos); return; }
  if (e.target.id === 'ex-search') { ui.search = e.target.value; const pos = e.target.selectionStart; render(); const i = $('#ex-search'); i.focus(); i.setSelectionRange(pos, pos); }
});
/* ---------- Strong CSV import ---------- */
async function importStrong(file) {
  if (!file) return;
  let rows;
  try { rows = parseCsv(await file.text()); } catch (err) { toast('Could not read that file'); return; }
  const head = Object.keys(rows[0] || {});
  if (!head.includes('Date') || !(head.includes('Exercise') || head.includes('Exercise Name'))) { toast("That doesn't look like a Strong export"); return; }
  if (head.some(h => /lb/i.test(h))) { await ask(`<h3>Pounds export</h3><p>This file is in pounds. Gym Log is kg only: in Strong, switch units to kg, export again, and pick that file.</p><div class="row end"><button class="btn" data-act="m-cancel">OK</button></div>`); return; }
  // Older Strong exports have a plain "Weight" column with no unit, so ask rather than guess.
  if (!head.includes('Weight (kg)') && head.includes('Weight') && !await confirmBox('Older Strong export', "This file doesn't say which unit its weights are in. Were you using kg in Strong? If they were pounds, cancel, switch Strong to kg and export again.", 'Yes, kg')) return;
  const { workouts } = groupWorkouts(rows);
  if (!workouts.length) { toast('No workouts found in that file'); return; }
  const plan = planMatches(workouts, state.exercises);
  const have = new Set(state.history.map(h => h.importKey).filter(Boolean));
  const fresh = workouts.filter(w => !have.has(w.key));
  if (!fresh.length) { toast(`Nothing new: all ${workouts.length} workouts are already imported`); return; }
  const matched = plan.filter(p => p.exId), todo = plan.filter(p => !p.exId);
  const lib = state.exercises.filter(x => !x.archived).sort((a, b) => a.name.localeCompare(b.name));
  const select = p => `<select class="txt" data-strong="${esc(p.name)}">
      <option value="new" ${p.likely ? '' : 'selected'}>➕ Add as a new exercise</option>
      ${p.suggestion ? `<option value="${p.suggestion}" ${p.likely ? 'selected' : ''}>= ${esc(exById(p.suggestion).name)}</option>` : ''}
      <optgroup label="Same as…">${lib.map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</optgroup></select>`;
  const first = fmtDate(fresh[0].startedAt), last = fmtDate(fresh[fresh.length - 1].startedAt);
  const choices = await ask(`<h3>Import from Strong</h3>
    <p>${fresh.length} workouts, ${first} to ${last}${fresh.length < workouts.length ? ` (${workouts.length - fresh.length} already imported, skipped)` : ''}.</p>
    <p class="sub">${matched.length} of ${plan.length} exercise names match your library already.${todo.length ? ` Check the ${todo.length} below: keep "Add as a new exercise", or pick the library exercise it is the same as (the Strong name is then remembered as an alias). Variants like incline or close-grip are best kept separate so their records stay separate.` : ''}</p>
    ${todo.length ? `<div class="strongmap">${todo.map(p => `<div class="sm"><b>${esc(p.name)}</b><span class="sub">${p.sets} sets · last ${fmtDate(p.last)} · ${esc(p.type)}</span>${select(p)}</div>`).join('')}</div>` : ''}
    <div class="row end"><button class="btn ghost" data-act="m-cancel">Cancel</button><button class="btn" data-act="strong-ok">Import ${fresh.length} workouts</button></div>`);
  if (!choices) return;
  const r = buildHistory(workouts, plan, choices, state.exercises, state.history);
  state.history.push(...r.added);
  flush();
  ui.tab = 'history'; ui.histOpen = null; render();
  toast(`Imported ${r.added.length} workouts${r.created.length ? ` · ${r.created.length} new exercises` : ''}`);
}

/* ---------- Stats: weekly volume + personal records ---------- */
const fmtKg = n => `${Math.round(n).toLocaleString('en-AU')} kg`;
const PR_LABEL = { heaviest: 'Heaviest', e1rm: 'Best est. 1RM', setVolume: 'Best set volume', reps: 'Most reps', added: 'Most added weight', longest: 'Longest', distance: 'Longest distance', pace: 'Fastest pace' };
function prValue(k, rec) {
  const v = rec.value, s = rec.set;
  if (k === 'heaviest') return `${fmtNum(v)} kg × ${s.reps}`;
  if (k === 'e1rm') return `${fmtNum(Math.round(v * 2) / 2)} kg (${fmtNum(s.weight)}×${s.reps})`;
  if (k === 'setVolume') return `${fmtKg(v)} (${fmtNum(s.weight)}×${s.reps})`;
  if (k === 'reps') return `${v}${s.weight ? ` @ ${fmtNum(s.weight)} kg` : ''}`;
  if (k === 'added') return `+${fmtNum(v)} kg × ${s.reps}`;
  if (k === 'longest') return fmtTime(v);
  if (k === 'distance') return `${fmtNum(v)} km`;
  if (k === 'pace') { const sec = Math.round(1 / v); return `${fmtClock(sec)} /km`; }
  return String(v);
}
const headline = r => { const k = { 'Weight & reps': 'e1rm', Bodyweight: 'reps', Time: 'longest', Distance: 'distance' }[r.type]; const rec = r.rec[k] || r.rec.heaviest; return rec ? `${PR_LABEL[r.rec[k] ? k : 'heaviest']}: ${prValue(r.rec[k] ? k : 'heaviest', rec)}` : ''; };

function tabStats() {
  if (!state.history.length) return `<header><h1>Stats</h1></header><main><div class="sub pad">No workouts yet. Finish one, or import your Strong history in Settings.</div></main>`;
  const weeks = weeklyVolume(state.history, state.exercises, ui.statWeeks);
  const max = Math.max(1, ...weeks.map(w => w.volume));
  const sel = weeks.find(w => w.start === ui.statWeek) || weeks[weeks.length - 1];
  const done = weeks.filter(w => w.workouts);
  const avg = done.length ? done.reduce((n, w) => n + w.volume, 0) / done.length : 0;
  const bars = weeks.map(w => `<button class="vbar ${w.start === sel.start ? 'on' : ''}" data-act="stat-bar" data-t="${w.start}" title="Week of ${fmtDate(w.start)}: ${fmtKg(w.volume)}"><i style="height:${w.volume ? Math.max(3, w.volume / max * 100) : 0}%"></i></button>`).join('');
  const q = ui.statQ.toLowerCase();
  const prs = personalRecords(state.history, state.exercises).filter(r => !q || r.name.toLowerCase().includes(q)).sort((a, b) => b.last - a.last);
  return `<header><h1>Stats</h1></header><main>
    <div class="row between"><h2>Weekly volume</h2><span class="chips">${[[12, '12 wk'], [26, '6 mo'], [52, '1 yr']].map(([n, l]) => `<button class="chip ${ui.statWeeks === n ? 'on' : ''}" data-act="stat-weeks" data-w="${n}">${l}</button>`).join('')}</span></div>
    <div class="card col"><div class="sub">Week of ${fmtDate(sel.start)}</div>
      <div class="stat"><b>${fmtKg(sel.volume)}</b><span class="sub">${sel.workouts} workout${sel.workouts === 1 ? '' : 's'} · ${sel.sets} sets</span></div>
      <div class="vchart" style="--n:${weeks.length}">${bars}</div>
      <div class="row between sub"><span>${fmtDate(weeks[0].start)}</span><span>Average week (when you trained): ${fmtKg(avg)}</span></div>
      <div class="sub">Volume = kg × reps on weighted sets, warm-ups left out. Tap a bar for that week.</div></div>
    <h2>Personal records</h2>
    <input class="txt" id="stat-q" placeholder="Search ${prs.length} exercises" value="${esc(ui.statQ)}">
    ${prs.map(r => `<div class="card" data-act="stat-ex" data-id="${r.exId}"><div class="grow"><b>${esc(r.name)}</b><div class="sub">${esc(headline(r))}</div><div class="sub">${r.sessions} sessions · last ${fmtDate(r.last)}</div></div><span>›</span></div>`).join('')}
  </main>`;
}

function chart(points, type) {
  if (points.length < 2) return '<p class="sub">Log this exercise in two or more workouts to see a chart.</p>';
  const W = 300, H = 120, px = 8, py = 14;
  const lo = Math.min(...points.map(p => p.value)), hi = Math.max(...points.map(p => p.value)), span = hi - lo || 1;
  const t0 = points[0].at, t1 = points[points.length - 1].at, ts = t1 - t0 || 1;
  const X = p => px + (p.at - t0) / ts * (W - 2 * px), Y = p => H - py - (p.value - lo) / span * (H - 2 * py);
  const fmt = v => type === 'Time' ? fmtTime(Math.round(v)) : type === 'Distance' ? fmtNum(v) + ' km' : type === 'Bodyweight' ? fmtNum(v) : fmtNum(Math.round(v * 2) / 2) + ' kg';
  const best = points.reduce((a, b) => b.value >= a.value ? b : a);
  return `<svg class="echart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Best set per session">
    <polyline fill="none" stroke="var(--acc)" stroke-width="2" stroke-linejoin="round" points="${points.map(p => `${X(p).toFixed(1)},${Y(p).toFixed(1)}`).join(' ')}"/>
    ${points.length <= 60 ? points.map(p => `<circle cx="${X(p).toFixed(1)}" cy="${Y(p).toFixed(1)}" r="${p === best ? 4 : 2.5}" fill="${p === best ? 'var(--ok)' : 'var(--acc)'}"/>`).join('') : ''}</svg>
    <div class="row between sub"><span>${fmtDate(t0)}</span><span>Best ${fmt(best.value)} · low ${fmt(lo)}</span><span>${fmtDate(t1)}</span></div>`;
}

function exerciseStats(exId) {
  const ex = exById(exId);
  const r = personalRecords(state.history.filter(w => w.exercises.some(e => e.exId === exId)), state.exercises).find(x => x.exId === exId);
  const all = exerciseSessions(state.history, exId), sessions = all.slice(0, 15);
  const recs = r ? Object.entries(r.rec) : [];
  const what = { 'Weight & reps': 'Best estimated 1RM per workout', Bodyweight: 'Most reps per workout', Time: 'Longest hold per workout', Distance: 'Longest distance per workout' }[ex.type];
  modal(`<h3>${esc(ex.name)}</h3><div class="sub">${esc([ex.bodyPart, ex.equipment, ex.type].filter(Boolean).join(' · '))}${r ? ` · ${r.sessions} workouts` : ''}</div>
    ${recs.length ? `<table class="prt">${recs.map(([k, v]) => `<tr><td>${PR_LABEL[k]}</td><td><b>${esc(prValue(k, v))}</b></td><td class="sub">${fmtDate(v.at)}</td></tr>`).join('')}</table>` : '<p class="sub">No records yet. Log it in a workout and they appear here.</p>'}
    ${all.length ? `<h2>${what}</h2>${chart(sessionBest(all, ex.type), ex.type)}` : ''}
    ${sessions.length ? `<h2>Recent workouts</h2>` : ''}
    <div class="hist">${sessions.map(s => {
      const best = ex.type === 'Weight & reps' ? Math.max(0, ...s.sets.map(x => e1rm(x.weight, x.reps) || 0)) : 0;
      return `<div><b>${fmtDate(s.at)}</b> <span class="sub">${esc(s.name)}${best ? ` · est. 1RM ${fmtNum(Math.round(best * 2) / 2)} kg` : ''}</span><div class="sub">${s.sets.map(x => `${{ warmup: 'W ', drop: 'D ', failure: 'F ' }[x.type] || ''}${fmtSet(x, ex.type)}`).join(' · ')}</div></div>`;
    }).join('')}</div>
    <div class="row between"><button class="btn ghost" data-act="ex-edit" data-id="${ex.id}">Edit</button><button class="btn" data-act="m-cancel">Close</button></div>`);
}

async function importFile(file) {
  if (!file) return;
  try {
    const d = JSON.parse(await file.text());
    if (!d.exercises || !d.history) throw new Error('not a Gym Log backup');
    if (!await confirmBox('Restore backup?', `${d.history.length} workouts, ${d.exercises.length} exercises. This replaces what is on this phone.`, 'Restore', true)) return;
    replaceAll(d); toast('Restored'); render();
  } catch (err) { toast('Could not read that file: ' + err.message); }
}
async function persistInfo() {
  const el = $('#persist'); if (!el) return;
  const p = navigator.storage?.persisted ? await navigator.storage.persisted() : false;
  el.textContent = p ? 'The phone has agreed to keep your data.' : 'Not locked in yet. Tap below, and install to the home screen for best results.';
}
async function backupInfo() {
  const el = $('#bk-list'); if (!el) return;
  const list = await listBackups();
  el.innerHTML = list.length ? list.map(b => `<div class="row between bkrow"><span>${fmtDate(b.at)} · ${b.workouts} workouts</span><button class="btn small ghost" data-act="bk-restore" data-at="${b.at}">Restore</button></div>`).join('') : 'None yet. The first one is saved the next time you open the app after your first workout.';
}
new MutationObserver(() => { persistInfo(); backupInfo(); }).observe(document.getElementById('app'), { childList: true });

/* ---------- swipe a set left to delete ---------- */
let sw = null;
document.addEventListener('pointerdown', e => {
  const row = e.target.closest('.set[data-s]');
  sw = row && !ui.reorder && ui.editing ? { row, x: e.clientX, y: e.clientY, dx: 0, active: false, id: e.pointerId } : null;
});
function swipeMove(e) {
  if (!sw || e.pointerId !== sw.id) return;
  const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
  if (!sw.active) {
    if (dx < -12 && Math.abs(dx) > Math.abs(dy) * 1.5) { sw.active = true; sw.row.classList.add('swiping'); try { sw.row.setPointerCapture(e.pointerId); } catch {} }
    else { if (Math.abs(dy) > 12) sw = null; return; }
  }
  sw.dx = Math.min(0, dx);
  sw.row.style.transform = `translateX(${sw.dx}px)`;
}
function swipeEnd() {
  if (!sw) return;
  const { row, dx, active } = sw; sw = null;
  if (!active) return;
  if (dx < -110) {
    M.collapse(row, { slide: true }).then(() => {
      const w = cur(), ex = w?.exercises.find(x => x.id === row.dataset.e), idx = ex ? ex.sets.findIndex(x => x.id === row.dataset.s) : -1;
      if (idx < 0) return;
      const set = ex.sets[idx];
      ex.sets.splice(idx, 1); save(); render();
      toast('Set deleted', () => { ex.sets.splice(Math.min(idx, ex.sets.length), 0, set); M.after(`.set[data-s="${set.id}"]`, 'fx-grow'); save(); render(); });
    });
  } else M.snapBack(row, () => row.classList.remove('swiping'));
}

/* ---------- hold an exercise, then drag to reorder ---------- */
let hold = null, drag = null, lastY = 0, scrollTimer = null;
function startDrag(sec) {
  drag = sec; sec.classList.add('dragging'); navigator.vibrate?.(30);
  scrollTimer = setInterval(() => { if (lastY < 90) scrollBy(0, -12); else if (lastY > innerHeight - 90) scrollBy(0, 12); else return; dragMove({ clientY: lastY }); }, 16);
}
function dragMove(e) {
  lastY = e.clientY;
  for (const other of document.querySelectorAll('.editor .ex')) {
    if (other === drag) continue;
    const r = other.getBoundingClientRect();
    if (lastY < r.top || lastY > r.bottom) continue;
    const mid = r.top + r.height / 2;
    const after = drag.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING;
    if (!(after ? lastY > mid : lastY < mid)) continue;
    const t0 = r.top, d0 = drag.getBoundingClientRect().top;
    if (after) other.after(drag); else other.before(drag);
    M.glide(other, t0 - other.getBoundingClientRect().top);
    M.glide(drag, d0 - drag.getBoundingClientRect().top, 'scale(1.02)');
  }
}
function endDrag() {
  clearTimeout(hold?.timer); hold = null;
  if (!drag) return;
  clearInterval(scrollTimer);
  drag.classList.remove('dragging');
  const order = [...document.querySelectorAll('.editor .ex')].map(x => x.dataset.ex), w = cur();
  w.exercises.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  drag = null; save();
}
document.addEventListener('pointerdown', e => {
  const head = e.target.closest('.exhead');
  if (!head || e.target.closest('button') || !ui.editing) return;
  const sec = head.closest('.ex');
  if (ui.reorder) { startDrag(sec); return; }
  hold = { x: e.clientX, y: e.clientY, timer: setTimeout(() => {
    ui.reorder = true;
    document.querySelector('.editor').classList.add('reorder');
    if (!document.querySelector('.rbar')) document.querySelector('.editor').insertAdjacentHTML('afterbegin', '<div class="rbar fx-in"><span>Hold and drag an exercise to reorder</span><button class="btn small" data-act="reorder-done">Done</button></div>');
    hold = null; startDrag(sec);
  }, 450) };
});
document.addEventListener('pointermove', e => {
  if (drag) { e.preventDefault?.(); dragMove(e); return; }
  if (hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 10) { clearTimeout(hold.timer); hold = null; }
  swipeMove(e);
});
const upAll = () => { endDrag(); swipeEnd(); };
document.addEventListener('pointerup', upAll);
document.addEventListener('pointercancel', upAll);
document.addEventListener('contextmenu', e => { if (e.target.closest('.exhead, .set')) e.preventDefault(); });

/* ---------- boot ---------- */
(async function boot() {
  load();
  try { await seed(); } catch (e) { console.error(e); $('#app').innerHTML = '<main><p>Could not load starter data. Open once while online.</p></main>'; return; }
  if (state.active) ui.editing = null;
  try { catalog = await (await fetch('data/catalog.json')).json(); } catch (e) { console.warn('catalogue unavailable', e); }
  render();
  backupIfDue(state);
  if ('serviceWorker' in navigator) {
    const had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(console.error);
    // A new version took over: reload once so you see it (never mid-workout).
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !state.active) location.reload(); });
  }
  navigator.storage?.persist?.();
  runSync(false);
  addEventListener('online', () => runSync(false));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && syncState(state).queue.length) runSync(false);
    if (!document.hidden) backupIfDue(state);
  });
})();

/* ---------- Notion sync ---------- */
function syncStatus() {
  const s = syncState(state);
  if (!state.settings.syncKey) return 'Off. Enter the passcode to send finished workouts to Notion and fetch Planned ones.';
  const t = s.lastPull ? new Date(s.lastPull) : null;
  const when = t ? `${fmtDate(t)} ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}` : 'never';
  return `Finished workouts go to Notion by themselves (when there's signal). Tap Sync now to get new Planned workouts from Notion. Last fetched: ${when}.`
    + (s.queue.length ? ` ${s.queue.length} workout${s.queue.length > 1 ? 's' : ''} waiting to send.` : '')
    + (s.lastError ? ` Last problem: ${esc(s.lastError)}.` : '');
}
async function runSync(manual) {
  if (!state.settings.syncKey) { if (manual) toast('Enter the passcode first'); return; }
  if (manual) toast('Syncing…');
  const r = await syncNow(state, save, { pull: manual });
  if (r.skipped === 'offline') { if (manual) toast("No signal. I'll sync when it's back"); return; }
  if (r.skipped) return;
  if (r.error) { if (manual) toast(`Sync failed: ${r.error}`); }
  else {
    const p = r.planned || {};
    const bits = [r.sent && `sent ${r.sent}`, p.added && `${p.added} new planned`, p.updated && `${p.updated} updated`, p.removed && `${p.removed} removed`, r.exercises && `${r.exercises} new exercises`].filter(Boolean);
    if (manual || bits.length) toast(bits.length ? `Notion: ${bits.join(', ')}` : 'Up to date');
  }
  // Re-draw lists, but never while you're typing or a sheet is open.
  if (!ui.editing && !modalShowing() && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) render();
}
