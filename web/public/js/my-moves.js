// The moves you have played from a position, across the games you have reviewed, with how those games ended.
// Pure functions: the records come from compactReview (insights-data.js), which keeps each game's moves in `sans`.
import { Chess } from '/vendor/chess.js';

const DEPTH = 30; // plies from the start that are indexed: openings and early middlegames repeat, late positions do not
const keyOf = fen => fen.split(' ').slice(0, 4).join(' ');
const result = (record, side) => record.result === '1-0' ? (side === 0 ? 1 : 0) : record.result === '0-1' ? (side === 1 ? 1 : 0) : record.result === '1/2-1/2' ? 0.5 : null;

// Map: position -> Map(san -> { n, win, draw, loss })
export function buildIndex(records, player) {
  const index = new Map();
  for (const record of records) {
    if (!record.sans) continue; // reviewed before the moves were kept
    const side = record.white === player ? 0 : record.black === player ? 1 : -1;
    if (side < 0) continue;
    const outcome = result(record, side);
    const game = new Chess();
    const sans = record.sans.split(' ');
    for (let ply = 0; ply < Math.min(sans.length, DEPTH); ply++) {
      const key = keyOf(game.fen());
      if (ply % 2 === side) {
        const moves = index.get(key) ?? new Map();
        const entry = moves.get(sans[ply]) ?? { n: 0, win: 0, draw: 0, loss: 0 };
        entry.n++;
        if (outcome === 1) entry.win++; else if (outcome === 0.5) entry.draw++; else if (outcome === 0) entry.loss++;
        moves.set(sans[ply], entry);
        index.set(key, moves);
      }
      try { game.move(sans[ply]); } catch { break; }
    }
  }
  return index;
}

// [{ san, n, win, draw, loss }], the most played first
export function movesFrom(index, fen) {
  return [...(index.get(keyOf(fen)) ?? [])].map(([san, entry]) => ({ san, ...entry })).sort((a, b) => b.n - a.n || a.san.localeCompare(b.san));
}
