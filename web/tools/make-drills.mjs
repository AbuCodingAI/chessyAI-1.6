// Builds public/data/drills.json for the trainers from a sample of the Lichess
// puzzle database (CC0, https://database.lichess.org/#puzzles).
//
//   zstd -dc lichess_db_puzzle.csv.zst | head -200000 > sample.csv
//   node tools/make-drills.mjs sample.csv
//
// Chessy itself checks the sacrifice and "no tactic" positions.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import { loadSite } from '../test/load-site.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { moveFacts, isQuiet } = await loadSite('tactics.js');

// ---------- the engine ----------
let wasm;
const view = () => new DataView(wasm.memory.buffer);
const system = new Proxy({
  clock_time_get: (c, p, at) => { view().setBigUint64(at, BigInt(Date.now()) * 1000000n, true); return 0; },
  environ_sizes_get: (count, size) => { view().setUint32(count, 0, true); view().setUint32(size, 0, true); return 0; },
}, { get: (known, name) => known[name] || (() => 0) });
({ instance: { exports: wasm } } = await WebAssembly.instantiate(
  fs.readFileSync(path.join(root, 'public/engine/chessy.wasm')), { wasi_snapshot_preview1: system }));
wasm._initialize?.();
const buffer = () => new Uint8Array(wasm.memory.buffer, wasm.buffer_address(), 1 << 20);
const network = fs.readFileSync(path.join(root, 'public/engine/chessy.nnue'));
buffer().set(network);
wasm.load_network(network.length);
function search(fen, { moves = [], avoid = [], nodes = 25000 } = {}) {
  const text = new TextEncoder().encode(`${fen}\n${moves.join(' ')}\n${avoid.join(' ')}`);
  buffer().set(text);
  const length = wasm.search_position(text.length, 0, nodes, 0);
  const [move, score] = new TextDecoder().decode(buffer().slice(0, length)).split(' ');
  return { move, score: Number(score) };
}

const uciOf = m => m.from + m.to + (m.promotion || '');
const parts = uci => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
const fact = (fen, uci) => {
  const game = new Chess(fen);
  const move = game.move(parts(uci));
  return moveFacts([fen, game.fen()], [{ uci, color: move.color, from: move.from, to: move.to }])[0];
};

// ---------- reading the sample ----------
const rows = fs.readFileSync(process.argv[2], 'utf8').split('\n').slice(1, -1).map(line => {
  const [, before, moves, rating, deviation, popularity, plays, themes] = line.split(',');
  return { before, moves: moves?.split(' '), rating: +rating, deviation: +deviation, popularity: +popularity, plays: +plays, themes: themes?.split(' ') };
}).filter(r => r.themes && r.popularity >= 85 && r.plays >= 500 && r.deviation <= 90);

// The puzzle starts after the opponent's move
const puzzle = r => {
  const game = new Chess(r.before);
  game.move(parts(r.moves[0]));
  return { fen: game.fen(), solution: r.moves.slice(1), rating: r.rating };
};

// A spread of puzzles from easy to hard
const tactics = [];
const buckets = new Map();
for (const r of rows) {
  const bucket = Math.floor(r.rating / 100);
  if (bucket < 6 || bucket > 22 || (buckets.get(bucket) ?? 0) >= 40) continue;
  buckets.set(bucket, (buckets.get(bucket) ?? 0) + 1);
  tactics.push(puzzle(r));
}
tactics.sort((a, b) => a.rating - b.rating);

const MATES = { backRankMate: 'Back rank', smotheredMate: 'Smothered', anastasiaMate: "Anastasia's", arabianMate: 'Arabian', bodenMate: "Boden's", hookMate: 'Hook', doubleBishopMate: 'Two bishops', dovetailMate: 'Dovetail', mateIn1: 'Mate in 1', mateIn2: 'Mate in 2', mateIn3: 'Mate in 3' };
const mates = {};
for (const [theme, name] of Object.entries(MATES)) {
  const found = rows.filter(r => r.themes.includes(theme) && r.rating < 2000).slice(0, 25).map(puzzle);
  if (found.length >= 8) mates[name] = found.sort((a, b) => a.rating - b.rating);
}
console.log('tactics', tactics.length, 'mate patterns', Object.keys(mates).length);

