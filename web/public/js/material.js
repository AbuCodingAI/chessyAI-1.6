// Captured pieces and the material count shown beside a player's name, for games on Lichess.
const VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const SYMBOLS = { p: '♟︎', n: '♞', b: '♝', r: '♜', q: '♛', k: '♚' };
const START = { p: 8, n: 2, b: 2, r: 2, q: 1 };

// What each colour has captured, and how far ahead it is: { w: '♟♟♞ +3', b: '' }.
// From the moves when there are some; from the board alone (a watched position) otherwise.
export function capturedNotes(game, { history } = {}) {
  const lost = { w: [], b: [] }; // pieces each colour has lost
  const onBoard = { w: {}, b: {} };
  for (const piece of game.board().flat()) if (piece) onBoard[piece.color][piece.type] = (onBoard[piece.color][piece.type] ?? 0) + 1;
  if (history?.length) {
    for (const move of history) if (move.captured) lost[move.color === 'w' ? 'b' : 'w'].push(move.captured);
  } else {
    for (const color of ['w', 'b']) for (const [type, count] of Object.entries(START)) {
      for (let i = 0; i < count - (onBoard[color][type] ?? 0); i++) lost[color].push(type);
    }
  }
  const material = color => Object.entries(onBoard[color]).reduce((sum, [type, n]) => sum + VALUES[type] * n, 0);
  const note = color => {
    const other = color === 'w' ? 'b' : 'w';
    const ahead = material(color) - material(other);
    return [...lost[other]].sort((a, b) => VALUES[b] - VALUES[a]).map(type => SYMBOLS[type]).join('') + (ahead > 0 ? ` +${ahead}` : '');
  };
  return { w: note('w'), b: note('b') };
}
