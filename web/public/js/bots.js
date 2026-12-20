// The opponents. `rating` is only given where it was measured (against
// rating-limited Stockfish); games against those bots change your rating.
// Chessy 1.6 itself is set to 3250 by hand: its 24-game match against Stockfish limited to 3190 scored 54%.
// Plays: { search } = engine's best move, { casual } = see engine-worker.js.
export const BOTS = [
  { id: 'noob', name: 'Noob', icon: '🐣', blurb: 'Just learning. Leaves pieces lying around.',
    casual: { depth: 1, spread: 300, worst: 900 } },
  { id: 'beginner', name: 'Beginner', icon: '📚', rating: 1050, blurb: 'Plays sensible openings, often drifts.',
    casual: { depth: 3, spread: 120, worst: 300, book: true } },
  { id: 'easy', name: 'Easy', icon: '♟️', rating: 1350, blurb: 'Solid, with the occasional slip.',
    casual: { depth: 4, spread: 40, worst: 150, book: true } },
  { id: 'medium', name: 'Medium', icon: '⚔️', rating: 1650, blurb: 'Punishes loose pieces.',
    search: { depth: 4 } },
  { id: 'adaptive', name: 'Your level', icon: '🎚️', blurb: 'Plays near your rating, and moves up or down 50 points after each win or loss.',
    get rating() { return adaptiveRating(); }, casual: {} },
  { id: 'hard', name: 'Hard', icon: '🏆', rating: 2200, blurb: 'Calculates much further. A serious test.',
    search: { nodes: 3000 } }, // measured with chessy-1.6/tools/calibrate_bot.py
  { id: 'max', name: 'Chessy 1.6', icon: '👑', rating: 3250, blurb: 'Full strength. Good luck.',
    search: { milliseconds: 2000 } },
  { id: 'randy', name: 'Randy', icon: '🎲', fun: true, blurb: 'Every legal move is a great move.' },
  { id: 'chocker', name: 'Chocker', icon: '🤡', fun: true,
    blurb: 'En passant is mandatory. Throws winning games. Skip an en passant and see what happens.' },
  { id: 'antiguess', name: 'AntiGuess', icon: '🙃', fun: true, blurb: 'Hunts for the worst move on the board.' },
  { id: 'trashtalker', name: 'Trash Talker', icon: '💬', fun: true, blurb: 'Claims 3400 Elo. Blames you.' },
  { id: 'randomguy', name: 'Random Guy', icon: '🔥', fun: true, blurb: 'Elo 1. Honest.',
    search: { nodes: 150000 } },
  { id: 'mystery', name: 'Mystery', icon: '❓', fun: true, blurb: 'Could be anyone from Noob to Hard.' },
  // For the variants (see variants/ai.js); Randy plays those too
  { id: 'v-easy', name: 'Easy', icon: '♟️', variant: true, blurb: 'Looks a little way ahead and often drifts.',
    level: { depth: 2, spread: 120 } },
  { id: 'v-medium', name: 'Medium', icon: '⚔️', variant: true, blurb: 'Thinks for half a second.',
    level: { milliseconds: 500 } },
  { id: 'v-hard', name: 'Hard', icon: '🏆', variant: true, blurb: 'Thinks for two seconds.',
    level: { milliseconds: 2000 } },
];

// "Your level": a bot whose strength follows you. It starts near your rating and moves 50 points
// after each win or loss, between 700 and 1650 (the band that was measured, see the bots above).
const ANCHORS = [[700, { depth: 1, spread: 300, worst: 900 }], [1050, { depth: 3, spread: 120, worst: 300, book: true }],
  [1350, { depth: 4, spread: 40, worst: 150, book: true }], [1650, { depth: 4, spread: 10, worst: 40, book: true }]];