// ---------- sacrifices ----------
const sacrifices = [];
const count = verdict => sacrifices.filter(s => s.verdict === verdict).length;
const WANTED = 40;
const started = Date.now();

// Sound: a puzzle whose first move gives up material, and Chessy agrees it is best
for (const r of rows) {
  if (count('sound') >= WANTED) break;
  if (!r.themes.includes('sacrifice') || r.themes.includes('mateIn1') || r.rating > 2100) continue;
  const p = puzzle(r);
  if (!fact(p.fen, p.solution[0]).sacrifice) continue;
  wasm.new_game();
  const found = search(p.fen, { nodes: 60000 });
  if (found.move === p.solution[0] && found.score >= 150) sacrifices.push({ fen: p.fen, sac: found.move, best: found.move, verdict: 'sound' });
}
console.log('sound', count('sound'));

// Tempting but wrong: in an ordinary position, a capture or check that gives up material
const quiet = [];
for (const r of rows) {
  if (count('bluff') >= WANTED && count('unneeded') >= WANTED && quiet.length >= 120) break;
  if (Date.now() - started > 1100000) break; // take what there is after about 18 minutes
  const fen = r.before;
  const game = new Chess(fen);
  if (game.isCheck() || +fen.split(' ')[5] < 10) continue;
  wasm.new_game();
  const best = search(fen);
  if (Math.abs(best.score) > 220 || !best.move || best.move === 'none') continue;

  // No tactic here: level, several reasonable moves, nothing hanging
  if (quiet.length < 120 && Math.abs(best.score) <= 160 && isQuiet(game)) {
    const bestMove = game.moves({ verbose: true }).find(m => uciOf(m) === best.move);
    const second = search(fen, { avoid: [best.move] });
    if (bestMove && !bestMove.captured && best.score - second.score <= 55) quiet.push({ fen });
  }

  const tempting = game.moves({ verbose: true })
    .filter(m => m.piece !== 'p' && m.piece !== 'k' && (m.captured || m.san.includes('+')) && uciOf(m) !== best.move)
    .filter(m => fact(fen, uciOf(m)).sacrifice);
  if (!tempting.length) continue;
  const move = tempting[0];
  const after = new Chess(fen);
  after.move(move);
  if (after.isGameOver()) continue;
  const score = -search(after.fen()).score;
  const loss = best.score - score;
  const verdict = loss >= 250 ? 'bluff' : loss >= 60 && loss <= 220 && score >= -180 && !fact(fen, best.move).sacrifice ? 'unneeded' : null;
  if (verdict && count(verdict) < WANTED) {
    sacrifices.push({ fen, sac: uciOf(move), best: best.move, verdict });
    if (count(verdict) % 10 === 0) console.log(verdict, count(verdict), 'quiet', quiet.length);
  }
}
console.log('bluff', count('bluff'), 'unneeded', count('unneeded'), 'quiet', quiet.length);

// ---------- positions reached by known lines ----------
const after = line => {
  const game = new Chess();
  for (const san of line.split(' ')) game.move(san); // throws on an illegal move
  return game.fen();
};
const position = (name, line, note) => ({ name, fen: after(line), note });

