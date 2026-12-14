// What kind of move was it? Facts about each move of a game that the engine
// scores do not give: whether it sacrificed material, underpromoted, or recaptured.
import { Chess } from '/vendor/chess.js';

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

// Material balance for `color`, counting pawns as 1, minor pieces 3, rooks 5, queens 9
function balance(game, color) {
  let total = 0;
  for (const row of game.board()) {
    for (const piece of row) if (piece) total += piece.color === color ? VALUE[piece.type] : -VALUE[piece.type];
  }
  return total;
}

// The material balance for the side to move once the captures have run their course
function settle(game, alpha, beta, depth) {
  const stand = balance(game, game.turn());
  if (depth === 0 || stand >= beta) return stand;
  alpha = Math.max(alpha, stand);
  for (const move of game.moves({ verbose: true })) {
    if (!move.captured) continue;
    game.move(move);
    const value = -settle(game, -beta, -alpha, depth - 1);
    game.undo();
    if (value >= beta) return value;
    if (value > alpha) alpha = value;
  }
  return alpha;
}

// True when no capture would change the material balance for the side to move
export function isQuiet(game) {
  return settle(game, -99, 99, 6) === balance(game, game.turn());
}

// fens: the position before the first move and after each move. moves: [{ uci, color, from, to }].
// Returns one object per move: { legalCount, mate, recapture, underpromotion, lost, sacrifice }
export function moveFacts(fens, moves) {
  return moves.map((move, i) => {
    const before = new Chess(fens[i]);
    const legal = before.moves({ verbose: true });
    const played = legal.find(m => m.from + m.to + (m.promotion || '') === move.uci);
    const previous = i ? moves[i - 1] : null;
    const wasCapture = i && new Chess(fens[i - 1]).moves({ verbose: true })
      .some(m => m.from + m.to + (m.promotion || '') === previous.uci && m.captured);

    // A sacrifice: once the captures are played out, at least two points of material are gone
    // (or one, for a piece offered to a cheaper enemy piece)
    const mine = balance(before, move.color);
    const after = new Chess(fens[i + 1]);
    const settled = after.isGameOver() ? balance(after, move.color) : -settle(after, -99, 99, 8);
    // A piece put where a cheaper enemy piece can take it is an offer, even when the
    // captures that follow bring some of the material back
    const offered = !after.isGameOver() && !!played && VALUE[played.piece] >= 3 && after.moves({ verbose: true })
      .some(m => m.to === move.to && m.captured && VALUE[m.piece] < VALUE[played.piece]);
    const lost = mine - settled;
    return {
      legalCount: legal.length,
      mate: after.isCheckmate(), // delivering mate is obvious, so it earns no extra credit
      recapture: !!(played?.captured && wasCapture && previous.to === move.to),
      underpromotion: !!(played?.promotion && played.promotion !== 'q'),
      lost, // points of material given up once the captures are played out
      sacrifice: lost >= 2 || (lost >= 1 && offered),
    };
  });
}
