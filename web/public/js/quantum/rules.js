// Quantum Chess, Chessy's rules. Squares are 0 (a1) to 63 (h8).
//
// A piece is { c: 'w'|'b', t, group, p, real, moved }. t is p n b r q k, or a quark flavour.
// A split piece has a `group` shared by the squares it may be on (at most 4). Its owner secretly
// chose which one is `real`. Solid pieces have group null, p 1 and real true.
//
// An umpire decides what is legal from where the pieces really are: empty split squares block nothing
// and give no check. A move that might be legal can be tried; if it is not, the player is told and may
// try once more. A second refusal loses the turn.

export const FLAVOURS = {
  up: 'Slides straight forward or sideways.',
  down: 'Slides straight backward or sideways.',
  top: 'Slides forward: straight or diagonally.',
  bottom: 'Slides backward: straight or diagonally.',
  charm: 'Jumps to the mirror square (left–right or top–bottom) of any other piece.',
  strange: 'Jumps like a knight.',
};
export const MAX_SPLIT = 4;
export const CHARM_BELOW = 16; // charm quarks can only be made with fewer pieces than this on the board

const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const STRAIGHT = [[1, 0], [0, -1], [-1, 0], [0, 1]];
const DIAGONAL = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
const ALL = [...STRAIGHT, ...DIAGONAL];

const offset = (sq, df, dr) => {
  const file = (sq & 7) + df, rank = (sq >> 3) + dr;
  return file >= 0 && file < 8 && rank >= 0 && rank < 8 ? rank * 8 + file : -1;
};
export const squareName = sq => 'abcdefgh'[sq & 7] + ((sq >> 3) + 1);
export const squareIndex = name => 'abcdefgh'.indexOf(name[0]) + 8 * (name[1] - 1);
const solid = (c, t) => ({ c, t, group: null, p: 1, real: true, moved: false });

export function newGame() {
  const board = Array(64).fill(null);
  ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'].forEach((t, file) => {
    board[file] = solid('w', t);
    board[8 + file] = solid('w', 'p');
    board[48 + file] = solid('b', 'p');
    board[56 + file] = solid('b', t);
  });
  return { board, turn: 'w', winner: null, over: false, quiet: 0, groups: 0, tried: 0 };
}

export const copy = state => ({ ...state, board: state.board.map(piece => piece && { ...piece }) });

// Where the piece on `from` can go by the way it moves, before thinking about kings
function reach(state, from) {
  const { board } = state;
  const piece = board[from];
  if (!piece) return [];
  const out = [];
  const forward = piece.c === 'w' ? 1 : -1;
  const open = to => to >= 0 && board[to]?.c !== piece.c;
  const slide = directions => {
    for (const [df, dr] of directions) {
      for (let to = offset(from, df, dr); to >= 0; to = offset(to, df, dr)) {
        if (open(to)) out.push(to);
        if (board[to]) break;
      }
    }
  };
  const step = directions => {
    for (const [df, dr] of directions) {
      const to = offset(from, df, dr);
      if (open(to)) out.push(to);
    }
  };
  switch (piece.t) {
    case 'p': {
      // Forward, teleporting over any pawns in the way (they do not use up a step)
      let steps = (from >> 3) === (piece.c === 'w' ? 1 : 6) ? 2 : 1;
      for (let to = offset(from, 0, forward); to >= 0 && steps; to = offset(to, 0, forward)) {
        if (board[to]?.t === 'p') continue;
        if (board[to]) break;
        out.push(to);
        steps--;
      }
      for (const df of [-1, 1]) {
        const to = offset(from, df, forward);
        if (to >= 0 && board[to] && board[to].c !== piece.c) out.push(to);
      }
      break;
    }
    case 'n': case 'strange': step(KNIGHT); break;
    case 'b': slide(DIAGONAL); break;
    case 'r': slide(STRAIGHT); break;
    case 'q': slide(ALL); break;
    case 'up': slide([[0, forward], [1, 0], [-1, 0]]); break;
    case 'down': slide([[0, -forward], [1, 0], [-1, 0]]); break;
    case 'top': slide([[0, forward], [1, forward], [-1, forward]]); break;
    case 'bottom': slide([[0, -forward], [1, -forward], [-1, -forward]]); break;
    case 'charm':
      for (let sq = 0; sq < 64; sq++) {
        if (sq === from || !board[sq]) continue;
        for (const to of [sq ^ 7, sq ^ 56]) if (to !== from && open(to) && !out.includes(to)) out.push(to);
      }
      break;
    case 'k': {
      step(ALL);
      const home = piece.c === 'w' ? 4 : 60;
      if (from !== home || piece.moved) break;
      for (const [corner, to, between] of [[home + 3, home + 2, [1, 2]], [home - 4, home - 2, [-1, -2, -3]]]) {
        const rook = board[corner];
        if (rook && rook.t === 'r' && rook.c === piece.c && !rook.moved && !rook.group && between.every(d => !board[home + d])) out.push(to);
      }
      break;
    }
  }
  return out;
}

