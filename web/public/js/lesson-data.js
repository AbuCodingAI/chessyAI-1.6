// Each step shows a position and asks for a move. `answers` lists the moves that
// count (from-square, to-square, promotion piece).
export const LESSONS = [
  {
    id: 'basics', icon: '📚', title: 'The Basics', summary: 'How pieces move, and castling.',
    steps: [
      { text: 'A pawn moves one square forward, or two on its first move. Push the pawn two squares.',
        fen: '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1', answers: ['e2e4'] },
      { text: 'Knights move in an L shape and can jump over pieces. Bring the knight out.',
        fen: '4k3/8/8/8/8/8/PPP5/1N2K3 w - - 0 1', answers: ['b1c3', 'b1d2'] },
      { text: 'Castling moves the king two squares towards a rook, and the rook hops over. Castle: move the king to g1.',
        fen: '4k3/8/8/8/8/8/5PPP/4K2R w K - 0 1', answers: ['e1g1'] },
    ],
  },
  {
    id: 'openings', icon: '🚀', title: 'Opening Principles', summary: 'Centre, development, king safety.',
    steps: [
      { text: 'Start by taking space in the centre. Move a central pawn two squares.',
        fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', answers: ['e2e4', 'd2d4'] },
      { text: 'Develop a knight towards the centre, where it controls the most squares.',
        fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', answers: ['g1f3', 'b1c3'] },
      { text: 'Your minor pieces are out. Get your king safe: castle.',
        fen: 'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4', answers: ['e1g1'] },
    ],
  },
  {
    id: 'tactics', icon: '⚔️', title: 'Tactical Patterns', summary: 'Forks, pins and skewers.',
    steps: [
      { text: 'A fork attacks two pieces at once. Find the knight move that hits the king and the rook.',
        fen: 'r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1', answers: ['d5c7'] },
      { text: 'A pinned piece cannot move without exposing something behind it. Pin the knight to the king.',
        fen: '4k3/8/2n5/8/8/8/8/4KB2 w - - 0 1', answers: ['f1b5'] },
      { text: 'A skewer attacks a valuable piece that must move, uncovering another. Check the king and win the queen.',
        fen: '4q3/4k3/8/8/8/8/6K1/R7 w - - 0 1', answers: ['a1e1'] },
    ],
  },
  {
    id: 'mates', icon: '🎯', title: 'Checkmate Patterns', summary: 'Back rank, smothered and ladder mates.',
    steps: [
      { text: 'The king is stuck behind its own pawns. Deliver the back rank mate.',
        fen: '6k1/5ppp/8/8/8/8/8/4R1K1 w - - 0 1', answers: ['e1e8'] },
      { text: 'The king is boxed in by its own pieces. Find the smothered mate with your knight.',
        fen: '6rk/6pp/8/6N1/8/8/8/6K1 w - - 0 1', answers: ['g5f7'] },
      { text: 'Two rooks mate like a ladder: one holds a rank, the other checks. Finish it.',
        fen: '7k/R7/8/8/8/8/8/1R4K1 w - - 0 1', answers: ['b1b8'] },
    ],
  },
  {
    id: 'endgames', icon: '👑', title: 'Endgames', summary: 'Mating, opposition and promotion.',
    steps: [
      { text: 'Your king protects the squares next to it. Mate with the queen.',
        fen: '7k/8/5K2/8/8/8/6Q1/8 w - - 0 1', answers: ['g2g7'] },
      { text: 'Kings facing each other with one square between: whoever must move gives way. Take the opposition.',
        fen: '8/4k3/8/8/4K3/4P3/8/8 w - - 0 1', answers: ['e4e5'] },
      { text: 'A pawn that reaches the last rank is promoted. Make a new queen.',
        fen: '8/4P1k1/8/8/8/8/8/4K3 w - - 0 1', answers: ['e7e8q'] },
    ],
  },
  {
    id: 'strategy', icon: '🧠', title: 'Strategy', summary: 'Passed pawns, open files and trades.',
    steps: [
      { text: 'A passed pawn has no enemy pawn to stop it, and here the king is too far away. Run!',
        fen: '8/8/8/P6k/8/8/8/K7 w - - 0 1', answers: ['a5a6'] },
      { text: 'Rooks belong on open files, with no pawns in the way. Place a rook on one.',
        fen: 'r4rk1/pp3ppp/8/8/8/8/PP3PPP/R4RK1 w - - 0 1', answers: ['a1c1', 'a1d1', 'a1e1', 'f1c1', 'f1d1', 'f1e1'] },
      { text: 'When you are ahead in material, trading pieces makes winning easier. Swap the queens.',
        fen: '4k3/8/8/3q4/8/8/8/3QKR2 w - - 0 1', answers: ['d1d5'] },
    ],
  },
];