const scenarios = {
  closed: [
    position('French, Advance', 'e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3 Qb6 a3 c4', 'The centre is locked. White plays on the kingside; Black breaks with f6 and attacks b2 and b3.'),
    position("King's Indian", 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6 d5 Ne7', 'White pushes c5 on the queenside; Black plays f5 and attacks the king.'),
    position('Stonewall', 'd4 d5 e3 Nf6 Bd3 c5 c3 Nc6 f4 g6 Nf3 Bg7 O-O O-O', 'Fight for the e4 and e5 squares. A knight that reaches one of them is worth a lot.'),
    position('Czech Benoni', 'd4 Nf6 c4 c5 d5 e5 Nc3 d6 e4 Be7 Nf3 O-O', 'Slow manoeuvring: prepare b4 or f4 before opening anything.'),
  ],
  open: [
    position('Scotch', 'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nxc6 bxc6 e5 Qe7 Qe2 Nd5', 'Open lines: develop quickly and watch for pins on the e-file.'),
    position('Italian, open centre', 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4 exd4 cxd4 Bb4+ Bd2 Bxd2+ Nbxd2 d5 exd5 Nxd5', 'Piece activity decides. Look for checks and pins.'),
    position('Scandinavian', 'e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 Bf5 Bc4 e6', 'White has space and time; Black has a solid, open game.'),
    position('Danish Gambit declined', 'e4 e5 d4 exd4 c3 d5 exd5 Qxd5 cxd4 Nc6 Nf3 Bg4 Be2 Bb4+ Nc3', 'An isolated pawn and free pieces for both sides.'),
  ],
  middlegame: [
    position('Minority attack', 'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 c6 e3 Be7 Bd3 O-O Qc2 Nbd7 Nf3 Re8 O-O Nf8', 'White: push b4 and b5 to leave Black a weak pawn. Black: attack on the kingside.'),
    position('Isolated queen pawn', 'e4 c6 d4 d5 exd5 cxd5 c4 Nf6 Nc3 e6 Nf3 Be7 cxd5 Nxd5 Bd3 Nc6 O-O O-O Re1 Bf6', 'White attacks with the free pieces; Black blockades on d5 and trades pieces.'),
    position('Opposite-side castling', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3 O-O Qd2 Nc6 Bc4 Bd7 O-O-O Rc8', 'A race: whoever opens a file at the enemy king first usually wins.'),
    position('Hanging pawns', 'd4 Nf6 c4 e6 Nf3 b6 e3 Bb7 Bd3 d5 O-O Be7 Nc3 O-O b3 c5 Bb2 Nbd7 Qe2 Rc8 Rfd1 cxd4 exd4 dxc4 bxc4', "White's c- and d-pawns are strong while they can advance, weak once blockaded."),
  ],
  endgame: [
    { name: 'King and pawn: win it', fen: '4k3/8/4K3/4P3/8/8/8/8 w - - 0 1', goal: 'win', note: 'Your king is in front of the pawn. Keep it there and queen the pawn.' },
    { name: 'King and pawn: opposition', fen: '8/4k3/8/8/4K3/8/4P3/8 w - - 0 1', goal: 'win', note: 'Advance the king before the pawn, and keep a spare pawn move.' },
    { name: 'King and pawn: hold the draw', fen: '4k3/8/8/4P3/4K3/8/8/8 b - - 0 1', goal: 'draw', note: 'Take the opposition when the white king steps forward.' },
    { name: 'Rook ending: Lucena', fen: '1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1', goal: 'win', note: 'Build a bridge: bring the rook to the fourth rank to shelter your king.' },
    { name: 'Rook ending: Philidor', fen: '4k3/7R/r7/4P3/3K4/8/8/8 b - - 0 1', goal: 'draw', note: 'Keep your rook on the third rank until the pawn advances, then check from behind.' },
    { name: 'Mate with a queen', fen: '4k3/8/8/8/8/8/8/3QK3 w - - 0 1', goal: 'win', note: 'Box the king in, then bring your own king up. Beware stalemate.' },
    { name: 'Mate with a rook', fen: '4k3/8/8/8/8/8/8/R3K3 w - - 0 1', goal: 'win', note: 'Cut the king off with the rook and use the opposition.' },
    { name: 'Mate with two bishops', fen: '4k3/8/8/8/8/8/8/2B1KB2 w - - 0 1', goal: 'win', note: 'Drive the king into a corner with the bishops side by side.' },
    { name: 'Mate with bishop and knight', fen: '4k3/8/8/8/8/8/8/1N2KB2 w - - 0 1', goal: 'win', note: 'Mate only happens in a corner the bishop can reach.' },
  ],
};

const openings = {
  'Italian Game': 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O',
  'Ruy Lopez': 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O',
  'Sicilian Najdorf': 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6',
  'French Defence': 'e4 e6 d4 d5 Nc3 Nf6 Bg5 Be7 e5 Nfd7 Bxe7 Qxe7',
  'Caro-Kann': 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7',
  "Queen's Gambit Declined": 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 Nbd7',
  'London System': 'd4 d5 Bf4 Nf6 e3 c5 c3 Nc6 Nd2 e6 Ngf3 Bd6 Bg3 O-O',
  "King's Indian Defence": 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6',
};
Object.values(openings).forEach(after);

fs.writeFileSync(path.join(root, 'public/data/drills.json'), JSON.stringify({
  source: 'Puzzles and positions from database.lichess.org (CC0)', tactics, mates, sacrifices, quiet, scenarios, openings,
}));
console.log('written');
