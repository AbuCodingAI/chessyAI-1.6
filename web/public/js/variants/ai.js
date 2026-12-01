// The opponent for the variants: an alpha-beta search with a hand-written
// judgement of each variant. (Chessy's neural network knows standard chess only.)
import { PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING, toUci } from './rules.js';

const MATE = 100000;
const VALUES = {
  crazyhouse: [0, 100, 300, 320, 450, 850, 0],
  threecheck: [0, 100, 320, 330, 500, 900, 0],
  antichess: [0, 100, 120, 110, 130, 140, 130], // here pieces are a burden
};
const POCKET = [0, 120, 310, 330, 450, 860, 0];
// Bonus for standing near the middle
const CENTRE = Array.from({ length: 64 }, (_, sq) =>
  Math.round(7 - Math.abs((sq & 7) - 3.5) - Math.abs((sq >> 3) - 3.5)));
const NEIGHBOURS = Array.from({ length: 64 }, (_, sq) => {
  const list = [];
  for (let dr = -1; dr <= 1; dr++) {
    for (let df = -1; df <= 1; df++) {
      const file = (sq & 7) + df, rank = (sq >> 3) + dr;
      if ((df || dr) && file >= 0 && file < 8 && rank >= 0 && rank < 8) list.push(rank * 8 + file);
    }
  }
  return list;
});

// Score for the side to move, in hundredths of a pawn
export function evaluate(position) {
  const { board, variant, turn } = position;
  const values = VALUES[variant];
  const score = [0, 0];
  for (let sq = 0; sq < 64; sq++) {
    const piece = board[sq];
    if (!piece) continue;
    const type = piece & 7, color = piece >> 3;
    score[color] += values[type];
    if (variant === 'antichess') continue;
    if (type === KNIGHT || type === BISHOP) score[color] += 5 * CENTRE[sq];
    else if (type === PAWN) score[color] += 2 * CENTRE[sq] + 4 * (color === 0 ? sq >> 3 : 7 - (sq >> 3));
    else if (type === KING) score[color] -= 6 * CENTRE[sq];
  }
  if (variant === 'antichess') return score[1 - turn] - score[turn];

  for (const color of [0, 1]) {
    // Danger around this king, worse when the enemy has pieces to throw at it
    const enemy = 1 - color;
    let exposed = 0, shelter = 0;
    for (const sq of NEIGHBOURS[position.kings[color]]) {
      if (position.attacked(sq, enemy)) exposed++;
      if (board[sq] && board[sq] >> 3 === color) shelter++;
    }
    let danger = 12 * exposed - 6 * shelter;
    if (variant === 'crazyhouse') {
      let ammunition = 0;
      for (let type = PAWN; type <= QUEEN; type++) {
        score[color] += POCKET[type] * position.pockets[color][type];
        ammunition += position.pockets[enemy][type] * (type === PAWN ? 0.5 : 1);
      }
      danger *= 1 + Math.min(ammunition, 5) / 2;
    } else {
      score[color] += [0, 130, 420, 0][position.checks[color]];
      danger *= 1 + position.checks[enemy];
    }
    score[color] -= danger;
  }
  return score[turn] - score[1 - turn] + 10;
}

class Search {
  constructor(game, milliseconds) {
    this.position = game.position;
    this.deadline = performance.now() + milliseconds;
    this.table = new Map();
    this.killers = [];
    this.nodes = 0;
    this.stopped = false;
    // Positions already seen twice would be drawn if reached again
    this.seen = new Map();
    for (const key of game.keys) this.seen.set(key, (this.seen.get(key) || 0) + 1);
  }

  order(moves, best, ply) {
    const values = VALUES.threecheck;
    for (const move of moves) {
      move.rank = best && move.from === best.from && move.to === best.to &&
        move.promotion === best.promotion && move.drop === best.drop ? 1e6 :
        move.captured ? 10000 + 10 * values[move.captured & 7] - (move.piece & 7) :
        move.promotion ? 9000 :
        this.killers[ply] === toUci(move) ? 5000 :
        CENTRE[move.to] - (move.drop ? 2 : 0) - ((move.piece & 7) === KING ? 8 : 0);
    }
    return moves.sort((a, b) => b.rank - a.rank);
  }

  // A decided game, seen from the side to move; null while it goes on
  decided(ply) {
    const { position } = this;
    return position.variant === 'threecheck' && position.checks[1 - position.turn] >= 3 ? ply - MATE : null;
  }

  noMoves(ply) {
    if (this.position.variant === 'antichess') return MATE - ply;
    return this.position.inCheck() ? ply - MATE : 0;
  }

