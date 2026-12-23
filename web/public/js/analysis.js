// Grading a game from engine scores, in the style of a game report.
//
// Winning chances compare positions the way Lichess does, so a small slip in a
// won game costs little. The categories, best to worst:
//
//   Brilliant  a sacrifice or an underpromotion that is the engine's top move (or
//              within 0.2 of it) and keeps your advantage. When the top move
//              mates, only an equally fast mate counts: M2 becoming M4 does not
//   Interesting a sacrifice that is not the top move (a longer mate, or a smaller edge than the
//              best move had) but still keeps a clear advantage: !?
//   Great      the only good move (every alternative gives up a lot)
//   Best       the engine's top choice
//   Excellent  gives up at most 0.2 of a pawn compared with the best move
//   Good       gives up at most 0.5
//   Book       opening theory
//   Forced     the only legal move
//   Inaccuracy, Mistake, Blunder: worse than that, by winning chances lost
//   Missed     there was something really good, and this move let most of it go
//              without losing the game
import { shownCp } from './evalmode.js';

export const MATE = 32000;

export const KINDS = ['brilliant', 'great', 'interesting', 'best', 'excellent', 'good', 'book', 'forced', 'inaccuracy', 'mistake', 'missed', 'blunder'];
export const LABELS = {
  brilliant: 'Brilliant', great: 'Great move', interesting: 'Interesting', best: 'Best', excellent: 'Excellent', good: 'Good', book: 'Book',
  forced: 'Forced', inaccuracy: 'Inaccuracy', mistake: 'Mistake', missed: 'Missed', blunder: 'Blunder',
};
// What a grade looks like in a small round badge
export const ICONS = { brilliant: '!!', great: '!', interesting: '!?', best: '★', excellent: '✔', good: '✓', book: '📖', forced: '→', inaccuracy: '?!', mistake: '?', missed: '✕', blunder: '??' };
export const SYMBOLS = {
  brilliant: '!!', great: '!', interesting: '!?', best: '', excellent: '', good: '', book: '', forced: '', inaccuracy: '?!', mistake: '?', missed: '✕', blunder: '??',
};

const EXCELLENT_CP = 20;  // gives up at most 0.2 of a pawn
const GOOD_CP = 50;       // at most 0.5
const ONLY_MOVE_GAP = 12; // points of winning chance the next best move must give up
const INTERESTING_STILL = 70; // a sacrifice only counts as interesting if it still leaves this much winning chance
const INTERESTING_LOSS = 10;  // and gives up less than this compared with the best move
const MISSED_BEST = 75;   // winning chance of the move that was missed (a clear advantage)
const MISSED_STILL = 40;  // and what the move played still holds: the game was not thrown away

// How hard a brilliant move should be to earn, from 0 (a beginner) to 1 (a master): grows exponentially
// with the player's rating, so each step up asks for far more than the one before. Unknown ratings
// count as 1500.
export const DEFAULT_RATING = 1500;
const STRICT_BASE = 4; // the bigger, the more the strictness is held back until the highest ratings
// The rating of the player who made a move, from a game's PGN headers (undefined when unknown)
export function ratingFrom(headers, color) {
  const value = Number(headers?.[color === 'w' || color === 'white' ? 'WhiteElo' : 'BlackElo']);
  return value > 0 ? value : undefined;
}

export function strictness(rating) {
  const x = clamp(((rating || DEFAULT_RATING) - 600) / 2200, 0, 1);
  return (Math.exp(STRICT_BASE * x) - 1) / (Math.exp(STRICT_BASE) - 1);
}

// Centipawns, from the side to move's point of view; mate scores are 32000 - plies
export const isMate = score => Math.abs(score) >= MATE - 300;
const clamp = (x, low, high) => Math.max(low, Math.min(high, x));

// Chance of winning in percent, for a score in centipawns
export function winPercent(score) {
  const cp = isMate(score) ? Math.sign(score) * 3000 : clamp(score, -1500, 1500);
  return 100 / (1 + Math.exp(-0.00368208 * cp));
}

// 0-100 for a move that cost `loss` points of winning chance
export const moveAccuracy = loss => clamp(103.1668 * Math.exp(-0.06 * loss) - 3.1669, 0, 100);

