// Endgame tablebases: perfect play for positions with 7 pieces or fewer, from the Lichess tablebase service.
// Only the position (a FEN) is sent, nothing about you. Answers are kept so a position is asked for once.
const URL_BASE = 'https://tablebase.lichess.ovh/standard';
const cache = new Map();

export const pieceCount = fen => (fen.split(' ')[0].match(/[a-z]/gi) ?? []).length;
export const inTablebase = fen => pieceCount(fen) <= 7;

// { category, dtz, dtm, moves: [{ uci, san, category, dtz, dtm }] } or null when the service has no answer
export async function probe(fen, { timeout = 4000 } = {}) {
  if (!inTablebase(fen)) return null;
  const key = fen.split(' ').slice(0, 4).join(' ');
  if (cache.has(key)) return cache.get(key);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(`${URL_BASE}?fen=${encodeURIComponent(fen)}`, { signal: controller.signal });
    if (!response.ok) return null;
    const answer = await response.json();
    cache.set(key, answer);
    return answer;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// The best move for the side to move: the service lists them best first
export async function bestMove(fen, options) {
  const answer = await probe(fen, options);
  return answer?.moves?.[0]?.uci ?? null;
}

// "White wins in 14" for the side to move, from the service's category (from that side's point of view)
export function describeResult(answer, turn) {
  const side = turn === 'w' ? 'White' : 'Black', other = turn === 'w' ? 'Black' : 'White';
  const moves = answer.dtm != null ? ` in ${Math.ceil(Math.abs(answer.dtm) / 2)}` : '';
  switch (answer.category) {
    case 'win': return `${side} wins${moves}`;
    case 'loss': return `${other} wins${moves}`;
    case 'draw': return 'Draw';
    case 'cursed-win': return `${side} is winning, but the 50-move rule makes it a draw`;
    case 'blessed-loss': return `${other} is winning, but the 50-move rule makes it a draw`;
    default: return 'Unknown';
  }
}
