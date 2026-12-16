// Your data as a file: everything the site keeps in this browser, to back up or move to another one.
// The Lichess login and the background picture are left out (the first is a secret, the second is large).
const KEYS = ['chessSettings', 'chessProfile', 'chessStats', 'chessPuzzles', 'lessonProgress', 'chessDrills', 'chessAchievements',
  'chessHistory', 'chessActivity', 'chessDaily', 'chessFixed', 'chessAdaptive', 'chessReviews', 'chessMistakeBox', 'chessInsightsPlayer', 'chessResume', 'chessChoice'];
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

export function initData(storage = localStorage) {
  document.getElementById('data-export').onclick = () => {
    const blob = new Blob([buildExport(storage)], { type: 'application/json' });
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `chessy-data-${new Date().toISOString().slice(0, 10)}.json` });
    link.click();
    URL.revokeObjectURL(link.href);
  };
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