const lastRank = (piece, to) => piece.t === 'p' && (to >> 3) === (piece.c === 'w' ? 7 : 0);

// A charm quark never threatens a king
const attacked = (board, sq, by) =>
  board.some((piece, from) => piece?.c === by && piece.t !== 'charm' && mayReach(piece.t, from, sq) && reach({ board }, from).includes(sq));

// A quick look at the geometry, to skip pieces that could never get there
function mayReach(t, from, to) {
  const df = Math.abs((to & 7) - (from & 7)), dr = Math.abs((to >> 3) - (from >> 3));
  if (t === 'n' || t === 'strange') return df * dr === 2;
  if (t === 'k') return df <= 1 && dr <= 1;
  if (t === 'p') return df === 1 && dr === 1;
  return !df || !dr || df === dr;
}

const other = c => (c === 'w' ? 'b' : 'w');
export const kingSquare = (state, c) => state.board.findIndex(piece => piece?.t === 'k' && piece.c === c);
const kingAttacked = (board, c) => attacked(board, kingSquare({ board }, c), other(c));

// Three ways of looking at the board:
const truth = board => board.map(piece => (piece && !piece.real ? null : piece));   // where the pieces really are
// what might be so: the other side's split pieces stand in the way but may not be there to give check
const hopeful = (board, c) => board.map(piece => (piece?.group && piece.c !== c ? { ...piece, t: 'charm' } : piece));
// and `board` itself, every split square taken at its word: how the computer thinks, since it may not peek

export const inCheck = (state, c = state.turn) => kingAttacked(truth(state.board), c);
// What the players are shown: a decoy sets off the check warning too, so the warning gives nothing away
export const seenCheck = state => kingAttacked(state.board, state.turn);

// Is the mover's king safe on `board` with the piece on `from` put on the squares `to` instead?
function safe(board, piece, from, to) {
  const next = [...board];
  next[from] = null;
  for (const sq of to) next[sq] = piece;
  return !kingAttacked(next, piece.c);
}

// May `piece` go from `from` to `to`, judged against the board `view`?
function allowed(view, piece, from, to) {
  if (view[to]?.t === 'k') return false;
  // no castling out of or through check
  if (piece.t === 'k' && Math.abs(to - from) === 2 &&
      (kingAttacked(view, piece.c) || !safe(view, piece, from, [(from + to) / 2]))) return false;
  return safe(view, piece, from, [to]);
}

// Every destination that could be open, whatever is really on the split squares
function possible(state, from) {
  const piece = state.board[from];
  if (!piece) return [];
  const clear = state.board.map((p, sq) => (p?.group && sq !== from ? null : p));
  return [...new Set([...reach(state, from), ...reach({ board: clear }, from)])].filter(to => state.board[to]?.c !== piece.c);
}

// The moves a player may try
export function targets(state, from) {
  const piece = state.board[from];
  if (!piece) return [];
  const view = hopeful(state.board, piece.c);
  return possible(state, from).filter(to => allowed(view, piece, from, to));
}

// The moves that are safe even if every split piece is where it might be (for the computer)
export const seenTargets = (state, from) => state.board[from] ?
  reach(state, from).filter(to => allowed(state.board, state.board[from], from, to)) : [];

// Two squares are needed: with `first` given, the choices for the second
const pairs = (open, ok, first) => first !== undefined ?
  open.filter(b => open.includes(first) && b !== first && ok(first, b)) :
  open.filter(a => open.some(b => b !== a && ok(a, b)));

export function splitTargets(state, from, first) {
  const piece = state.board[from];
  if (!piece || piece.t === 'k' || members(state, piece.group).length >= MAX_SPLIT) return [];
  const view = hopeful(state.board, piece.c);
  const open = possible(state, from).filter(to => !state.board[to] && !lastRank(piece, to));
  return pairs(open, (a, b) => safe(view, piece, from, [a]) || safe(view, piece, from, [b]), first);
}

export const members = (state, group) => group === null ? [] :
  state.board.flatMap((piece, sq) => piece?.group === group ? [sq] : []);

// A split piece counts once, however many squares it may be on
export const pieceCount = state => new Set(state.board.flatMap((piece, sq) => (piece ? [piece.group ? `g${piece.group}` : sq] : []))).size;

