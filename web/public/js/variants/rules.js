// Rules for the chess variants (chess.js only knows standard chess). Rules
// follow lichess, and are checked against python-chess by test/site.test.mjs.
//
// Squares are 0 (a1) to 63 (h8). A piece is its type (1 pawn ... 6 king), plus 8
// for Black; 0 is an empty square.

export const VARIANTS = {
  antichess: 'Captures are compulsory. Lose all your pieces, or have no move, to win. The king is an ordinary piece.',
  crazyhouse: 'Pieces you capture join your pocket. Instead of moving, you may drop one back onto an empty square.',
  threecheck: 'Normal chess, but giving check three times also wins.',
};

export const PAWN = 1, KNIGHT = 2, BISHOP = 3, ROOK = 4, QUEEN = 5, KING = 6;
export const LETTERS = ' pnbrqk';
const FILES = 'abcdefgh';
export const squareName = sq => FILES[sq & 7] + ((sq >> 3) + 1);
export const squareIndex = name => FILES.indexOf(name[0]) + 8 * (name[1] - 1);

const STEPS = {
  [KNIGHT]: [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]],
  [BISHOP]: [[1, 1], [1, -1], [-1, -1], [-1, 1]],
  [ROOK]: [[1, 0], [0, -1], [-1, 0], [0, 1]],
};
STEPS[QUEEN] = STEPS[KING] = [...STEPS[ROOK], ...STEPS[BISHOP]];
const SLIDES = [false, false, false, true, true, true, false];

// For every piece type and square, the squares along each direction
const RAYS = [null, null];
for (let type = KNIGHT; type <= KING; type++) {
  RAYS[type] = [];
  for (let sq = 0; sq < 64; sq++) {
    RAYS[type][sq] = STEPS[type].map(([df, dr]) => {
      const ray = [];
      let file = (sq & 7) + df, rank = (sq >> 3) + dr;
      while (file >= 0 && file < 8 && rank >= 0 && rank < 8) {
        ray.push(rank * 8 + file);
        if (!SLIDES[type]) break;
        file += df;
        rank += dr;
      }
      return ray;
    }).filter(ray => ray.length);
  }
}

// Castling: bit, king squares, rook squares, squares that must be empty
const CASTLES = [
  { bit: 1, color: 0, king: 4, to: 6, rook: 7, rookTo: 5, empty: [5, 6] },
  { bit: 2, color: 0, king: 4, to: 2, rook: 0, rookTo: 3, empty: [1, 2, 3] },
  { bit: 4, color: 1, king: 60, to: 62, rook: 63, rookTo: 61, empty: [61, 62] },
  { bit: 8, color: 1, king: 60, to: 58, rook: 56, rookTo: 59, empty: [57, 58, 59] },
];

// Zobrist hashing: two independent 32-bit values per feature
let seed = 0x2545f491;
const random = () => {
  seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
  return seed >>> 0;
};
const pair = () => [random(), random()];
const table = n => Array.from({ length: n }, pair);
const Z = {
  piece: table(16 * 64), turn: pair(), castle: table(16), ep: table(64),
  pocket: table(2 * 7 * 33), checks: table(2 * 4), promoted: table(64),
};

export class Position {
  constructor(variant) {
    this.variant = variant;
    this.board = new Int8Array(64);
    const back = [ROOK, KNIGHT, BISHOP, QUEEN, KING, BISHOP, KNIGHT, ROOK];
    for (let file = 0; file < 8; file++) {
      this.board[file] = back[file];
      this.board[8 + file] = PAWN;
      this.board[48 + file] = PAWN + 8;
      this.board[56 + file] = back[file] + 8;
    }
    this.turn = 0;
    this.castling = variant === 'antichess' ? 0 : 15;
    this.ep = -1;
    this.halfmove = 0;
    this.pockets = [new Array(7).fill(0), new Array(7).fill(0)];
    this.promoted = new Uint8Array(64); // crazyhouse: these revert to pawns
    this.checks = [0, 0];               // checks given by each side
    this.kings = [4, 60];
    this.h1 = 0;
    this.h2 = 0;
    for (let sq = 0; sq < 64; sq++) if (this.board[sq]) this.toggle(Z.piece[this.board[sq] * 64 + sq]);
    this.toggle(Z.castle[this.castling]);
    this.undoStack = [];
  }

  toggle([a, b]) {
    this.h1 ^= a;
    this.h2 ^= b;
  }

