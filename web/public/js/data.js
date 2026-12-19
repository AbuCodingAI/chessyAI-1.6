// Your data as a file: everything the site keeps in this browser, to back up or move to another one.
// The Lichess login and the background picture are left out (the first is a secret, the second is large).
const KEYS = ['chessSettings', 'chessProfile', 'chessStats', 'chessPuzzles', 'lessonProgress', 'chessDrills', 'chessAchievements',
  'chessHistory', 'chessActivity', 'chessDaily', 'chessFixed', 'chessAdaptive', 'chessReviews', 'chessMistakeBox', 'chessInsightsPlayer', 'chessResume', 'chessChoice', 'chessStudies'];
export const FORMAT = 'chessy-data';

export function buildExport(storage, now = new Date()) {
  const data = {};
  for (const key of KEYS) {
    const raw = storage.getItem(key);
    if (raw === null) continue;
    try { data[key] = JSON.parse(raw); } catch { data[key] = raw; }
  }
  return JSON.stringify({ format: FORMAT, version: 1, exportedAt: now.toISOString(), data }, null, 1);
}

// Returns { entries: { key: jsonText }, count } or throws with a message to show
export function parseImport(text) {
  let file;
  try { file = JSON.parse(text); } catch { throw new Error('That is not a Chessy data file.'); }
  if (file?.format !== FORMAT || typeof file.data !== 'object' || !file.data) throw new Error('That is not a Chessy data file.');
  if (file.version > 1) throw new Error('That file is from a newer version of the site.');
  const entries = {};
  for (const [key, value] of Object.entries(file.data)) {
    if (KEYS.includes(key)) entries[key] = typeof value === 'string' ? value : JSON.stringify(value);
  }
  if (!Object.keys(entries).length) throw new Error('That file has nothing in it for this site.');
  return { entries, count: Object.keys(entries).length };
}

// A reminder to back up, or null. Remembered in `chessBackup`: { at: last export (ISO), size: how much data
// there was then, snoozed: ISO time before which the reminder stays quiet }. It speaks up when there is a
// fair amount of data and it has never been saved, or when a lot has been added since the last time.
const BACKUP_KEY = 'chessBackup';
const BIG = 30000;        // characters of data worth saving
const GROWN = 20000;      // new data since the last export that is worth saving again
const DAY = 86400000;

export function dataSize(storage) {
  return KEYS.reduce((sum, key) => sum + (storage.getItem(key)?.length ?? 0), 0);
}

export function backupReminder(storage, now = new Date()) {
  let note = {};
  try { note = JSON.parse(storage.getItem(BACKUP_KEY)) || {}; } catch { /* none */ }
  if (note.snoozed && now < new Date(note.snoozed)) return null;
  const size = dataSize(storage);
  if (!note.at) return size >= BIG ? 'You have not saved a backup of your data yet.' : null;
  const days = Math.floor((now - new Date(note.at)) / DAY);
  if (days >= 7 && size - (note.size ?? 0) >= GROWN) {
    return `Your last backup was ${days} days ago, and you have added a lot since.`;
  }
  return null;
}

function remember(storage, change) {
  let note = {};
  try { note = JSON.parse(storage.getItem(BACKUP_KEY)) || {}; } catch { /* none */ }
  storage.setItem(BACKUP_KEY, JSON.stringify({ ...note, ...change }));
}

export function snoozeBackup(storage, now = new Date()) {
  remember(storage, { snoozed: new Date(now.getTime() + 7 * DAY).toISOString() });
}

export function saveBackup(storage) {
  const blob = new Blob([buildExport(storage)], { type: 'application/json' });
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `chessy-data-${new Date().toISOString().slice(0, 10)}.json` });
  link.click();
  URL.revokeObjectURL(link.href);
  remember(storage, { at: new Date().toISOString(), size: dataSize(storage), snoozed: null });
  showBackupReminder(storage);
}

// Shows or hides the notice on the home page and the line in Settings
export function showBackupReminder(storage = localStorage) {
  const text = backupReminder(storage);
  const notice = document.getElementById('backup-notice');
  if (notice) {
    notice.hidden = !text;
    document.getElementById('backup-text').textContent = text ?? '';
  }
  const line = document.getElementById('data-reminder');
  if (line) line.textContent = text ?? '';
}

export function initData(storage = localStorage) {
  document.getElementById('data-export').onclick = () => saveBackup(storage);
  document.getElementById('backup-save').onclick = () => saveBackup(storage);
  document.getElementById('backup-later').onclick = () => { snoozeBackup(storage); showBackupReminder(storage); };
  showBackupReminder(storage);
  const input = document.getElementById('data-file');
  document.getElementById('data-import').onclick = () => input.click();
  input.onchange = async () => {
    const message = document.getElementById('data-message');
    try {
      const { entries, count } = parseImport(await input.files[0].text());
      if (!confirm(`Replace what this browser has kept with the ${count} sets of data in this file?`)) return;
      for (const [key, value] of Object.entries(entries)) storage.setItem(key, value);
      location.reload();
    } catch (error) {
      message.textContent = error.message;
      message.className = 'feedback bad';
    } finally {
      input.value = '';
    }
  };
}
