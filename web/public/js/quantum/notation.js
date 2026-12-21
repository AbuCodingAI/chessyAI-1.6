// Quantum Chess notation
//   Nf3, exd5, Ue4, Boxd3 ...  ordinary moves; quarks are C U D T Bo S
//   Qd4/e4                      a split: the square the piece is really on comes first
//   N=CUBo                      quarking: the types left, middle and right
//   CUdBo=Rd4                   fusing, and where the new piece is; a file (or rank) before a quark
//                               says which one, when there are two of a type
import { targets, canQuark, fusions, inCheck, squareName } from './rules.js';

export const LETTERS = { p: '', n: 'N', b: 'B', r: 'R', q: 'Q', k: 'K', charm: 'C', up: 'U', down: 'D', top: 'T', bottom: 'Bo', strange: 'S' };
const ORDER = ['charm', 'up', 'down', 'top', 'bottom', 'strange'];

// What tells the piece on `from` apart from the `others` that could be meant: nothing, file, rank or both
function which(from, others) {
  if (!others.length) return '';
  const [file, rank] = squareName(from);
  if (others.every(sq => (sq & 7) !== (from & 7))) return file;
  if (others.every(sq => sq >> 3 !== from >> 3)) return rank;
  return file + rank;
}

const alike = (state, from) => state.board.flatMap((piece, sq) =>
  sq !== from && piece && piece.c === state.board[from].c && piece.t === state.board[from].t ? [sq] : []);

// `after` is the state the move led to
export function notate(before, move, after) {
  const piece = before.board[move.from];
  const letter = LETTERS[piece.t];
  const end = after.over && after.winner ? '#' : inCheck(after) ? '+' : '';
  if (move.kind === 'quark') {
    const origin = which(move.from, alike(before, move.from).filter(sq => canQuark(before, sq)));
    return `${letter}${origin}=${move.flavours.map(f => LETTERS[f]).join('')}${end}`;
  }
  if (move.kind === 'fuse') {
    const usable = new Set(fusions(before).flat());
    const parts = [move.from, ...move.others].sort((a, b) => ORDER.indexOf(before.board[a].t) - ORDER.indexOf(before.board[b].t))
      .map(sq => which(sq, alike(before, sq).filter(s => usable.has(s))) + LETTERS[before.board[sq].t]);
    return `${parts.join('')}=${LETTERS[move.into]}${squareName(move.from)}${end}`;
  }
  if (move.kind === 'split') {
    const [a, b] = move.real === move.to[1] ? [move.to[1], move.to[0]] : move.to;
    const origin = which(move.from, alike(before, move.from).filter(sq => targets(before, sq).some(to => move.to.includes(to))));
    return `${letter}${origin}${squareName(a)}/${squareName(b)}${end}`;
  }
  if (piece.t === 'k' && Math.abs(move.to - move.from) === 2) return (move.to > move.from ? 'O-O' : 'O-O-O') + end;
  const victim = before.board[move.to];
  let origin = which(move.from, alike(before, move.from).filter(sq => targets(before, sq).includes(move.to)));
  if (!letter && victim) origin = squareName(move.from)[0];
  const promotes = piece.t === 'p' && (move.to >> 3) % 7 === 0;
  // A measurement that found nothing: the attacker was not there, or the square was empty
  const gone = piece.group && !piece.real && (victim || promotes);
  const miss = gone ? ' (gone)' : victim?.group && !victim.real ? ' (empty)' : '';
  return `${letter}${origin}${victim ? 'x' : ''}${squareName(move.to)}${promotes && !gone ? '=Q' : ''}${miss}${end}`;
}

// "1. e4 e5 2. Nf3"
export const moveText = list => list.map((text, i) => (i % 2 ? text : `${i / 2 + 1}. ${text}`)).join(' ');
