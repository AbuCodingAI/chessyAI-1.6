// The Quantum Chess bot: a small alpha-beta search. It plays fair: it never looks at which square of a
// split piece is real, and counts each square for its share of the piece.
import { play, targets, seenTargets, splitTargets, canQuark, quarkTypes, fusions } from './rules.js';

const VALUE = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000, up: 330, down: 300, top: 330, bottom: 230, charm: 260, strange: 300 };
const DEPTH = { easy: 1, medium: 2, hard: 3 };
const NOISE = { easy: 120, medium: 25, hard: 5 };
const pick = (list, random) => list[Math.floor(random() * list.length)];

function score(state) {
  let total = 0;
  state.board.forEach((piece, sq) => {
    if (!piece) return;
    const centre = 7 - Math.abs((sq & 7) - 3.5) - Math.abs((sq >> 3) - 3.5);
    total += (piece.c === state.turn ? 1 : -1) * (VALUE[piece.t] * piece.p + (piece.t === 'k' ? -centre : centre) * 4);
  });
  return total;
}

function moves(state, find = seenTargets) {
  const list = [];
  state.board.forEach((piece, from) => {
    if (piece?.c !== state.turn) return;
    for (const to of find(state, from)) list.push({ kind: 'move', from, to, order: state.board[to] ? VALUE[state.board[to].t] : 0 });
  });
  return list.sort((a, b) => b.order - a.order);
}

function search(state, depth, alpha, beta) {
  if (state.over) return state.winner ? -100000 - depth : 0;
  let list = moves(state);
  if (depth <= 0) { // look at captures only until things are quiet
    const stand = score(state);
    if (stand >= beta || depth <= -2) return stand;
    alpha = Math.max(alpha, stand);
    list = list.filter(m => m.order);
  }
  for (const move of list) {
    const value = -search(play(state, move, { blind: true }).state, depth - 1, -beta, -alpha);
    if (value >= beta) return value;
    alpha = Math.max(alpha, value);
  }
  return alpha;
}

// `refused` are moves the umpire has already turned down this turn
export const moveKey = move => `${move.kind} ${move.from} ${move.to ?? ''} ${move.others ?? ''}`;

export function chooseMove(state, level = 'medium', random = Math.random, refused = []) {
  let list = moves(state);
  if (!list.length) list = moves(state, targets);
  // A few splits and quarks to weigh against the ordinary moves (all of them if there is nothing else)
  const must = !list.length;
  state.board.forEach((piece, from) => {
    if (piece?.c !== state.turn) return;
    const open = splitTargets(state, from);
    if (open.length >= 2 && (must || random() < 0.4)) {
      const a = pick(open, random), b = pick(splitTargets(state, from, a), random);
      list.push({ kind: 'split', from, to: [a, b], real: random() < 0.5 ? a : b });
    }
    if (canQuark(state, from) && (must || random() < 0.25)) {
      const left = quarkTypes(state);
      list.push({ kind: 'quark', from, flavours: [0, 1, 2].map(() => left.splice(Math.floor(random() * left.length), 1)[0]) });
    }
  });
  const sets = fusions(state);
  if (sets.length && (must || random() < 0.5)) {
    const [from, ...others] = pick(sets, random);
    for (const into of ['n', 'b', 'r']) list.push({ kind: 'fuse', from, others, into });
  }
  let best = null, bestValue = -Infinity;
  for (const move of list) {
    if (refused.includes(moveKey(move))) continue;
    // Splits and quarks must be clearly worth a turn
    const cost = move.kind === 'split' ? 15 : move.kind === 'quark' ? 120 : 0;
    const next = play(state, move, { blind: true }).state;
    const value = -search(next, DEPTH[level] - 1, -Infinity, -(bestValue - NOISE[level])) - cost + random() * NOISE[level];
    if (value > bestValue) { best = move; bestValue = value; }
  }
  return best;
}
