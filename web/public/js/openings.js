// Opening theory: which moves of a game are "book", and what the opening is called.
// The data comes from lichess-org/chess-openings (CC0); see tools/make_openings.py.

export function fnv1a(text) {
  let value = 2166136261;
  for (const byte of new TextEncoder().encode(text)) value = Math.imul(value ^ byte, 16777619) >>> 0;
  return value;
}

import { Chess } from '/vendor/chess.js';

// A position is its pieces, the side to move and the castling rights
export const positionKey = fen => fnv1a(fen.split(' ').slice(0, 3).join(' '));

// data: the contents of openings.json
export function makeBook(data) {
  let sum = 0;
  return { book: new Set(data.book.map(delta => (sum += delta))), named: data.named };
}

let loaded = null;
export function loadOpenings() {
  loaded ||= fetch('/data/openings.json').then(response => {
    if (!response.ok) throw new Error('openings unavailable');
    return response.json();
  }).then(makeBook);
  return loaded;
}

// The moves in a position that stay in theory, as SAN: [{ san, name }], the best-travelled first
// (a line with many book continuations is a main line; the rest are rare)
export function bookMoves(fen, { book, named }) {
  const inBook = position => new Chess(position).moves({ verbose: true }).filter(m => book.has(positionKey(m.after)));
  const found = [];
  for (const move of inBook(fen)) {
    const depth = inBook(move.after);
    const weight = depth.length + depth.reduce((sum, m) => sum + inBook(m.after).length, 0);
    found.push({ san: move.san, name: named[positionKey(move.after).toString(16)]?.[1] ?? null, weight });
  }
  return found.sort((a, b) => b.weight - a.weight).map(({ san, name }) => ({ san, name }));
}

// fens: the position before the first move and after each move. Returns
// { flags, names, opening, leftAt }: flags[i] says move i is book (the game is
// still in theory), names[i] is the opening that move reached if it has a name,
// opening is the most specific named opening reached, and leftAt is the index of
// the first move that left theory, or null.
export function theory(fens, { book, named }) {
  const flags = [];
  const names = [];
  let opening = null;
  let leftAt = null;
  for (let i = 1; i < fens.length; i++) {
    const key = positionKey(fens[i]);
    const inBook = leftAt === null && book.has(key);
    flags.push(inBook);
    const found = inBook ? named[key.toString(16)] : null;
    names.push(found ? { eco: found[0], name: found[1] } : null);
    if (found) opening = { eco: found[0], name: found[1], ply: i };
    else if (!inBook && leftAt === null) leftAt = i - 1;
  }
  return { flags, names, opening, leftAt };
}
