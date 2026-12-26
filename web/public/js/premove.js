// Where a premove may go. A premove is made before the opponent has replied, so it cannot rely on their
// pieces staying put: the opponent's pieces do not block it, and a capture may be aimed at a square that is
// empty now (a pawn capturing where a piece is about to arrive). Your own pieces stand in the way, except that a
// move may end on one: if the opponent captures it, that is a recapture. The move is checked again when its turn comes, and dropped if it is no longer legal then.
const FILES = 'abcdefgh';
const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const STRAIGHT = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAGONAL = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

const square = (file, rank) => FILES[file] + (rank + 1);

// `fen` is any position of the game; `from` a square holding a piece of `color`. Returns [{ from, to, promotion? }]
export function premoveMoves(fen, from, color) {
  const [placement, , castling = '-'] = fen.split(' ');
  const board = {};
  placement.split('/').forEach((row, i) => {
    let file = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) file += Number(ch);
      else board[square(file++, 7 - i)] = { color: ch === ch.toUpperCase() ? 'w' : 'b', type: ch.toLowerCase() };
    }
  });
  const piece = board[from];
  if (!piece || piece.color !== color) return [];

  const file = FILES.indexOf(from[0]), rank = Number(from[1]) - 1;
  const own = name => board[name]?.color === color;
  const inside = (f, r) => f >= 0 && f < 8 && r >= 0 && r < 8;
  const out = [];
  const add = (to, promotion) => out.push(promotion ? { from, to, promotion } : { from, to });

  const slide = directions => {
    for (const [df, dr] of directions) {
      for (let f = file + df, r = rank + dr; inside(f, r); f += df, r += dr) {
        add(square(f, r)); // an opponent's piece does not stop a premove; your own is where a recapture would land
        if (own(square(f, r))) break;
      }
    }
  };

  switch (piece.type) {
    case 'n':
      for (const [df, dr] of KNIGHT) if (inside(file + df, rank + dr)) add(square(file + df, rank + dr));
      break;
    case 'b': slide(DIAGONAL); break;
    case 'r': slide(STRAIGHT); break;
    case 'q': slide([...STRAIGHT, ...DIAGONAL]); break;
    case 'k': {
      for (const [df, dr] of [...STRAIGHT, ...DIAGONAL]) if (inside(file + df, rank + dr)) add(square(file + df, rank + dr));
      const home = color === 'w' ? 0 : 7;
      if (from === `e${home + 1}`) {
        const rights = color === 'w' ? ['K', 'Q'] : ['k', 'q'];
        const rookAt = name => board[name]?.type === 'r' && own(name);
        if (castling.includes(rights[0]) && rookAt(`h${home + 1}`) && !own(`f${home + 1}`) && !own(`g${home + 1}`)) add(`g${home + 1}`);
        if (castling.includes(rights[1]) && rookAt(`a${home + 1}`) && ![`b`, `c`, `d`].some(f => own(`${f}${home + 1}`))) add(`c${home + 1}`);
      }
      break;
    }
    case 'p': {
      const dir = color === 'w' ? 1 : -1;
      const last = color === 'w' ? 7 : 0;
      const target = (to, rankOf) => {
        if (rankOf === last) for (const promotion of ['q', 'r', 'b', 'n']) add(to, promotion);
        else add(to);
      };
      // straight ahead: the square may be empty by then
      if (inside(file, rank + dir) && !own(square(file, rank + dir))) {
        target(square(file, rank + dir), rank + dir);
        const start = color === 'w' ? 1 : 6;
        if (rank === start && !own(square(file, rank + 2 * dir))) target(square(file, rank + 2 * dir), rank + 2 * dir);
      }
      // a capture: aimed at a square that may hold a piece by then
      for (const df of [-1, 1]) {
        if (inside(file + df, rank + dir)) target(square(file + df, rank + dir), rank + dir);
      }
      break;
    }
  }
  return out;
}