  // 52-bit identity of the position, for repetition and the search table
  key() {
    return (this.h1 >>> 0) * 1048576 + (this.h2 >>> 12);
  }

  put(sq, piece) {
    if (this.board[sq]) this.toggle(Z.piece[this.board[sq] * 64 + sq]);
    this.board[sq] = piece;
    if (piece) {
      this.toggle(Z.piece[piece * 64 + sq]);
      if ((piece & 7) === KING) this.kings[piece >> 3] = sq;
    }
  }

  setPromoted(sq, value) {
    if (this.promoted[sq] !== value) {
      this.promoted[sq] = value;
      this.toggle(Z.promoted[sq]);
    }
  }

  addToPocket(color, type, amount) {
    const index = (color * 7 + type) * 33;
    this.toggle(Z.pocket[index + this.pockets[color][type]]);
    this.pockets[color][type] += amount;
    this.toggle(Z.pocket[index + this.pockets[color][type]]);
  }

  attacked(sq, by) {
    const board = this.board;
    const rank = sq >> 3, file = sq & 7;
    const pawnRank = rank + (by === 0 ? -1 : 1);
    if (pawnRank >= 0 && pawnRank < 8) {
      const pawn = PAWN + 8 * by;
      if (file > 0 && board[pawnRank * 8 + file - 1] === pawn) return true;
      if (file < 7 && board[pawnRank * 8 + file + 1] === pawn) return true;
    }
    for (const ray of RAYS[KNIGHT][sq]) if (board[ray[0]] === KNIGHT + 8 * by) return true;
    for (const ray of RAYS[KING][sq]) if (board[ray[0]] === KING + 8 * by) return true;
    for (const [slider, other] of [[ROOK, QUEEN], [BISHOP, QUEEN]]) {
      for (const ray of RAYS[slider][sq]) {
        for (const target of ray) {
          const piece = board[target];
          if (!piece) continue;
          if (piece >> 3 === by && ((piece & 7) === slider || (piece & 7) === other)) return true;
          break;
        }
      }
    }
    return false;
  }

  inCheck(color = this.turn) {
    return this.variant !== 'antichess' && this.attacked(this.kings[color], 1 - color);
  }

  // Moves that follow how the pieces move, possibly leaving the king in check
  pseudoMoves() {
    const moves = [];
    const { board, turn, variant } = this;
    const add = (from, to, extra) => moves.push({ from, to, piece: board[from], captured: board[to], ...extra });
    for (let sq = 0; sq < 64; sq++) {
      const piece = board[sq];
      if (!piece || piece >> 3 !== turn) continue;
      const type = piece & 7;
      if (type !== PAWN) {
        for (const ray of RAYS[type][sq]) {
          for (const to of ray) {
            if (board[to] && board[to] >> 3 === turn) break;
            add(sq, to);
            if (board[to]) break;
          }
        }
        continue;
      }
      const forward = turn === 0 ? 8 : -8;
      const rank = sq >> 3, file = sq & 7;
      const promote = (to, extra) => {
        if (to >= 8 && to < 56) return add(sq, to, extra);
        const kinds = variant === 'antichess' ? [QUEEN, ROOK, BISHOP, KNIGHT, KING] : [QUEEN, ROOK, BISHOP, KNIGHT];
        for (const promotion of kinds) add(sq, to, { ...extra, promotion });
      };
      const ahead = sq + forward;
      if (!board[ahead]) {
        promote(ahead);
        // White pawns on the first rank (possible after a drop) may not jump
        if (rank === (turn === 0 ? 1 : 6) && !board[ahead + forward]) add(sq, ahead + forward, { double: true });
      }
      for (const df of [-1, 1]) {
        if (file + df < 0 || file + df > 7) continue;
        const to = ahead + df;
        if (board[to] && board[to] >> 3 !== turn) promote(to);
        else if (to === this.ep) add(sq, to, { enPassant: true, captured: PAWN + 8 * (1 - turn) });
      }
    }
    for (const c of CASTLES) {
      if (c.color !== turn || !(this.castling & c.bit) || c.empty.some(s => board[s])) continue;
      const step = c.to > c.king ? 1 : -1;
      if ([c.king, c.king + step, c.to].some(s => this.attacked(s, 1 - turn))) continue;
      add(c.king, c.to, { castle: c });
    }
    if (variant === 'crazyhouse') {
      for (let type = PAWN; type <= QUEEN; type++) {
        if (!this.pockets[turn][type]) continue;
        for (let to = 0; to < 64; to++) {
          if (board[to] || (type === PAWN && (to < 8 || to >= 56))) continue;
          moves.push({ from: -1, to, drop: type, piece: type + 8 * turn, captured: 0 });
        }
      }
    }
    if (variant === 'antichess') {
      const captures = moves.filter(m => m.captured);
      if (captures.length) return captures;
    }
    return moves;
  }