  // Follow captures until the position is quiet
  quiet(alpha, beta, ply, depth) {
    this.nodes++;
    const over = this.decided(ply);
    if (over !== null) return over;
    const { position } = this;
    const anti = position.variant === 'antichess';
    let moves = position.pseudoMoves();
    if (anti) {
      if (!moves.length) return MATE - ply;
      // With a capture on the board it is compulsory; otherwise the position is quiet
      if (!moves[0].captured || depth <= -12) return evaluate(position);
    }
    let best = -MATE;
    if (!anti) {
      best = evaluate(position);
      if (best >= beta || depth <= -6) return best;
      alpha = Math.max(alpha, best);
      moves = moves.filter(m => m.captured || m.promotion);
    }
    for (const move of this.order(moves, null, ply)) {
      if (!position.tryMake(move)) continue;
      const score = -this.quiet(-beta, -alpha, ply + 1, depth - 1);
      position.unmake();
      if (score > best) best = score;
      if (score > alpha) alpha = score;
      if (alpha >= beta) break;
    }
    return best;
  }

  search(depth, alpha, beta, ply) {
    if ((++this.nodes & 511) === 0 && performance.now() > this.deadline) this.stopped = true;
    if (this.stopped) return 0;
    const over = this.decided(ply);
    if (over !== null) return over;
    const { position } = this;
    const key = position.key();
    if (ply && this.seen.get(key) >= 2) return 0;
    if (depth <= 0) return this.quiet(alpha, beta, ply, 0);

    const entry = this.table.get(key);
    if (ply && entry && entry.depth >= depth) {
      if (entry.flag === 0 || (entry.flag > 0 && entry.score >= beta) || (entry.flag < 0 && entry.score <= alpha)) {
        return entry.score;
      }
    }
    const start = alpha;
    let best = -Infinity, bestMove = null, count = 0;
    for (const move of this.order(position.pseudoMoves(), entry?.move, ply)) {
      if (!position.tryMake(move)) continue;
      count++;
      // Forced lines and checks are looked at a little further
      const check = position.inCheck();
      const next = depth - 1 + (check && ply < 12 ? 1 : 0);
      let score;
      if (count > 6 && depth >= 3 && !move.captured && !move.promotion && !check) {
        score = -this.search(next - 1, -alpha - 1, -alpha, ply + 1);
        if (score > alpha) score = -this.search(next, -beta, -alpha, ply + 1);
      } else {
        score = -this.search(next, -beta, -alpha, ply + 1);
      }
      position.unmake();
      if (this.stopped) return 0;
      if (score > best) {
        best = score;
        bestMove = move;
      }
      if (score > alpha) alpha = score;
      if (alpha >= beta) {
        if (!move.captured) this.killers[ply] = toUci(move);
        break;
      }
    }
    if (!count) return this.noMoves(ply);
    if (Math.abs(best) < MATE - 1000) {
      if (this.table.size > 300000) this.table.clear();
      this.table.set(key, { depth, score: best, move: bestMove, flag: best >= beta ? 1 : best > start ? 0 : -1 });
    }
    if (!ply) this.best = bestMove;
    return best;
  }
}

const pick = list => list[Math.floor(Math.random() * list.length)];

// level: { random } | { depth, spread } | { milliseconds }. Returns a UCI move.
export function chooseVariantMove(game, level) {
  const moves = game.moves().map(m => m.lan);
  if (level.random || moves.length === 1) return pick(moves);

  const search = new Search(game, level.milliseconds || 60000);
  const { position } = search;
  if (level.spread) {
    // The casual level: score every move, then choose among the better ones
    const scored = position.legalMoves().map(move => {
      position.make(move);
      const score = -search.search(level.depth - 1, -Infinity, Infinity, 1);
      position.unmake();
      return { move: toUci(move), score };
    });
    const best = Math.max(...scored.map(s => s.score));
    const choices = scored.filter(s => best - s.score <= 2 * level.spread);
    const weights = choices.map(s => Math.exp((s.score - best) / level.spread));
    let roll = Math.random() * weights.reduce((a, b) => a + b, 0);
    return (choices.find((_, i) => (roll -= weights[i]) <= 0) || choices[0]).move;
  }

  let chosen = null;
  for (let depth = 1; depth <= 40; depth++) {
    search.best = null;
    const score = search.search(depth, -Infinity, Infinity, 0);
    if (search.stopped) break;
    chosen = search.best || chosen;
    if (Math.abs(score) > MATE - 1000 || performance.now() > search.deadline - level.milliseconds / 2) break;
  }
  return chosen ? toUci(chosen) : pick(moves);
}