// The quark types that can be made now; one quarking makes three different ones
export const quarkTypes = state => Object.keys(FLAVOURS).filter(f => f !== 'charm' || pieceCount(state) < CHARM_BELOW);

// Quarking needs the squares to the left and right both empty: the quarks take left, middle and right
export function quarkSquares(state, from) {
  const piece = state.board[from];
  if (!piece || piece.t === 'k' || piece.t === 'p' || piece.t in FLAVOURS || piece.group) return [];
  const sides = [offset(from, -1, 0), offset(from, 1, 0)];
  if (sides.some(sq => sq < 0 || state.board[sq])) return [];
  return safe(hopeful(state.board, piece.c), piece, from, [from, ...sides]) ? sides : [];
}

export const canQuark = (state, from) => quarkSquares(state, from).length > 0;

// Three of your own quarks of different types, none of them split, fuse into one of these
export const FUSIONS = { n: 'knight', b: 'bishop', r: 'rook' };
const fusible = (state, sq) => { const piece = state.board[sq]; return !!piece && piece.c === state.turn && piece.t in FLAVOURS && !piece.group; };
const three = (state, squares) => new Set(squares).size === 3 && squares.every(sq => fusible(state, sq)) &&
  new Set(squares.map(sq => state.board[sq].t)).size === 3;

// May these three fuse, the new piece appearing on the first of them?
function safeFusion(view, [to, ...others], c) {
  const next = [...view];
  for (const sq of others) next[sq] = null;
  next[to] = solid(c, 'n'); // which piece it becomes makes no difference to its own king
  return !kingAttacked(next, c);
}
export const canFuse = (state, squares) => three(state, squares) && safeFusion(hopeful(state.board, state.turn), squares, state.turn);

// Every set of three that could fuse, each square taking a turn as the one where the piece appears
export function fusions(state) {
  const quarks = state.board.flatMap((piece, sq) => (fusible(state, sq) ? [sq] : []));
  const out = [];
  quarks.forEach((a, i) => quarks.slice(i + 1).forEach((b, j) => quarks.slice(i + j + 2).forEach(c => {
    for (const squares of [[a, b, c], [b, a, c], [c, a, b]]) if (canFuse(state, squares)) out.push(squares);
  })));
  return out;
}

// The umpire: is this move, which may be tried, really legal?
function reallyLegal(state, move) {
  const piece = state.board[move.from];
  const real = truth(state.board);
  real[move.from] = piece;
  // the way there must be open; the destination may hold what it seems to, or turn out to be empty
  const open = to => {
    const seen = [...real];
    seen[to] = state.board[to];
    return reach({ board: seen }, move.from).includes(to) || reach({ board: real }, move.from).includes(to);
  };
  const stays = () => !kingAttacked(truth(state.board), piece.c); // moving a decoy changes nothing
  if (move.kind === 'fuse') return safeFusion(real, [move.from, ...move.others], piece.c);
  if (move.kind === 'quark') return safe(real, piece, move.from, [move.from, ...quarkSquares(state, move.from)]);
  if (move.kind === 'split') return move.to.every(open) && (piece.real ? safe(real, piece, move.from, [move.real]) : stays());
  if (!open(move.to)) return false;
  if (!piece.real) return stays();
  return allowed(real, piece, move.from, move.to);
}

function hasAction(state) {
  const mine = state.board.flatMap((piece, sq) => piece?.c === state.turn ? [sq] : []);
  return fusions(state).some(([from, ...others]) => reallyLegal(state, { kind: 'fuse', from, others })) ||
    mine.some(from => targets(state, from).some(to => reallyLegal(state, { kind: 'move', from, to }))) ||
    mine.some(from => (canQuark(state, from) && reallyLegal(state, { kind: 'quark', from })) ||
      splitTargets(state, from).some(a => splitTargets(state, from, a).some(b => reallyLegal(state, { kind: 'split', from, to: [a, b], real: a }))));
}

// After a turn: is it checkmate, stalemate or a draw?
function judge(state, mover, blind) {
  const stuck = blind ?
    !state.board.some((p, sq) => p?.c === state.turn && seenTargets(state, sq).length) : !hasAction(state);
  if (stuck) {
    state.over = true;
    if (blind ? seenCheck(state) : inCheck(state)) state.winner = mover;
  } else if (state.quiet >= 150 || state.board.every(p => !p || p.t === 'k')) state.over = true;
}

// A square turns out to be empty: the other squares of the piece become likelier
function vanish(state, sq) {
  const { group } = state.board[sq];
  state.board[sq] = null;
  const rest = members(state, group);
  const total = rest.reduce((sum, s) => sum + state.board[s].p, 0);
  for (const s of rest) state.board[s].p /= total;
  if (rest.length === 1) Object.assign(state.board[rest[0]], { group: null, p: 1, real: true });
}

