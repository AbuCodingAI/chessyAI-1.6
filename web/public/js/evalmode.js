// Two ways to show an evaluation.
//
//   Chessy      the engine's own number: what perfect play would score.
//   Personal    what the position is worth to a player of your rating. An engine happily says +9 for
//               knight and pawns against pawns, but a player still has to win it. The score is squeezed
//               towards a ceiling that rises with rating (about +3 for a beginner, +5 near 1800, +7 at
//               2800), so small edges are shown nearly as they are and huge ones as "winning, but go and do it".
//
// Mates are never changed: a mate in 5 is a mate in 5.
let mode = 'chessy', rating = 1500;

export function setEvalMode(newMode, newRating) {
  mode = newMode === 'personal' ? 'personal' : 'chessy';
  rating = Number(newRating) > 0 ? Number(newRating) : 1500;
}
export const evalMode = () => mode;

// The most a position can be worth to a player of this rating, in centipawns
export const ceiling = playerRating => 300 + Math.max(0, playerRating - 800) * 0.2;

export function personalCp(cp, playerRating = rating) {
  const top = ceiling(playerRating);
  return top * Math.tanh(cp / top);
}

// The score to show, in centipawns (a mate score has no pawn value and stays as it is)
export function shownCp(cp) {
  return mode === 'personal' && Math.abs(cp) < 31000 ? personalCp(cp) : cp;
}
