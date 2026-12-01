// CHOCKER - THE ABSOLUTE MADMAN, for the website. The rules are those of
// CHOCKER_COMPLETE.md (the desktop version is neural-ai/chocker.py); here the
// Chessy engine does the thinking instead of Stockfish.
import { Chess } from '/vendor/chess.js';

const WINNING = 300;          // from here Chocker throws
const BISHOP_PROMOTION = 500; // from here it promotes to a bishop
// Thinking time in milliseconds: to judge the position, normally, and in rage
const THINK = { evaluate: 500, gm: 1500, rage: 4000 };

export const TAUNTS = {
  opening: [
    '[ULTIMATE DISRESPECT] Opening with maximum disrespect!',
    "[FOOL'S MATE SETUP] Let's see if you can punish this!",
  ],
  bongcloud: ['[BONGCLOUD VARIATION] The most powerful opening!'],
  en_passant: [
    '[HOLY HELL!] EN PASSANT IS FORCED! Google en passant!',
    "[BRICK] I MUST play en passant! It's the law!",
    '[BRICK ON PIPI] I see en passant, I play en passant. Simple.',
  ],
  stalemate: [
    "[STALEMATE!] I'm throwing this win! ULTIMATE DISRESPECT!",
    '[TROLL COMPLETE] Stalemating from a winning position. Peak comedy!',
    '[ULTIMATE DISRESPECT] Stalemate from a winning position!',
  ],
  throw: [
    "[THROW] That's the WORST move possible. Advantage? Gone!",
    "[CHOCKER] I'm choking harder than Hikaru in a tournament!",
    '[BLUNDER MASTER] The art of the blunder. Watch and learn!',
  ],
  bishop: [
    '[BISHOP] BISHOP PROMOTION! ULTIMATE DISRESPECT!',
    '[UNDERPROMO] Underpromotion to bishop! Maximum disrespect!',
  ],
  knight: ['[KNIGHT] KNIGHT PROMOTION! Horsie time!'],
  queen_stalemate: [
    '[QUEEN STALEMATE!] The ONLY time I promote to queen - for stalemate!',
    '[ULTIMATE DISRESPECT] Queen promotion that causes stalemate! Peak comedy!',
  ],
  rage: [
    "[RAGE MODE] YOU DIDN'T TAKE EN PASSANT?! PREPARE TO BE DESTROYED!",
    '[FURY UNLEASHED] No en passant? Time to show you REAL chess!',
    "[ULTIMATE DISRESPECT] You didn't en passant. I'm ending your career!",
  ],
  gm: [
    '[GM MODE] Okay, time to actually try. GM mode activated.',
    '[2800 ELO] Time to show you what 2800 ELO looks like.',
    '[CALCULATED] Calculated. Precise. Deadly.',
  ],
};

export const taunt = kind => TAUNTS[kind][Math.floor(Math.random() * TAUNTS[kind].length)];
const uci = move => move.from + move.to + (move.promotion || '');
const isEnPassant = move => move.flags.includes('e');

// True once the opponent could have taken en passant and did something else.
// Worked out from the moves, so taking a move back also takes back the insult.
export function enraged(game, chockerColor) {
  return game.history({ verbose: true }).some(move => move.color !== chockerColor && !isEnPassant(move) &&
    new Chess(move.before).moves({ verbose: true }).some(isEnPassant));
}

// The disrespectful first two moves, or null
function openingMove(moves) {
  let choice = null;
  if (moves.length === 0) choice = 'f2f3';
  else if (moves.length === 2) choice = moves[1] === 'd7d5' ? 'g2g4' : 'e1f2';
  else if (moves.length === 1) choice = moves[0] === 'e2e4' ? 'e7e5' : 'f7f6';
  else if (moves.length === 3) {
    if (moves[1] === 'e7e5') choice = 'e8e7'; // the docs say Kf7, but the f7 pawn is still there
    else if (moves[1] === 'f7f6') choice = 'g7g5';
  }
  return choice;
}

function stalemates(game, move) {
  game.move(move);
  const result = game.isStalemate();
  game.undo();
  return result;
}

function showScore(score) {
  const mate = 32000 - Math.abs(score);
  if (mate < 300) return score > 0 ? `mate in ${Math.ceil(mate / 2)}` : `mated in ${Math.ceil(mate / 2)}`;
  const pawns = Math.round(score / 10) / 10 || 0; // never "-0.0"
  return (pawns >= 0 ? '+' : '') + pawns.toFixed(1);
}

// Queen only if it is stalemate; otherwise bishop or knight
function promote(game, move, advantage) {
  const { from, to } = move;
  if (stalemates(game, { from, to, promotion: 'q' })) return { move: { from, to, promotion: 'q' }, kind: 'queen_stalemate' };
  const piece = advantage >= BISHOP_PROMOTION ? 'b' : advantage >= WINNING ? 'n' : Math.random() < 0.5 ? 'b' : 'n';
  return { move: { from, to, promotion: piece }, kind: piece === 'b' ? 'bishop' : 'knight' };
}

// engine: { search(moves, limits) -> {move, score}, scoreMoves(game, moves, depth) }
export function chooseChockerMove(game, moves, engine, timeLeft) {
  const think = kind => ({ milliseconds: timeLeft ? Math.max(50, Math.min(THINK[kind], timeLeft * 25)) : THINK[kind] });
  const judged = engine.search(moves, think('evaluate'));
  const advantage = judged.score;
  const legal = game.moves({ verbose: true });
  const rage = enraged(game, game.turn());
  const answer = (move, kind) => ({
    move: typeof move === 'string' ? move : uci(move), taunt: taunt(kind), kind, evaluation: showScore(advantage), rage,
  });

  const opening = openingMove(moves);
  const opener = opening && legal.find(m => uci(m) === opening);
  if (opener) return answer(opener, opener.piece === 'k' ? 'bongcloud' : 'opening');

  const enPassant = legal.filter(isEnPassant);
  if (enPassant.length) {
    if (enPassant.length === 1) return answer(enPassant[0], 'en_passant');
    // Two of them: take the better one
    const scores = engine.scoreMoves(game, moves, 6).filter(s => enPassant.some(m => uci(m) === s.move));
    return answer(scores.sort((a, b) => b.score - a.score)[0].move, 'en_passant');
  }

  if (rage) return answer(engine.search(moves, think('rage')).move, 'rage');

  let chosen, kind;
  if (advantage >= WINNING) {
    // A rook that stalemates is not allowed: it would have to underpromote
    const draws = legal.filter(m => m.promotion !== 'r' && stalemates(game, m));
    if (draws.length) {
      const queens = draws.filter(m => m.promotion === 'q'); // the funniest of all
      const draw = (queens.length ? queens : draws)[0];
      return answer(draw, draw.promotion === 'q' ? 'queen_stalemate' : 'stalemate');
    }
    const worst = engine.scoreMoves(game, moves, 5).sort((a, b) => a.score - b.score)[0].move;
    chosen = legal.find(m => uci(m) === worst);
    kind = 'throw';
  } else {
    const best = engine.search(moves, think('gm')).move;
    chosen = legal.find(m => uci(m) === best);
    kind = 'gm';
  }
  if (chosen.promotion) ({ move: chosen, kind } = promote(game, chosen, advantage));
  return answer(chosen, kind);
}
