// The board editor: set up any position, then play it against Chessy, copy its FEN, or ask for the best moves.
import { Chess } from '/vendor/chess.js';
import { pieceElement } from './board.js';
import * as engine from './engine.js';
import * as tablebase from './tablebase.js';
import { showScore } from './analysis.js';
import { pending, settings } from './store.js';
import { copyText } from './modes.js';
import { addToStudy } from './study.js';

const $ = id => document.getElementById(id);
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
const FILES = 'abcdefgh';
let grid = [];            // 8 x 8, grid[0] is rank 8; each cell { color, type } or null
let tool = { color: 'w', type: 'p' }; // a piece, or { erase: true }
let flipped = false;

function fromPlacement(placement) {
  return placement.split('/').map(row => {
    const cells = [];
    for (const ch of row) {
      if (/\d/.test(ch)) cells.push(...Array(Number(ch)).fill(null));
      else cells.push({ color: ch === ch.toUpperCase() ? 'w' : 'b', type: ch.toLowerCase() });
    }
    return cells;
  });
}
const toPlacement = () => grid.map(row => {
  let text = '', empty = 0;
  for (const cell of row) {
    if (!cell) { empty++; continue; }
    if (empty) { text += empty; empty = 0; }
    text += cell.color === 'w' ? cell.type.toUpperCase() : cell.type;
  }
  return text + (empty || '');
}).join('/');

// The FEN as set up; castling rights only count where the king and rook really stand on their squares
export function editorFen() {
  const rights = ['K', 'Q', 'k', 'q'].filter(flag => {
    if (!document.querySelector(`[data-castle="${flag}"]`).checked) return false;
    const rank = flag === flag.toUpperCase() ? 7 : 0, color = flag === flag.toUpperCase() ? 'w' : 'b';
    const king = grid[rank][4], rook = grid[rank][flag.toLowerCase() === 'k' ? 7 : 0];
    return king?.color === color && king.type === 'k' && rook?.color === color && rook.type === 'r';
  }).join('') || '-';
  return `${toPlacement()} ${$('editor-turn').value} ${rights} - 0 1`;
}

// null when the position is playable, otherwise what is wrong with it
function problem(fen) {
  try { new Chess(fen); return null; } catch (error) {
    const text = String(error.message);
    return text.includes('king') ? 'Each side needs exactly one king, and the kings cannot touch.' :
      text.includes('check') ? 'The side that is not to move cannot be in check.' : 'That position is not valid.';
  }
}

function draw() {
  const board = $('editor-board');
  const squares = [];
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const rank = flipped ? 7 - r : r, file = flipped ? 7 - f : f;
    const square = document.createElement('button');
    square.type = 'button';
    square.className = `square ${(rank + file) % 2 ? 'dark' : 'light'}`;
    square.dataset.square = FILES[file] + (8 - rank);
    square.setAttribute('aria-label', square.dataset.square);
    const piece = grid[rank][file];
    if (piece) square.append(pieceElement(piece));
    square.onclick = () => { grid[rank][file] = tool.erase ? null : { ...tool }; changed(); };
    square.oncontextmenu = event => { event.preventDefault(); grid[rank][file] = null; changed(); };
    squares.push(square);
  }
  board.replaceChildren(...squares);
}

function drawPalette() {
  const items = [];
  for (const color of ['w', 'b']) for (const type of ['k', 'q', 'r', 'b', 'n', 'p']) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'tool';
    button.setAttribute('aria-pressed', String(!tool.erase && tool.color === color && tool.type === type));
    button.title = `${color === 'w' ? 'White' : 'Black'} ${({ k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' })[type]}`;
    button.append(pieceElement({ color, type }));
    button.onclick = () => { tool = { color, type }; drawPalette(); };
    items.push(button);
  }
  const eraser = Object.assign(document.createElement('button'), { type: 'button', className: 'tool', textContent: '⌫', title: 'Eraser' });
  eraser.setAttribute('aria-pressed', String(!!tool.erase));
  eraser.onclick = () => { tool = { erase: true }; drawPalette(); };
  items.push(eraser);
  $('editor-palette').replaceChildren(...items);
}

