// Studies: collections of positions with your own notes, kept in this browser and shared as a link.
import { Chess } from '/vendor/chess.js';

export const KEY = 'chessStudies';
const MAX_ENTRIES = 200, MAX_NAME = 80, MAX_NOTE = 2000;

export const load = (storage = localStorage) => {
  try {
    const saved = JSON.parse(storage.getItem(KEY));
    return saved && Array.isArray(saved.list) ? saved : { list: [], last: null };
  } catch { return { list: [], last: null }; }
};
export const store = (data, storage = localStorage) => storage.setItem(KEY, JSON.stringify(data));

const clean = (text, max) => String(text ?? '').slice(0, max);
const legal = fen => { try { new Chess(fen); return true; } catch { return false; } };

export function newStudy(data, name) {
  const study = { id: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: clean(name, MAX_NAME).trim() || 'My study', entries: [] };
  data.list.push(study);
  data.last = study.id;
  return study;
}

// Adds a position to the study with this id, or to the one used last, or to a new one
export function addEntry(data, entry, id = data.last) {
  if (!legal(entry.fen)) throw new Error('That is not a position.');
  const study = data.list.find(s => s.id === id) ?? data.list.find(s => s.id === data.last) ?? newStudy(data, 'My study');
  if (study.entries.length >= MAX_ENTRIES) throw new Error(`A study holds ${MAX_ENTRIES} positions at most.`);
  study.entries.push({ fen: entry.fen, title: clean(entry.title, MAX_NAME), note: clean(entry.note, MAX_NOTE) });
  data.last = study.id;
  return study;
}

// A link carries the whole study (a name, then each position with its note), so no server is needed
export const encode = study => {
  const text = JSON.stringify({ n: study.name, e: study.entries.map(e => [e.fen, e.title, e.note]) });
  return btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

// Returns a study without an id, or throws with a message to show. Everything is checked: a link comes from anyone.
export function decode(payload) {
  let parsed;
  try {
    const text = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
    parsed = JSON.parse(new TextDecoder().decode(Uint8Array.from(text, c => c.charCodeAt(0))));
  } catch { throw new Error('That link is not a study.'); }
  if (!parsed || typeof parsed.n !== 'string' || !Array.isArray(parsed.e)) throw new Error('That link is not a study.');
  const entries = parsed.e.slice(0, MAX_ENTRIES)
    .filter(e => Array.isArray(e) && typeof e[0] === 'string' && legal(e[0]))
    .map(e => ({ fen: e[0], title: clean(e[1], MAX_NAME), note: clean(e[2], MAX_NOTE) }));
  if (!entries.length) throw new Error('That study has no positions in it.');
  return { name: clean(parsed.n, MAX_NAME).trim() || 'Shared study', entries };
}

export function addShared(data, study) {
  const added = newStudy(data, study.name);
  added.entries = study.entries;
  return added;
}
