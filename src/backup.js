// Automatic weekly backups kept inside the phone (IndexedDB), separate from the main data.
// They survive "Erase everything" and a damaged main save, and can be restored from Settings.
// They do not survive the phone wiping the whole app, so "Save backup" (a file) is still worth doing now and then.
const WEEK = 7 * 24 * 3600 * 1000;
export const KEEP = 4;

export const isDue = (lastAt, now = Date.now()) => !lastAt || now - lastAt >= WEEK;
// Newest first, at most `keep`.
export const trim = (list, keep = KEEP) => [...list].sort((a, b) => b.at - a.at).slice(0, keep);

const open = () => new Promise((res, rej) => {
  const r = indexedDB.open('gymlog-backups', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('b', { keyPath: 'at' });
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
const run = async (mode, fn) => {
  const db = await open();
  return new Promise((res, rej) => {
    const tx = db.transaction('b', mode), st = tx.objectStore('b'), out = fn(st);
    tx.oncomplete = () => { db.close(); res(out?.result); };
    tx.onerror = tx.onabort = () => { db.close(); rej(tx.error); };
  });
};

export async function listBackups() {
  try { return trim(await run('readonly', st => st.getAll())).map(b => ({ at: b.at, workouts: b.workouts, exercises: b.exercises })); }
  catch { return []; }
}
export async function getBackup(at) {
  const b = await run('readonly', st => st.get(at));
  return b ? JSON.parse(b.json) : null;
}
export async function saveBackup(state, now = Date.now()) {
  const row = { at: now, workouts: state.history.length, exercises: state.exercises.length, json: JSON.stringify(state) };
  await run('readwrite', st => st.put(row));
  const all = trim(await run('readonly', st => st.getAll()));
  const keep = new Set(all.map(b => b.at));
  const old = (await run('readonly', st => st.getAllKeys())).filter(k => !keep.has(k));
  if (old.length) await run('readwrite', st => old.forEach(k => st.delete(k)));
  return row.at;
}
// Called at start-up. Skips a phone with nothing worth saving yet.
export async function backupIfDue(state) {
  try {
    if (typeof indexedDB === 'undefined' || !state.history.length) return false;
    const [last] = await listBackups();
    if (!isDue(last?.at)) return false;
    await saveBackup(state); return true;
  } catch (e) { console.error('backup failed', e); return false; }
}
