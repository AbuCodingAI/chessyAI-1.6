// The Quantum Chess screen
import { pieceElement } from './board.js';
import { newGame, play, targets, splitTargets, canQuark, quarkSquares, seenCheck, kingSquare, squareName, quarkTypes, fusions, FUSIONS, FLAVOURS, MAX_SPLIT, CHARM_BELOW } from './quantum/rules.js';
import { chooseMove, moveKey } from './quantum/ai.js';
import { notate, moveText } from './quantum/notation.js';
import { t } from './i18n.js';

const $ = id => document.getElementById(id);
const NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const SIGNS = { up: '↑', down: '↓', top: '⇈', bottom: '⇊', charm: '⇔', strange: '♘' };
const color = c => t(c === 'w' ? 'White' : 'Black');
// A sentence from the language file, with its {blanks} filled in
const say = (text, values = {}) => t(text).replace(/\{(\w+)\}/g, (_, name) => values[name]);
// What the rules say, in the player's language ("Three quarks fused into a rook." has the piece in it)
const rule = text => {
  const fused = /^Three quarks fused into a (\w+)\.$/.exec(text);
  return fused ? say('Three quarks fused. New piece: {piece}.', { piece: t(fused[1]) }) : t(text);
};

let state = newGame();
let opponent = 'easy';
let mode = 'move';
let from = null;    // the chosen piece
let picked = [];    // squares chosen for a split or a quark
let choosing = false; // waiting for the owner to say where a split piece really is
let note = '';
let record = []; // the moves in notation, shown only once the game is over
let timer = null;

const botTurn = () => opponent !== 'human' && state.turn === 'b';
const reset = () => { from = null; picked = []; choosing = false; };

function restart() {
  clearTimeout(timer);
  state = newGame();
  opponent = $('quantum-opponent').value;
  note = '';
  record = [];
  mode = 'move';
  reset();
  render();
}

// Called before `state` moves on. A refused try is not written down unless it lost the turn.
function keep(move, result) {
  if (!result.refused) record.push(notate(state, move, result.state));
  else if (result.state.turn !== state.turn) record.push('--');
}

function botMove(refused = []) {
  const reply = chooseMove(state, opponent, Math.random, refused);
  if (!reply) return;
  const result = play(state, reply);
  keep(reply, result);
  state = result.state;
  if (result.refused && botTurn()) return botMove([...refused, moveKey(reply)]);
  const played = reply.kind === 'move' ? say('Black played {from}–{to}.', { from: squareName(reply.from), to: squareName(reply.to) }) :
    say(`Black played a ${reply.kind} from {square}.`, { square: squareName(reply.from) });
  note = result.refused ? t('Black tried two illegal moves and lost the turn.') : `${played} ${rule(result.note)}`;
  render();
}

function commit(move) {
  const result = play(state, move);
  keep(move, result);
  state = result.state;
  note = rule(result.note);
  if (!result.refused) mode = 'move';
  reset();
  render();
  if (!state.over && botTurn()) timer = setTimeout(botMove, 350);
}

// The squares that can be tapped next
function choices() {
  if (state.over || botTurn() || from === null) return [];
  if (choosing) return picked;
  if (mode === 'split') return splitTargets(state, from, picked[0]);
  if (mode === 'quark') return quarkSquares(state, from);
  if (mode === 'fuse') { // the rest of a set of three; with all three chosen, where the piece appears
    const chosen = [from, ...picked];
    const sets = fusions(state).filter(set => chosen.every(sq => set.includes(sq)));
    return chosen.length < 3 ? [...new Set(sets.flat())].filter(sq => !chosen.includes(sq)) : sets.map(set => set[0]);
  }
  return targets(state, from);
}

function tap(sq) {
  if (state.over || botTurn()) return;
  const piece = state.board[sq];
  if (choices().includes(sq)) {
    if (mode === 'fuse') {
      if (picked.length === 2) return commit({ kind: 'fuse', from: sq, others: [from, ...picked].filter(s => s !== sq), into: $('quantum-into').value });
      picked.push(sq);
      return render();
    }
    if (mode === 'move') return commit({ kind: 'move', from, to: sq });
    if (mode === 'quark') return commit({ kind: 'quark', from, flavours: [0, 1, 2].map(i => $(`quark-${i}`).value) });
    if (choosing) return commit({ kind: 'split', from, to: picked, real: sq });
    picked.push(sq);
    if (picked.length === 2) {
      if (!state.board[from].real) return commit({ kind: 'split', from, to: picked });
      choosing = true;
    }
  } else {
    reset();
    if (piece?.c === state.turn) {
      if (mode === 'quark' && !canQuark(state, sq)) note = t('That piece cannot be quarked: it needs an empty square both left and right of it, and pawns, kings, quarks and split pieces never can.');
      else if (mode === 'split' && splitTargets(state, sq).length < 2) note = say('That piece cannot split: it needs two empty squares to go to, at most {n} places in all, and kings never split.', { n: MAX_SPLIT });
      else if (mode === 'fuse' && !fusions(state).some(set => set.includes(sq))) note = t('Fusing takes three of your quarks of different types, none of them split.');
      else { from = sq; note = ''; }
    }
  }
  render();
}