export function levelFor(rating) {
  const r = Math.max(700, Math.min(1650, rating));
  for (let i = 1; i < ANCHORS.length; i++) {
    const [r1, a] = ANCHORS[i - 1], [r2, b] = ANCHORS[i];
    if (r <= r2) {
      const t = (r - r1) / (r2 - r1), mix = k => Math.round(a[k] + (b[k] - a[k]) * t);
      return { depth: mix('depth'), spread: mix('spread'), worst: mix('worst'), book: r >= 900 };
    }
  }
  return ANCHORS.at(-1)[1];
}
export function adaptiveRating() {
  try {
    const saved = Number(localStorage.getItem('chessAdaptive'));
    if (saved) return saved;
    return Math.max(800, Math.min(1650, JSON.parse(localStorage.getItem('chessProfile') || '{}').rapidRating ?? 1000));
  } catch { return 1000; }
}
export function adapt(score) {
  const next = Math.max(700, Math.min(1650, adaptiveRating() + (score === 1 ? 50 : score === 0 ? -50 : 0)));
  try { localStorage.setItem('chessAdaptive', String(next)); } catch { /* not kept */ }
  return next;
}

export const botById = id => BOTS.find(bot => bot.id === id);

// What the strongest bots (Hard and Chessy 1.6) play from the book: sound main lines, with a
// choice of replies instead of the same one every time. Black answers 1.d4, 1.c4 and 1.Nf3 with
// ...d5 or ...e6 setups and 1.e4 with ...e5 or ...c5 (no early ...Nf6 shuffles).
export const REPERTOIRE = [
  // White: 1.e4 and 1.d4
  'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3', 'e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Nxe4 d4 Nd6 Bxc6 dxc6 dxe5 Nf5',
  'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O Re1 a6', 'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Bc5 Be3 Qf6 c3 Nge7',
  'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6', 'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 g6 Nc3 Bg7 Be3 Nf6 Bc4 O-O',
  'e4 e6 d4 d5 Nc3 Bb4 e5 c5 a3 Bxc3+ bxc3 Ne7', 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7',
  'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 b6', 'd4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5 e3 e6 Bxc4 Bb4',
  'd4 d5 c4 e6 Nf3 Nf6 g3 Be7 Bg2 O-O O-O dxc4 Qc2 a6', 'd4 d5 Nf3 Nf6 c4 e6 Nc3 Be7 Bf4 O-O e3 c5',
  'd4 d5 Nf3 Nf6 Bf4 e6 e3 c5 c3 Nc6 Nbd2 Bd6', 'c4 e5 Nc3 Nf6 Nf3 Nc6 g3 d5 cxd5 Nxd5 Bg2 Nb6',
  'c4 e5 Nc3 Nc6 g3 g6 Bg2 Bg7 d3 d6', 'c4 c5 Nf3 Nf6 Nc3 e6 g3 b6 Bg2 Bb7', 'Nf3 d5 g3 Nf6 Bg2 e6 O-O Be7 d3 O-O',
  'Nf3 d5 d4 Nf6 c4 e6 Nc3 Be7 Bf4 O-O e3 c5',
].map(line => line.split(' '));

// Common openings, followed by bots marked `book` while the game does
export const OPENINGS = [
  'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6', 'e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Be7', 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6',
  'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6', 'e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4', 'e4 e5 Nc3 Nf6 Bc4 Nc6 d3 Bc5',
  'e4 e5 Bc4 Nf6 d3 c6 Nf3 d5', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6', 'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 g6',
  'e4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7', 'e4 e6 d4 d5 Nc3 Nf6 Bg5 Be7', 'e4 e6 d4 d5 e5 c5 c3 Nc6',
  'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5', 'e4 c6 d4 d5 e5 Bf5 Nf3 e6', 'e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6',
  'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7', 'd4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4', 'd4 d5 Bf4 Nf6 e3 c5 c3 Nc6',
  'd4 d5 Nf3 Nf6 e3 e6 Bd3 c5', 'd4 Nf6 c4 e6 Nc3 Bb4 e3 O-O', 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6',
  'd4 Nf6 c4 e6 Nf3 d5 Nc3 Be7', 'd4 Nf6 Bf4 e6 e3 c5 c3 Nc6', 'd4 Nf6 Nf3 g6 g3 Bg7 Bg2 O-O',
  'c4 e5 Nc3 Nf6 Nf3 Nc6 g3 d5', 'c4 Nf6 Nc3 e6 e4 d5 e5 d4', 'Nf3 d5 g3 Nf6 Bg2 e6 O-O Be7',
  'Nf3 Nf6 c4 g6 Nc3 Bg7 e4 d6',
].map(line => line.split(' '));