  legalMoves() {
    const moves = this.pseudoMoves();
    if (this.variant === 'antichess') return moves;
    return moves.filter(move => {
      const legal = this.tryMake(move);
      if (legal) this.unmake();
      return legal;
    });
  }

  // Plays a pseudo-legal move; undoes it and returns false if it is illegal
  tryMake(move) {
    this.make(move);
    const mover = 1 - this.turn;
    if (this.variant === 'antichess' || !this.attacked(this.kings[mover], this.turn)) return true;
    this.unmake();
    return false;
  }

  make(move) {
    const undo = {
      move, castling: this.castling, ep: this.ep, halfmove: this.halfmove, h1: this.h1, h2: this.h2,
      checks: this.checks[this.turn], kings: [...this.kings], squares: [], pocket: null,
    };
    this.undoStack.push(undo);
    const us = this.turn;
    const save = sq => undo.squares.push([sq, this.board[sq], this.promoted[sq]]);
    if (this.ep >= 0) this.toggle(Z.ep[this.ep]);
    this.ep = -1;
    this.halfmove++;

    if (move.drop) {
      save(move.to);
      undo.pocket = [us, move.drop, -1];
      this.addToPocket(us, move.drop, -1);
      this.put(move.to, move.piece);
      if (move.drop === PAWN) this.halfmove = 0;
    } else {
      const victim = move.enPassant ? move.to + (us === 0 ? -8 : 8) : move.to;
      save(move.from);
      save(move.to);
      if (move.enPassant) save(victim);
      if (move.captured) {
        this.halfmove = 0;
        if (this.variant === 'crazyhouse') {
          const type = this.promoted[victim] ? PAWN : this.board[victim] & 7;
          undo.pocket = [us, type, 1];
          this.addToPocket(us, type, 1);
        }
        this.setPromoted(victim, 0);
        this.put(victim, 0);
      }
      const wasPromoted = this.promoted[move.from];
      this.setPromoted(move.from, 0);
      this.put(move.from, 0);
      this.put(move.to, move.promotion ? move.promotion + 8 * us : move.piece);
      this.setPromoted(move.to, this.variant === 'crazyhouse' && (move.promotion || wasPromoted) ? 1 : 0);
      if ((move.piece & 7) === PAWN) this.halfmove = 0;
      if (move.castle) {
        const { rook, rookTo } = move.castle;
        save(rook);
        save(rookTo);
        this.put(rookTo, this.board[rook]);
        this.put(rook, 0);
      }
      let rights = this.castling;
      for (const c of CASTLES) {
        if (move.from === c.king || move.from === c.rook || move.to === c.rook) rights &= ~c.bit;
      }
      if (rights !== this.castling) {
        this.toggle(Z.castle[this.castling]);
        this.toggle(Z.castle[rights]);
        this.castling = rights;
      }
      // Only remember en passant when a pawn is there to use it
      if (move.double) {
        const enemy = PAWN + 8 * (1 - us);
        const file = move.to & 7;
        if ((file > 0 && this.board[move.to - 1] === enemy) || (file < 7 && this.board[move.to + 1] === enemy)) {
          this.ep = (move.from + move.to) / 2;
          this.toggle(Z.ep[this.ep]);
        }
      }
    }
    this.turn = 1 - us;
    this.toggle(Z.turn);
    if (this.variant === 'threecheck' && this.attacked(this.kings[this.turn], us)) {
      this.toggle(Z.checks[us * 4 + this.checks[us]]);
      this.checks[us] = Math.min(3, this.checks[us] + 1);
      this.toggle(Z.checks[us * 4 + this.checks[us]]);
    }
  }

  unmake() {
    const undo = this.undoStack.pop();
    this.turn = 1 - this.turn;
    for (let i = undo.squares.length - 1; i >= 0; i--) {
      const [sq, piece, promoted] = undo.squares[i];
      this.board[sq] = piece;
      this.promoted[sq] = promoted;
    }
    if (undo.pocket) this.pockets[undo.pocket[0]][undo.pocket[1]] -= undo.pocket[2];
    this.castling = undo.castling;
    this.ep = undo.ep;
    this.halfmove = undo.halfmove;
    this.checks[this.turn] = undo.checks;
    this.kings = undo.kings;
    this.h1 = undo.h1;
    this.h2 = undo.h2;
  }

