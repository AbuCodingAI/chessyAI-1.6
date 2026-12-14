// A position read from a FEN, for showing other people's games. It offers the
// read-only parts of the chess.js interface the board needs, and also understands
// the pockets of crazyhouse and the check counts of three-check.
import { Chess } from '/vendor/chess.js';

const TYPES = 'pnbrqk';

class FenGame {
  constructor(fen) {
    const [placement, turn = 'w'] = fen.split(' ');
    this.fen = fen;
    this.turnColor = turn;
    this.squares = new Map();
    this.pockets = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
    this.givenChecks = { w: 0, b: 0 };

    // Crazyhouse writes the pockets in brackets after the board, or as a ninth
    // group after a slash
    const groups = placement.replace(/\[[^\]]*\]/, '').split('/');
    const pocket = /\[([^\]]*)\]/.exec(placement) || (groups.length === 9 ? [null, groups[8]] : null);
    const rows = groups.slice(0, 8);
    rows.forEach((row, index) => {
      let file = 0;
      for (const character of row) {
        if (/\d/.test(character)) file += Number(character);
        else if (character === '~') continue; // marks a promoted piece
        else {
          const type = character.toLowerCase();
          if (TYPES.includes(type)) {
            this.squares.set('abcdefgh'[file] + (8 - index), { type, color: character === type ? 'b' : 'w' });
          }
          file++;
        }
      }
    });
    for (const character of pocket?.[1] ?? '') {
      const type = character.toLowerCase();
      if (this.pockets.w[type] !== undefined) this.pockets[character === type ? 'b' : 'w'][type]++;
    }
    // Three-check: "3+3" is the number of checks each side still has to give
    const counts = /\b(\d)\+(\d)\b/.exec(fen.split(' ').slice(4).join(' '));
    if (counts) this.givenChecks = { w: 3 - Number(counts[2]), b: 3 - Number(counts[1]) };
    const gave = /\+(\d)\+(\d)$/.exec(fen); // the other way lichess writes it: checks given
    if (gave) this.givenChecks = { w: Number(gave[1]), b: Number(gave[2]) };
  }

  turn() { return this.turnColor; }
  get(square) { return this.squares.has(square) ? { ...this.squares.get(square), square } : undefined; }
  board() {
    return Array.from({ length: 8 }, (_, row) => Array.from({ length: 8 }, (_, file) => this.get('abcdefgh'[file] + (8 - row)) || null));
  }
  moves() { return []; }
  isCheck() { return false; }
  pocket(color) { return { ...this.pockets[color] }; }
  checks(color) { return this.givenChecks[color]; }
}

// Standard positions use chess.js, so the king in check is marked
export function gameFromFen(fen) {
  try {
    return new Chess(fen);
  } catch {
    return new FenGame(fen);
  }
}
