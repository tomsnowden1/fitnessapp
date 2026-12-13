// Local-first storage: one JSON blob in localStorage. No network except loading bundled seed files.
import { uid, templateFromText, instantiate } from './lib.js';

const KEY = 'gymlog.v1';
export const state = {
  v: 1,
  exercises: [],       // library
  folders: [],         // {id,name}
  templates: [],       // {id,name,folderId,exercises, planned?:{date,coach,doneWorkoutId}}
  history: [],         // finished workouts
  active: null,        // workout in progress
  settings: { bar: 20, plates: [25, 20, 15, 10, 5, 2.5, 1.25] },
  seeded: false,
};

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) Object.assign(state, JSON.parse(raw));
  } catch (e) { console.error('load failed', e); }
}
let t;
export function save() {
  clearTimeout(t);
  t = setTimeout(flush, 150);
}
export function flush() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); }
  catch (e) { console.error('save failed', e); }
}
addEventListener('pagehide', flush);
document.addEventListener('visibilitychange', () => document.hidden && flush());

export function replaceAll(data) {
  Object.keys(state).forEach(k => delete state[k]);
  Object.assign(state, { settings: { bar: 20, plates: [25, 20, 15, 10, 5, 2.5, 1.25] } }, data);
  flush();
}

// First run: exercise library from Notion + the three Planned workouts.
export async function seed() {
  if (state.seeded) return;
  const get = async p => (await fetch(p)).json();
  state.exercises = await get('data/exercises.json');
  const plans = await get('data/planned/index.json');
  for (const p of plans) {
    const text = await (await fetch('data/planned/' + p.file)).text();
    addPlanned(p.title, p.date, p.coach, text);
  }
  state.seeded = true;
  flush();
}

// Parse workout text (via format/parse.js) into a template; adds any unknown exercises to the library.
export function addPlanned(name, date, coach, text) {
  const t = templateFromText(text, state.exercises);
  state.exercises.push(...t.created);
  const tpl = { id: uid(), name, folderId: null, exercises: t.exercises,
    planned: date ? { date, coach: coach || '', doneWorkoutId: null } : undefined };
  state.templates.push(tpl);
  return { tpl, errors: t.errors, created: t.created };
}

export function startWorkout(template) {
  state.active = {
    id: uid(), name: template ? template.name : 'Workout', templateId: template?.id ?? null,
    startedAt: Date.now(), exercises: template ? instantiate(template.exercises) : [],
  };
  flush();
}