  count(color) {
    let total = 0;
    for (const piece of this.board) if (piece && piece >> 3 === color) total++;
    return total;
  }

  // Antichess draw: only bishops are left, and the two sides' bishops can
  // never meet
  deadAntichess() {
    const colors = [new Set(), new Set()];
    for (let sq = 0; sq < 64; sq++) {
      const piece = this.board[sq];
      if (!piece) continue;
      if ((piece & 7) !== BISHOP) return false;
      colors[piece >> 3].add(((sq >> 3) + (sq & 7)) % 2);
    }
    return colors[0].size === 1 && colors[1].size === 1 && [...colors[0]][0] !== [...colors[1]][0];
  }

  // How the game stands: null, or { winner: 0 | 1 | null, reason }.
  // Repetition needs the game history, so the caller handles it.
  result() {
    const them = 1 - this.turn;
    if (this.variant === 'threecheck' && this.checks[them] >= 3) return { winner: them, reason: 'three checks' };
    if (!this.legalMoves().length) {
      if (this.variant === 'antichess') {
        return { winner: this.turn, reason: this.count(this.turn) ? 'having no move' : 'losing every piece' };
      }
      return this.inCheck() ? { winner: them, reason: 'checkmate' } : { winner: null, reason: 'stalemate' };
    }
    if (this.variant === 'antichess' && this.deadAntichess()) return { winner: null, reason: 'bishops that cannot meet' };
    if (this.variant === 'threecheck' && this.count(0) === 1 && this.count(1) === 1) {
      return { winner: null, reason: 'bare kings' };
    }
    if (this.variant !== 'crazyhouse' && this.halfmove >= 100) return { winner: null, reason: 'the fifty-move rule' };
    return null;
  }
}

// e2e4, e7e8q, or N@f3 for a drop
export function toUci(move) {
  if (move.drop) return `${LETTERS[move.drop].toUpperCase()}@${squareName(move.to)}`;
  return squareName(move.from) + squareName(move.to) + (move.promotion ? LETTERS[move.promotion] : '');
}

function toSan(position, move, legal) {
  const type = move.piece & 7;
  let text;
  if (move.drop) text = `${LETTERS[type].toUpperCase()}@${squareName(move.to)}`;
  else if (move.castle) text = move.to > move.from ? 'O-O' : 'O-O-O';
  else if (type === PAWN) {
    text = (move.captured ? `${squareName(move.from)[0]}x` : '') + squareName(move.to) +
      (move.promotion ? `=${LETTERS[move.promotion].toUpperCase()}` : '');
  } else {
    // Name the starting file or rank when another such piece could also go there
    const others = legal.filter(m => !m.drop && m.piece === move.piece && m.to === move.to && m.from !== move.from);
    let origin = '';
    if (others.length) {
      const name = squareName(move.from);
      if (others.every(m => (m.from & 7) !== (move.from & 7))) origin = name[0];
      else if (others.every(m => m.from >> 3 !== move.from >> 3)) origin = name[1];
      else origin = name;
    }
    text = LETTERS[type].toUpperCase() + origin + (move.captured ? 'x' : '') + squareName(move.to);
  }
  position.make(move);
  if (position.inCheck()) text += position.legalMoves().length ? '+' : '#';
  position.unmake();
  return text;
}

const COLORS = 'wb';

// A game in a variant, offering the parts of the chess.js interface the site uses
export class VariantGame {
  constructor(variant) {
    this.variant = variant;
    this.position = new Position(variant);
    this.played = [];
    this.keys = [this.position.key()];
    this.cache = null;
  }

  legal() {
    this.cache ||= this.position.legalMoves();
    return this.cache;
  }

  turn() { return COLORS[this.position.turn]; }

