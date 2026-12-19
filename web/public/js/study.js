// Study: collect positions (from a review or the editor) with your own notes, play them out, share the set as a link.
import { Chess } from '/vendor/chess.js';
import { Board } from './board.js';
import * as engine from './engine.js';
import { showScore } from './analysis.js';
import { pending, toast } from './store.js';
import { copyText } from './modes.js';
import * as data from './study-data.js';

const $ = id => document.getElementById(id);
let board = null, db = data.load(), selected = 0, orientation = 'w', studyId = null;

const active = () => db.list.find(s => s.id === studyId) ?? db.list.find(s => s.id === db.last) ?? db.list[0] ?? null;
const persist = () => data.store(db);

// For the review and the editor: put a position in the study used last
export function addToStudy(entry) {
  db = data.load();
  try {
    const study = data.addEntry(db, entry);
    persist();
    toast('📚', 'Added to your study', `“${study.name}” now has ${study.entries.length} position${study.entries.length === 1 ? '' : 's'}.`);
    return true;
  } catch (error) {
    toast('⚠️', 'Study', error.message);
    return false;
  }
}

export function initStudy() {
  board = new Board($('study-board'), () => {});
  $('study-new').onclick = () => {
    const name = $('study-name').value.trim();
    studyId = data.newStudy(db, name).id; selected = 0; $('study-name').value = '';
    persist(); show();
  };
  $('study-select').onchange = () => { studyId = $('study-select').value; db.last = studyId; selected = 0; persist(); show(); };
  $('study-flip').onclick = () => { orientation = orientation === 'w' ? 'b' : 'w'; draw(); };
  $('study-delete').onclick = () => {
    const study = active();
    if (!study || !confirm(`Delete the study “${study.name}” and its ${study.entries.length} positions?`)) return;
    db.list = db.list.filter(s => s !== study); studyId = null; db.last = db.list[0]?.id ?? null; selected = 0; persist(); show();
  };
  $('study-share').onclick = async () => {
    const study = active();
    if (!study) return;
    const link = `${location.origin}/#study/${data.encode(study)}`;
    $('study-message').textContent = (await copyText(link)) ? 'The link to this study is copied. Anyone who opens it gets their own copy.' : link;
  };
  $('study-import').onclick = () => {
    const text = $('study-link').value.trim();
    try {
      const payload = text.includes('#study/') ? text.split('#study/')[1] : text;
      const study = data.addShared(db, data.decode(payload));
      studyId = study.id; selected = 0; persist(); $('study-link').value = ''; show();
      $('study-message').textContent = `Added “${study.name}” with ${study.entries.length} positions.`;
    } catch (error) { $('study-message').textContent = error.message; }
  };
  $('study-note').oninput = () => {
    const study = active();
    if (study?.entries[selected]) { study.entries[selected].note = $('study-note').value.slice(0, 2000); persist(); }
  };
  $('study-title').oninput = () => {
    const study = active();
    if (study?.entries[selected]) { study.entries[selected].title = $('study-title').value.slice(0, 80); persist(); renderList(false); }
  };
  $('study-play').onclick = () => {
    const entry = active()?.entries[selected];
    if (!entry) return;
    pending.position = { fen: entry.fen, title: entry.title || 'Study position', note: entry.note || 'Play it out against Chessy.' };
    location.hash = '#learn';
  };
  $('study-remove').onclick = () => {
    const study = active();
    if (!study?.entries[selected]) return;
    study.entries.splice(selected, 1); selected = Math.max(0, selected - 1); persist(); show();
  };
  $('study-lines').onclick = async () => {
    const entry = active()?.entries[selected], button = $('study-lines'), out = $('study-lines-out');
    if (!entry) return;
    button.disabled = true; button.textContent = 'Looking…';
    try {
      const found = await engine.topLines({ fen: entry.fen, moves: [], count: 3 });
      const game = new Chess(entry.fen);
      out.replaceChildren(...found.map(({ move, score }) => {
        const san = game.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] })?.san; game.undo();
        return Object.assign(document.createElement('li'), { textContent: `${san} (${showScore(game.turn() === 'w' ? score : -score)})` });
      }));
      out.hidden = false;
    } catch { /* cancelled */ }
    button.textContent = 'Show the top 3 moves'; button.disabled = false;
  };
}

export function showStudy(payload = '') {
  db = data.load();
  if (payload) { // a shared link: offer it, never add it on its own
    try {
      const study = data.decode(payload);
      if (confirm(`Add the shared study “${study.name}” (${study.entries.length} positions) to yours?`)) {
        studyId = data.addShared(db, study).id; persist();
      }
    } catch (error) { toast('⚠️', 'Study', error.message); }
    history.replaceState(null, '', '#study');
  }
  show();
}

function show() {
  const study = active();
  studyId = study?.id ?? null;
  $('study-select').replaceChildren(...db.list.map(s => Object.assign(document.createElement('option'), { value: s.id, textContent: `${s.name} (${s.entries.length})`, selected: s.id === studyId })));
  $('study-empty').hidden = !!study;
  $('study-body').hidden = !study;
  $('study-lines-out').hidden = true;
  renderList(true);
}

function renderList(redraw) {
  const study = active();
  const entries = study?.entries ?? [];
  selected = Math.min(selected, Math.max(0, entries.length - 1));
  $('study-positions').replaceChildren(...entries.map((entry, index) => {
    const item = document.createElement('li');
    const button = Object.assign(document.createElement('button'), { type: 'button', textContent: entry.title || `Position ${index + 1}` });
    button.setAttribute('aria-pressed', String(index === selected));
    button.onclick = () => { selected = index; $('study-lines-out').hidden = true; renderList(true); };
    item.append(button);
    return item;
  }));
  $('study-detail').hidden = !entries.length;
  $('study-none').hidden = !!entries.length;
  if (redraw) {
    const entry = entries[selected];
    if (entry) { $('study-title').value = entry.title; $('study-note').value = entry.note; }
    draw();
  }
}

function draw() {
  const entry = active()?.entries[selected];
  const game = new Chess(entry?.fen);
  board.show({ game, orientation: entry ? orientation : 'w', movable: null });
}