function changed() {
  draw();
  const fen = editorFen();
  $('editor-fen').value = fen;
  const bad = problem(fen);
  $('editor-message').textContent = bad ?? '';
  $('editor-message').className = `feedback${bad ? ' bad' : ''}`;
  $('editor-play').disabled = $('editor-lines').disabled = !!bad;
  $('editor-lines-out').hidden = true;
  $('editor-tb').hidden = true;
  if (!bad && tablebase.inTablebase(fen)) {
    tablebase.probe(fen).then(answer => {
      if (!answer || editorFen() !== fen) return;
      const best = answer.moves?.[0];
      $('editor-tb').textContent = `Tablebase: ${tablebase.describeResult(answer, fen.split(' ')[1])}.${best ? ` Best move: ${best.san}.` : ''}`;
      $('editor-tb').hidden = false;
    });
  }
}

function load(fen) {
  const parts = fen.trim().split(/\s+/);
  try {
    const game = new Chess(fen.trim().includes(' ') ? fen.trim() : `${parts[0]} w - - 0 1`);
    const [placement, turn, castling] = game.fen().split(' ');
    grid = fromPlacement(placement);
    $('editor-turn').value = turn;
    for (const box of document.querySelectorAll('[data-castle]')) box.checked = castling.includes(box.dataset.castle);
    changed();
  } catch {
    $('editor-message').textContent = 'That is not a valid FEN.';
    $('editor-message').className = 'feedback bad';
  }
}

export function showEditor() {
  if (!grid.length) { grid = fromPlacement(START); changed(); }
  drawPalette();
}

export function initEditor() {
  $('editor-clear').onclick = () => { grid = fromPlacement('8/8/8/8/8/8/8/8'); for (const box of document.querySelectorAll('[data-castle]')) box.checked = false; changed(); };
  $('editor-start').onclick = () => { grid = fromPlacement(START); $('editor-turn').value = 'w'; for (const box of document.querySelectorAll('[data-castle]')) box.checked = true; changed(); };
  $('editor-flip').onclick = () => { flipped = !flipped; draw(); };
  $('editor-turn').onchange = changed;
  for (const box of document.querySelectorAll('[data-castle]')) box.onchange = changed;
  $('editor-load').onclick = () => load($('editor-fen').value);
  $('editor-fen').onkeydown = event => { if (event.key === 'Enter') load($('editor-fen').value); };
  $('editor-copy').onclick = async () => {
    $('editor-copy').textContent = (await copyText(editorFen())) ? 'Copied!' : 'Could not copy';
    setTimeout(() => { $('editor-copy').textContent = 'Copy FEN'; }, 1500);
  };
  $('editor-add-study').onclick = () => { if (!problem(editorFen())) addToStudy({ fen: editorFen(), title: 'Editor position' }); };
  $('editor-play').onclick = () => {
    pending.position = { fen: editorFen(), title: 'Your position', note: 'Play it out against Chessy. Chessy shows its best move after each of yours.' };
    location.hash = '#learn';
  };
  $('editor-lines').onclick = async () => {
    const fen = editorFen(), button = $('editor-lines');
    button.disabled = true; button.textContent = 'Looking…';
    try {
      const found = await engine.topLines({ fen, moves: [], count: 3 });
      const game = new Chess(fen);
      const items = found.map(({ move, score }) => {
        const san = game.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] })?.san; game.undo();
        return `${san} (${showScore(game.turn() === 'w' ? score : -score)})`;
      });
      if (editorFen() === fen) $('editor-lines-out').replaceChildren(...items.map(text => Object.assign(document.createElement('li'), { textContent: text })));
      $('editor-lines-out').hidden = editorFen() !== fen;
    } catch { /* cancelled */ }
    button.textContent = 'Show the top 3 moves'; button.disabled = !!problem(editorFen());
  };
}