// The piece on `sq` is certainly there: its other squares empty
function collapse(state, sq) {
  for (const s of members(state, state.board[sq].group)) if (s !== sq) state.board[s] = null;
  Object.assign(state.board[sq], { group: null, p: 1, real: true });
}

// Plays a move and returns { state, note, refused }. A move is
//   { kind: 'move', from, to }
//   { kind: 'split', from, to: [a, b], real }      real: which of the two, when the piece really is on `from`
//   { kind: 'quark', from, flavours: [left, middle, right] }
//   { kind: 'fuse', from, others: [a, b], into }              the new piece appears on `from`
// `blind` is for the computer's thinking: it may not know which square is real, so it never looks.
export function play(before, move, { blind = false } = {}) {
  const state = copy(before);
  const { board } = state;
  const piece = board[move.from];
  if (before.over || !piece || piece.c !== before.turn) throw new Error('not your move');
  let note = '';
  state.quiet++;
  if (!blind) {
    const offered =
      move.kind === 'move' ? targets(before, move.from).includes(move.to) :
      move.kind === 'split' ? splitTargets(before, move.from, move.to[0]).includes(move.to[1]) :
      move.kind === 'fuse' ? canFuse(before, [move.from, ...move.others]) : canQuark(before, move.from);
    if (!offered) throw new Error('that cannot be tried');
    if (move.kind === 'split' && piece.real && !move.to.includes(move.real)) throw new Error('choose where the piece really is');
    if (!reallyLegal(before, move)) {
      if (!before.tried) return { state: { ...state, quiet: before.quiet, tried: 1 }, note: 'Not legal: something you cannot see is in the way. You have one more try.', refused: true };
      state.turn = other(before.turn);
      state.tried = 0;
      judge(state, before.turn, false);
      return { state, note: 'Not legal again: the turn is lost.', refused: true };
    }
  }
  if (move.kind === 'fuse') {
    if (!three(before, [move.from, ...move.others]) || !(move.into in FUSIONS)) throw new Error('cannot fuse those');
    for (const sq of move.others) board[sq] = null;
    board[move.from] = { ...solid(piece.c, move.into), moved: true };
    state.quiet = 0;
    note = `Three quarks fused into a ${FUSIONS[move.into]}.`;
  } else if (move.kind === 'quark') {
    const sides = quarkSquares(before, move.from);
    if (!sides.length || move.flavours.length !== 3 || new Set(move.flavours).size !== 3 ||
        !move.flavours.every(f => quarkTypes(before).includes(f))) throw new Error('cannot quark that');
    [sides[0], move.from, sides[1]].forEach((sq, i) => { board[sq] = { ...solid(piece.c, move.flavours[i]), moved: true }; });
    state.quiet = 0;
    note = 'A piece broke into three quarks.';
  } else if (move.kind === 'split') {
    const [a, b] = move.to;
    const group = piece.group ?? ++state.groups;
    board[move.from] = null;
    for (const to of move.to) board[to] = { ...piece, group, p: piece.p / 2, real: piece.real && move.real === to, moved: true };
    note = 'A piece split in two.';
  } else {
    const victim = board[move.to];
    if (piece.t === 'p' || victim) state.quiet = 0;
    // Capturing and promoting are measurements: they only happen if the piece is really there
    if (!blind && piece.group && !piece.real && (victim || lastRank(piece, move.to))) {
      vanish(state, move.from);
      note = 'The attacker was not really there, so it vanished.';
    } else {
      if (!blind && (victim || lastRank(piece, move.to)) && piece.group) collapse(state, move.from);
      if (victim) {
        if (!blind && victim.group && !victim.real) {
          vanish(state, move.to);
          note = 'Wrong square: nothing was there to capture.';
        } else if (!blind && victim.group) {
          collapse(state, move.to);
          note = 'Found it: the split piece is captured.';
        }
      }
      const mover = { ...board[move.from], moved: true };
      board[move.from] = null;
      board[move.to] = mover;
      if (lastRank(mover, move.to)) mover.t = 'q';
      if (mover.t === 'k' && Math.abs(move.to - move.from) === 2) {
        const corner = move.to > move.from ? move.from + 3 : move.from - 4;
        board[(move.from + move.to) / 2] = { ...board[corner], moved: true };
        board[corner] = null;
      }
    }
  }
  state.turn = other(before.turn);
  state.tried = 0;
  judge(state, before.turn, blind);
  return { state, note };
}
