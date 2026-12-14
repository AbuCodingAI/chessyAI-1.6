// The conversion trainer: you start a clearly winning position against Chessy and
// have to turn it into a win. After each move Chessy shows what it would have played.
import { Chess } from '/vendor/chess.js';
import { Board } from './board.js';
import * as engine from './engine.js';
import { winPercent, LABELS } from './analysis.js';
import { sound } from './store.js';

const $ = id => document.getElementById(id);
const other = color => color === 'w' ? 'b' : 'w';
const ARROW = '#15781b';

let board;
let open = false;
let session = null; // { fen, color, moves, last, over, busy, token, hint }
let token = 0; // a new position or a takeback cancels whatever the engine was doing

export const trainerOpen = () => open;

export function trainerCard() {
  const card = document.createElement('button');
  card.className = 'lesson-card';
  card.innerHTML = '<span>🏁</span><strong>Conversion trainer</strong><small>Start a winning position (+2 or +3) against Chessy and finish the job. Chessy shows its best move after each of yours, and you can take moves back.</small><em>Practice</em>';
  card.onclick = start;
  return card;
}

function start() {
  open = true;
  if (!board) {
    board = new Board($('trainer-board'), onMove);
    $('trainer-new').onclick = newPosition;
    $('trainer-takeback').onclick = takeback;
    $('trainer-back').onclick = () => { open = false; token++; $('trainer').hidden = true; $('lesson-list').hidden = false; };
    $('trainer-show-best').onchange = () => { if (session) { session.hint = null; render(); } };
  }
  showTrainer();
  if (!session) newPosition();
}

export function showTrainer() {
  $('lesson-list').hidden = true;
  $('lesson').hidden = true;
  $('trainer').hidden = false;
  if (session) render();
}

function say(text, bad = false) {
  $('trainer-feedback').textContent = text;
  $('trainer-feedback').className = bad ? 'feedback bad' : 'feedback';
}

function gameNow() {
  const game = new Chess(session.fen);
  for (const m of session.moves) game.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] });
  return game;
}

async function newPosition() {
  const mine = ++token;
  session = null;
  board.show({ game: new Chess(), orientation: 'w', movable: null });
  $('trainer-new').disabled = true;
  $('trainer-takeback').disabled = true;
  $('trainer-status').textContent = 'Finding a position…';
  say('');
  try {
    const found = await engine.generatePosition({
      target: Number($('trainer-target').value), color: $('trainer-color').value || undefined,
    });
    if (mine !== token) return;
    session = { fen: found.fen, color: found.winner, moves: [], last: null, over: false, busy: false, hint: null, advantage: found.advantage };
    say(`You are ${found.winner === 'w' ? 'White' : 'Black'}, about +${(found.advantage / 100).toFixed(1)} ahead. Convert it!`);
    render();
  } catch (error) {
    if (mine !== token) return;
    $('trainer-status').textContent = '';
    say(error.message, true);
  } finally {
    if (mine === token) $('trainer-new').disabled = false;
  }
}

function render() {
  const game = gameNow();
  const turn = game.turn();
  const mine = turn === session.color && !session.over && !session.busy;
  board.show({
    game, orientation: session.color, movable: mine ? session.color : null, lastMove: session.last,
    arrows: $('trainer-show-best').checked && session.hint ? [{ ...session.hint, color: ARROW }] : [],
  });
  $('trainer-takeback').disabled = session.busy || session.moves.length === 0;
  if (!session.over) {
    $('trainer-status').textContent = session.busy ? 'Chessy is thinking…' : turn === session.color ? 'Your move' : "Chessy's move";
  }
}

function finish(game) {
  session.over = true;
  let text;
  if (game.isCheckmate()) text = game.turn() === session.color ? 'Chessy checkmated you. The win slipped away.' : 'Checkmate! You converted the win. 🎉';
  else text = 'Draw. The advantage was not enough to win from here: use Take back to try another way.';
  $('trainer-status').textContent = 'Game over';
  say(text, !(game.isCheckmate() && game.turn() !== session.color));
  sound(game.isCheckmate() && game.turn() !== session.color ? 'end' : 'wrong');
}

async function onMove(move) {
  if (!session || session.busy || session.over) return;
  const mine = token;
  const before = session.moves.slice();
  const game = gameNow();
  const played = game.move({ from: move.from, to: move.to, promotion: move.promotion });
  if (!played) return;
  const uci = played.from + played.to + (played.promotion || '');
  session.moves.push(uci);
  session.last = { from: played.from, to: played.to };
  session.busy = true;
  session.hint = null;
  sound(played.captured ? 'capture' : 'move');
  render();
  $('trainer-status').textContent = 'Checking your move…';
  try {
    const [bestInfo, afterInfo] = game.isGameOver()
      ? [await engine.evaluate({ fen: session.fen, moves: before }), null]
      : await Promise.all([
        engine.evaluate({ fen: session.fen, moves: before }),
        engine.evaluate({ fen: session.fen, moves: session.moves, nodes: 150000 }),
      ]);
    if (mine !== token) return;
    const playedScore = afterInfo ? -afterInfo.score : game.isCheckmate() ? 32000 : 0;
    const loss = Math.max(0, winPercent(bestInfo.score) - winPercent(playedScore));
    const grade = uci === bestInfo.best ? 'best' : loss < 3 ? 'excellent' : loss < 7 ? 'good' : loss < 12 ? 'inaccuracy' : loss < 20 ? 'mistake' : 'blunder';
    const bestSan = bestInfo.best && bestInfo.best !== 'none' ? sanOf(before, bestInfo.best) : null;
    const text = grade === 'best' ? `${LABELS.best}: that was Chessy's top move.` :
      `${LABELS[grade]}.${bestSan ? ` Chessy would have played ${bestSan}.` : ''}`;
    say(text, ['inaccuracy', 'mistake', 'blunder'].includes(grade));
    if (bestInfo.best && bestInfo.best !== 'none' && grade !== 'best') {
      session.hint = { from: bestInfo.best.slice(0, 2), to: bestInfo.best.slice(2, 4) };
    }
    if (game.isGameOver()) { session.busy = false; render(); finish(game); return; }
    session.busy = true;
    render();
    const { move: reply } = await engine.botMove({ bot: 'max', moves: session.moves, fen: session.fen });
    if (mine !== token) return;
    session.moves.push(reply);
    session.last = { from: reply.slice(0, 2), to: reply.slice(2, 4) };
    session.busy = false;
    const now = gameNow();
    sound('move');
    render();
    if (now.isGameOver()) finish(now);
  } catch (error) {
    if (mine !== token) return;
    session.busy = false;
    say(error.message, true);
    render();
  }
}

function sanOf(moves, uci) {
  const game = new Chess(session.fen);
  for (const m of moves) game.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] });
  try { return game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san; } catch { return uci; }
}

// Back to your last turn: removes Chessy's reply and your move (or just your
// move, if Chessy has not answered)
function takeback() {
  if (!session || session.moves.length === 0) return;
  token++; // drop whatever the engine was doing
  session.busy = false;
  session.over = false;
  const game = gameNow();
  // if it is your turn, undo Chessy's reply as well as your move
  const undo = game.turn() === session.color ? 2 : 1;
  session.moves.splice(Math.max(0, session.moves.length - undo));
  const last = session.moves.at(-1);
  session.last = last ? { from: last.slice(0, 2), to: last.slice(2, 4) } : null;
  session.hint = null;
  say('Move taken back.');
  render();
}
