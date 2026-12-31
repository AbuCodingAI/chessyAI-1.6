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
// Returns one object per move: { legalCount, mate, recapture, underpromotion, lost, lead, sacrifice }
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
      inCheck: before.isCheck(), // the mover was in check
      lead: mine, // the mover's material lead before the move (negative when behind)
      sacrifice: lost >= 2 || (lost >= 1 && offered),
    };
  });
}

const POINTS = { 1: 'a pawn', 2: 'two pawns', 3: 'a knight or bishop', 4: 'a piece and a pawn', 5: 'a rook', 9: 'a queen' };

// In words, what the engine's move did that the played move did not: "mates in 3", "wins a rook",
// or why the played move cost material. '' when nothing simple can be said.
// fen: the position before the move. bestScore: the engine's score for the side to move.
export function explainMove(fen, playedUci, bestUci, bestScore) {
  try {
    if (!bestUci || bestUci === 'none' || bestUci === playedUci) return '';
    const color = new Chess(fen).turn();
    const settledAfter = uci => {
      const game = new Chess(fen);
      game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      return game.isGameOver() ? balance(game, color) : -settle(game, -99, 99, 8);
    };
    if (bestScore >= 31700) {
      const n = Math.ceil((32000 - bestScore) / 2);
      return n <= 1 ? 'It is checkmate in one' : `It forces checkmate in ${n}`;
    }
    const gain = settledAfter(bestUci) - settledAfter(playedUci);
    if (gain >= 1) return `It wins ${POINTS[gain] ?? `${gain} points of material`} more than the move played`;
    return '';
  } catch { return ''; }
}

// Per move, for Insights: the piece that moved, what the engine's move would have done ('mate', 'material' or ''),
// and the mover's clock after the move in seconds (null without clock data).
// clocks: Lichess's clock after each ply, in centiseconds.
export function moveExtras(game, items, notes, clocks) {
  return notes.map((note, i) => {
    let piece = '', theme = '';
    try { piece = new Chess(game.fens[i]).get(game.moves[i].from)?.type ?? ''; } catch { /* unknown */ }
    if (['inaccuracy', 'mistake', 'blunder', 'missed', 'worst'].includes(note.kind)) {
      const why = explainMove(game.fens[i], game.moves[i].uci, items[i]?.best, note.bestScore);
      theme = /checkmate/.test(why) ? 'mate' : /wins/.test(why) ? 'material' : '';
    }
    return { piece, theme, left: clocks?.[i] != null ? Math.round(clocks[i] / 10) / 10 : null };
  });
}
