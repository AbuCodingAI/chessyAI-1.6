// The Openings tab of Learn: every named opening (lichess-org/chess-openings, CC0), searchable, with the moves to
// step through on a board and a button to play on from there against Chessy.
import { Chess } from '/vendor/chess.js';
import { Board } from './board.js';
import { pending } from './store.js';
import { copyText } from './modes.js';

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...children) => { const n = Object.assign(document.createElement(tag), props); n.append(...children); return n; };

let lines = null; // [{ eco, name, family, moves: [san] }]
let board = null;
let chosen = null; // { line, ply, fens }
let family = null; // the family whose lines are listed, or null for the list of families

// "B90 Sicilian Defense: Najdorf Variation" lines grouped by what is before the colon
export const familyOf = name => name.split(':')[0].trim();
export const movesOf = pgn => pgn.replace(/\d+\.(\.\.)?/g, ' ').split(/\s+/).filter(Boolean);

export function initOpenings() {
  $('op-search').oninput = list;
  $('op-back').onclick = () => { chosen = null; list(); };
  $('op-first').onclick = () => go(0);
  $('op-prev').onclick = () => go(chosen.ply - 1);
  $('op-next').onclick = () => go(chosen.ply + 1);
  $('op-last').onclick = () => go(chosen.line.moves.length);
  $('op-copy').onclick = () => copyText(chosen.line.pgn).then(() => { $('op-note').textContent = 'Copied.'; });
  $('op-play').onclick = () => {
    const fen = chosen.fens[chosen.ply];
    pending.position = { fen, title: chosen.line.name, note: `The ${chosen.line.name} (${chosen.line.eco}). Play on from here; Chessy shows its best move after each of yours.` };
    location.hash = '#learn';
  };
}

export async function showOpenings() {
  board ||= new Board($('op-board'), () => {});
  if (!lines) {
    $('op-sub').textContent = 'Loading…';
    try {
      const rows = await (await fetch('/data/opening-index.json')).json();
      lines = rows.map(([eco, name, pgn]) => ({ eco, name, pgn, family: familyOf(name), moves: movesOf(pgn) }));
    } catch {
      $('op-sub').textContent = 'The opening list could not be loaded. Check your connection.';
      return;
    }
    $('op-sub').textContent = 'Every named opening from the Lichess opening list. Pick one to step through its moves.';
  }
  if (chosen) paint(); else { board.show({ game: new Chess(), orientation: 'w', movable: null }); list(); }
}

function list() {
  chosen = null;
  $('op-detail').hidden = true;
  $('op-list').hidden = false;
  const text = $('op-search').value.trim().toLowerCase();
  let shown;
  if (text) { // a search looks through every line
    shown = lines.filter(l => l.name.toLowerCase().includes(text) || l.eco.toLowerCase() === text || l.pgn.toLowerCase().includes(text)).slice(0, 60)
      .map(l => ({ label: `${l.eco} ${l.name}`, small: l.moves.slice(0, 8).join(' '), onclick: () => choose(l) }));
    family = null;
  } else if (family) {
    shown = [{ label: '← All openings', onclick: () => { family = null; list(); } },
      ...lines.filter(l => l.family === family).map(l => ({ label: `${l.eco} ${l.name}`, small: l.moves.join(' '), onclick: () => choose(l) }))];
  } else {
    const groups = new Map();
    for (const l of lines) groups.set(l.family, [...(groups.get(l.family) ?? []), l]);
    shown = [...groups].map(([name, members]) => ({ label: name, small: `${members[0].eco} · ${members.length} line${members.length > 1 ? 's' : ''}`, onclick: () => { family = name; list(); } }));
  }
  $('op-title').textContent = family ?? 'Openings';
  $('op-list').replaceChildren(...shown.map(item => el('button', { type: 'button', className: 'found-game', onclick: item.onclick }, el('b', { textContent: item.label }), item.small ? el('small', { textContent: item.small }) : '')));
  if (!shown.length) $('op-list').append(el('p', { className: 'muted', textContent: 'No openings match.' }));
}

function choose(line) {
  const game = new Chess();
  const fens = [game.fen()], squares = [];
  for (const san of line.moves) { const m = game.move(san); fens.push(game.fen()); squares.push({ from: m.from, to: m.to }); }
  chosen = { line, ply: line.moves.length, fens, squares };
  $('op-list').hidden = true;
  $('op-detail').hidden = false;
  $('op-title').textContent = line.name;
  $('op-note').textContent = '';
  paint();
}

const go = ply => { chosen.ply = Math.max(0, Math.min(chosen.line.moves.length, ply)); paint(); };

function paint() {
  const { line, ply, fens, squares } = chosen;
  board.show({ game: new Chess(fens[ply]), orientation: 'w', movable: null, lastMove: ply ? squares[ply - 1] : null });
  $('op-moves').textContent = `${line.eco}  ${line.moves.map((san, i) => `${i % 2 ? '' : `${i / 2 + 1}. `}${san}`).join(' ')}`;
  $('op-first').disabled = $('op-prev').disabled = ply === 0;
  $('op-next').disabled = $('op-last').disabled = ply === line.moves.length;
}
