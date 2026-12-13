// Test helper: the same as store.addPlanned, without the browser storage module.
import { templateFromText, uid } from './lib.js';
export function addPlannedTo(state, name, date, coach, text) {
  const t = templateFromText(text, state.exercises);
  state.exercises.push(...t.created);
  state.templates.push({ id: uid(), name, folderId: null, exercises: t.exercises, planned: { date, coach, doneWorkoutId: null } });
}