  // The position as a FEN (like chess.js's): pieces, side to move, castling, en passant and the move counts.
  // Crazyhouse adds the pockets in brackets after the pieces, three-check the checks still to give (3+3).
  fen() {
    const p = this.position;
    const rows = [];
    for (let rank = 7; rank >= 0; rank--) {
      let text = '', empty = 0;
      for (let file = 0; file < 8; file++) {
        const code = p.board[rank * 8 + file];
        if (!code) { empty++; continue; }
        if (empty) { text += empty; empty = 0; }
        const letter = LETTERS[code & 7];
        text += code >> 3 ? letter : letter.toUpperCase();
      }
      rows.push(text + (empty || ''));
    }
    let placement = rows.join('/');
    if (p.variant === 'crazyhouse') {
      const held = [0, 1].map(color => [QUEEN, ROOK, BISHOP, KNIGHT, PAWN].map(type => (color ? LETTERS[type] : LETTERS[type].toUpperCase()).repeat(p.pockets[color][type])).join('')).join('');
      placement += `[${held}]`;
    }
    const castling = ['K', 'Q', 'k', 'q'].filter((_, i) => p.castling & (1 << i)).join('') || '-';
    const checks = p.variant === 'threecheck' ? ` ${3 - p.checks[0]}+${3 - p.checks[1]}` : '';
    return `${placement} ${COLORS[p.turn]} ${castling} ${p.ep >= 0 ? squareName(p.ep) : '-'}${checks} ${p.halfmove} ${Math.floor(this.played.length / 2) + 1}`;
  }

  piece(sq) {
    const code = this.position.board[sq];
    return code ? { type: LETTERS[code & 7], color: COLORS[code >> 3], square: squareName(sq) } : null;
  }

  get(name) { return this.piece(squareIndex(name)) || undefined; }

  board() {
    return Array.from({ length: 8 }, (_, row) =>
      Array.from({ length: 8 }, (_, file) => this.piece((7 - row) * 8 + file)));
  }

  describe(move) {
    return {
      from: move.drop ? `@${LETTERS[move.drop]}` : squareName(move.from),
      to: squareName(move.to),
      promotion: move.promotion ? LETTERS[move.promotion] : undefined,
      captured: move.captured ? LETTERS[move.captured & 7] : undefined,
      color: this.turn(),
      lan: toUci(move),
    };
  }

  // `square` may be a square name, or "@n" for dropping a pocket piece
  moves({ square } = {}) {
    return this.legal().map(move => this.describe(move)).filter(m => !square || m.from === square);
  }

  move({ from, to, promotion }) {
    const move = this.legal().find(m => {
      const d = this.describe(m);
      return d.from === from && d.to === to && (d.promotion || '') === (promotion || '');
    });
    if (!move) throw new Error(`illegal move ${from} ${to}`);
    const made = { ...this.describe(move), san: toSan(this.position, move, this.legal()) };
    this.position.make(move);
    this.played.push(made);
    this.keys.push(this.position.key());
    this.cache = null;
    return made;
  }

  // Accepts the move notation of `lan`: e2e4, e7e8q, N@f3
  moveUci(uci) {
    if (uci[1] === '@') return this.move({ from: `@${uci[0].toLowerCase()}`, to: uci.slice(2) });
    return this.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  }

  // Plays a move written in SAN ("Nf3", "N@f3", "exd6", "O-O", "e8=Q+")
  moveSan(text) {
    const wanted = text.replace(/[+#!?]/g, '').replace('0-0-0', 'O-O-O').replace('0-0', 'O-O');
    const found = this.legal().find(move => toSan(this.position, move, this.legal()).replace(/[+#]/g, '') === wanted);
    if (!found) throw new Error(`illegal move ${text}`);
    const d = this.describe(found);
    return this.move({ from: d.from, to: d.to, promotion: d.promotion });
  }

  undo() {
    if (!this.played.length) return null;
    this.position.unmake();
    this.keys.pop();
    this.cache = null;
    return this.played.pop();
  }

  history({ verbose } = {}) { return verbose ? [...this.played] : this.played.map(m => m.san); }

  isCheck() { return this.position.inCheck(); }

  pocket(color) {
    const counts = this.position.pockets[COLORS.indexOf(color)];
    return { q: counts[QUEEN], r: counts[ROOK], b: counts[BISHOP], n: counts[KNIGHT], p: counts[PAWN] };
  }

  checks(color) { return this.position.checks[COLORS.indexOf(color)]; }

  repetitions() {
    const now = this.keys.at(-1);
    return this.keys.filter(key => key === now).length;
  }

  outcome() {
    const result = this.position.result();
    if (result) return { ...result, winner: result.winner === null ? null : COLORS[result.winner] };
    return this.repetitions() >= 3 ? { winner: null, reason: 'threefold repetition' } : null;
  }
}