function instruction() {
  if (state.over) return state.winner ? say('Checkmate. {who} wins.', { who: color(state.winner) }) : t('Draw.');
  if (botTurn()) return t('Black is thinking…');
  const who = color(state.turn);
  if (choosing) return opponent === 'human' ? say('Other player, look away. {who}: tap where the piece really is.', { who }) : t('Tap the square where your piece really is. It stays secret.');
  if (from === null) return `${seenCheck(state) ? `${t('Check!')} ` : ''}${say(mode === 'move' ? '{who} to move. Tap a piece.' : `{who} to move. Tap a piece to ${mode}.`, { who })}`;
  if (mode === 'fuse') return picked.length < 2 ? say('{who}: tap quarks of two other types ({n} of 3 chosen).', { who, n: picked.length + 1 }) :
    say('{who}: choose the new piece, then tap the one of the three squares where it appears.', { who });
  if (mode === 'split') return say('{who}: tap two empty squares ({n} chosen).', { who, n: picked.length });
  if (mode === 'quark') return quarkTypes(state).includes('charm') ? say('{who}: pick three different types, then tap a highlighted square.', { who }) :
    say('{who}: pick three different types (charm needs fewer than {n} pieces), then tap a highlighted square.', { who, n: CHARM_BELOW });
  return say('{who}: tap where to go.', { who });
}

function render() {
  const open = choices();
  const checked = seenCheck(state) ? kingSquare(state, state.turn) : -1;
  const squares = [];
  for (let row = 7; row >= 0; row--) {
    for (let file = 0; file < 8; file++) {
      const sq = row * 8 + file;
      const piece = state.board[sq];
      const square = document.createElement('div');
      square.className = `square ${(file + row) % 2 ? 'light' : 'dark'}`;
      square.dataset.square = squareName(sq);
      square.tabIndex = 0;
      square.setAttribute('role', 'button');
      let label = squareName(sq);
      if (sq === from) square.classList.add('selected');
      if (sq === checked) square.classList.add('check');
      if (picked.includes(sq)) square.classList.add(mode === 'fuse' ? 'selected' : 'hint');
      if (open.includes(sq)) square.classList.add(piece ? 'capture' : 'target');
      if (piece) {
        const quark = piece.t in FLAVOURS;
        const element = quark ?
          Object.assign(document.createElement('span'), { className: `piece quark ${piece.c}`, title: say('{quark} quark: {rule}', { quark: t(piece.t), rule: t(FLAVOURS[piece.t]) }) }) :
          pieceElement({ color: piece.c, type: piece.t });
        if (quark) element.append(Object.assign(document.createElement('b'), { textContent: SIGNS[piece.t] }),
          Object.assign(document.createElement('small'), { textContent: t(piece.t) }));
        square.append(element);
        const side = color(piece.c).toLowerCase();
        label += `, ${quark ? say('{quark} quark, {side}', { quark: t(piece.t), side }) : say('{piece}, {side}', { piece: t(NAMES[piece.t]), side })}`;
        if (piece.group) {
          element.classList.add('unsure');
          const chance = `${Math.round(piece.p * 100)}%`;
          square.append(Object.assign(document.createElement('span'), { className: 'chance', textContent: chance }));
          label += `, ${chance}`;
          // Against the computer you may see where your own piece really is
          if (opponent !== 'human' && piece.c === 'w' && piece.real) square.classList.add('real');
        }
      }
      square.setAttribute('aria-label', label);
      square.onclick = () => tap(sq);
      square.onkeydown = event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        tap(sq);
        $('quantum-board').querySelector(`[data-square="${squareName(sq)}"]`)?.focus();
      };
      squares.push(square);
    }
  }
  $('quantum-board').replaceChildren(...squares);
  $('quantum-status').textContent = instruction();
  $('quantum-note').textContent = note;
  $('quantum-record').hidden = !state.over;
  $('quantum-moves').textContent = state.over ? moveText(record) : '';
  $('quantum-flavours').hidden = mode !== 'quark';
  $('quantum-fuse').hidden = mode !== 'fuse';
  const allowed = quarkTypes(state);
  const selects = [...$('quantum-flavours').children];
  for (const select of selects) {
    for (const option of select.options) option.disabled = !allowed.includes(option.value);
    if (!allowed.includes(select.value)) select.value = select.dataset.was = allowed.find(f => selects.every(s => s.value !== f));
  }
  for (const button of document.querySelectorAll('[data-quantum-mode]')) button.setAttribute('aria-pressed', button.dataset.quantumMode === mode);
}

export function initQuantum() {
  $('quantum-into').append(...Object.entries(FUSIONS).map(([type, name]) => new Option(t(name), type)));
  $('quantum-flavours').append(...[0, 1, 2].map(i => {
    const select = Object.assign(document.createElement('select'), { id: `quark-${i}`, ariaLabel: t(['Left quark', 'Middle quark', 'Right quark'][i]) });
    select.append(...Object.keys(FLAVOURS).map(f => new Option(t(f), f)));
    select.selectedIndex = [0, 2, 5][i];
    select.dataset.was = select.value;
    // the three must differ: whichever had this type takes the one just given up
    select.onchange = () => {
      for (const other of $('quantum-flavours').children) {
        if (other !== select && other.value === select.value) other.value = other.dataset.was = select.dataset.was;
      }
      select.dataset.was = select.value;
    };
    return select;
  }));
  for (const button of document.querySelectorAll('[data-quantum-mode]')) {
    button.onclick = () => { mode = button.dataset.quantumMode; if (!choosing) reset(); render(); };
  }
  $('quantum-new').onclick = restart;
  $('quantum-copy').onclick = () => navigator.clipboard.writeText(moveText(record)).then(
    () => { $('quantum-copy').textContent = t('Copied'); setTimeout(() => { $('quantum-copy').textContent = t('Copy moves'); }, 1500); });
  $('quantum-opponent').onchange = restart;
}

export const showQuantum = () => render();