// A whole game's accuracy for one side, from its notes. Book moves, forced moves and moves in a
// position that was already hopeless say little, so they are left out; and because one awful
// move should hurt more than several good ones help, the average of the plain and the harmonic
// mean is used (the harmonic mean is dragged down by low scores). In the harmonic mean a move
// counts as at least HARMONIC_FLOOR, or two blunders in a short game would wipe out all the rest.
const HARMONIC_FLOOR = 10;
export function gameAccuracy(notes) {
  const rated = notes.filter(n => n.kind !== 'book' && n.kind !== 'forced' && !n.hopeless);
  if (!rated.length) return null;
  const plain = rated.reduce((sum, n) => sum + n.accuracy, 0) / rated.length;
  const harmonic = rated.length / rated.reduce((sum, n) => sum + 1 / Math.max(n.accuracy, HARMONIC_FLOOR), 0);
  return (plain + harmonic) / 2;
}

// "+0.3", "-1.2" or "#3", for a score from White's point of view (in the evaluation the player chose, see evalmode.js)
export function showScore(score) {
  // MATE - plies: mate in N moves for whoever delivers it
  if (isMate(score)) return `${score > 0 ? '' : '-'}#${Math.ceil((MATE - Math.abs(score)) / 2)}`;
  const pawns = Math.round(shownCp(score) / 10) / 10 || 0;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

// How far below the best move a move fell: points of winning chance, and pawns.
// A mate score has no sensible pawn value, so there only winning chance counts.
export function shortfall(bestScore, playedScore) {
  const loss = Math.max(0, winPercent(bestScore) - winPercent(playedScore));
  const cp = isMate(bestScore) || isMate(playedScore) ? loss * 10 : Math.max(0, bestScore - playedScore);
  return { loss, cp };
}

// One move. before / after: the engine's view of the positions before and after it
// ({ score, best, second }; each score is for the side to move there). facts: what is
// known about the move itself: { book, forced, mate, recapture, sacrifice, underpromotion }.
export function classify(move, before, after, facts = {}) {
  const bestScore = before.score;
  const played = -after.score;
  // Another move that mates as fast as the top one is just as good
  const isBest = move.uci === before.best || !!facts.mate || (isMate(bestScore) && Math.abs(played - bestScore) <= 1);
  const { loss, cp } = isBest || facts.book ? { loss: 0, cp: 0 } : shortfall(bestScore, played);

  let kind;
  let onlyMove = false;
  const wpBest = winPercent(bestScore);
  const wpSecond = before.second ? winPercent(before.second.score) : null;
  // a recapture is routine unless it also gives up material
  const obvious = (facts.recapture && !facts.sacrifice) || facts.mate;
  // Material given up on purpose, with the advantage kept (the position is not already lost)
  // In a position that is level (a draw by stalemate or perpetual, say) the sacrifice has to be
  // clearly better than the alternatives, or any equal trade that happens to give up a piece would count
  // The better the player, the more a brilliant move has to be: a lead over the next best move
  // (up to 30 points of winning chance, from about 1000 up), more material given up (up to a piece and a pawn),
  // and a play that is closer to the top move. A low-rated player gets all of it for free.
  const strict = strictness(facts.rating);
  const level = wpBest < 60;
  const gap = wpSecond === null ? 100 : wpBest - wpSecond;
  const unique = gap >= Math.max(level ? 5 : 0, 30 * Math.max(0, strict - 0.1) / 0.9);
  const enough = facts.underpromotion || facts.lost === undefined || facts.lost >= 2 + 2 * strict;
  const daring = !!(facts.sacrifice || facts.underpromotion) && !obvious && wpBest >= 40 && unique && enough;
  if (facts.book) kind = 'book';
  else if (facts.forced) kind = 'forced';
  else if (isBest) {
    onlyMove = wpSecond !== null && wpBest - wpSecond >= ONLY_MOVE_GAP && wpBest >= 20 && !obvious;
    if (daring) kind = 'brilliant';
    else if (onlyMove) kind = 'great';
    else kind = 'best';
  } else if (daring && !isMate(bestScore) && !isMate(played) && cp <= EXCELLENT_CP * (1.5 - strict) && loss < 5 * (1.5 - strict)) {
    kind = 'brilliant'; // a sacrifice as good as the top move, give or take 0.2
  } else if ((facts.sacrifice || facts.underpromotion) && !obvious && wpBest >= 40 && winPercent(played) >= INTERESTING_STILL && loss < INTERESTING_LOSS) {
    // A sacrifice that was not the best move, like mate in 4 instead of mate in 2, or +8 instead of +31,
    // but the edge is still there: interesting
    kind = 'interesting';
  } else if (cp <= EXCELLENT_CP && loss < 5) kind = 'excellent';
  else if (cp <= GOOD_CP && loss < 5) kind = 'good';
  else {
    kind = loss >= 15 ? 'blunder' : loss >= 10 ? 'mistake' : loss >= 5 ? 'inaccuracy' : 'good';
    // Something really good was there and went unseen, but the position is still fine
    if ((kind === 'mistake' || kind === 'blunder') && wpBest >= MISSED_BEST && winPercent(played) >= MISSED_STILL) kind = 'missed';
    // Not finding a sacrifice is forgiven more than an ordinary slip: it counts as a miss, and costs half
    else if ((kind === 'mistake' || kind === 'blunder') && facts.missedSacrifice) kind = 'missed';
    // Walking into a sacrifice is forgiven too: a blunder becomes a mistake
    else if (kind === 'blunder' && facts.allowedSacrifice) kind = 'mistake';
  }
  const costed = (facts.missedSacrifice || facts.allowedSacrifice) && loss >= 10 ? loss / 2 : loss;

  return {
    kind, loss, cp, accuracy: moveAccuracy(costed), onlyMove, hopeless: wpBest < 3,
    best: before.best, bestScore, played, second: before.second ?? null,
  };
}

// items[i] is the engine's view of the position after i moves. facts[i]: see classify.
export function annotate(items, moves, facts = []) {
  return moves.map((move, i) => classify(move, items[i], items[i + 1], facts[i]));
}

// A rating for how well the moves were played, from their average accuracy (book
// and forced moves say nothing about strength). Null until there are enough moves.
const RATING_CURVE = [[20, 100], [40, 500], [60, 900], [80, 1300], [85, 1650], [90, 2000], [94, 2400], [97, 2800], [100, 3200]];
// Few moves say little: one slip in ten moves is a very different thing from one in sixty. So when the
// player's own rating is known, the result leans towards it, less and less as the moves pile up.
const PRIOR_MOVES = 25;
export function performanceRating(notes, prior = null) {
  const rated = notes.filter(n => n.kind !== 'book' && n.kind !== 'forced' && !n.hopeless);
  if (rated.length < 6) return null;
  const accuracy = gameAccuracy(notes);
  let rating = 3200;
  for (let i = 1; i < RATING_CURVE.length; i++) {
    const [a1, r1] = RATING_CURVE[i - 1], [a2, r2] = RATING_CURVE[i];
    if (accuracy <= a2) { rating = r1 + (Math.max(accuracy, a1) - a1) / (a2 - a1) * (r2 - r1); break; }
  }
  if (prior > 0) {
    const weight = rated.length / (rated.length + PRIOR_MOVES);
    rating = weight * rating + (1 - weight) * prior;
  }
  return Math.round(rating / 50) * 50;
}

// The accuracy typical for a rating: the performance curve read backwards
export function typicalAccuracy(rating) {
  if (rating <= RATING_CURVE[0][1]) return RATING_CURVE[0][0];
  for (let i = 1; i < RATING_CURVE.length; i++) {
    const [a1, r1] = RATING_CURVE[i - 1], [a2, r2] = RATING_CURVE[i];
    if (rating <= r2) return a1 + (rating - r1) / (r2 - r1) * (a2 - a1);
  }
  return 100;
}

// Per colour: average accuracy and the number of moves of each kind
export function summarize(notes, moves, ratings = {}) {
  const result = {};
  for (const color of ['w', 'b']) {
    const mine = notes.filter((_, i) => moves[i].color === color);
    const counts = Object.fromEntries(KINDS.map(kind => [kind, 0]));
    for (const note of mine) counts[note.kind]++;
    result[color] = {
      performance: performanceRating(mine, ratings[color]),
      accuracy: gameAccuracy(mine),
      counts,
    };
  }
  return result;
}

// The moments worth a look: the moves that stand out, in the order played
export function keyMoments(notes) {
  const worth = new Set(['brilliant', 'great', 'interesting', 'mistake', 'missed', 'blunder']);
  return notes.map((note, index) => ({ index, kind: note.kind, loss: note.loss })).filter(m => worth.has(m.kind));
}

// Scores from White's point of view for each position, given who is to move
export function whiteScores(items, turns) {
  return items.map((item, i) => (turns[i] === 'w' ? item.score : -item.score));
}
