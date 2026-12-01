// Checks the site's data against the chess rules, and that the browser engine runs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Chess } from 'chess.js';
import { VariantGame } from '../public/js/variants/rules.js';
import { chooseVariantMove } from '../public/js/variants/ai.js';

const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url));
const parts = uci => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });

// Lessons: every accepted answer is a legal move; mates really are mate
const source = read('public/js/lesson-data.js').toString().replace('export const', 'const');
const LESSONS = new Function(`${source}; return LESSONS;`)();
for (const lesson of LESSONS) {
  for (const [number, step] of lesson.steps.entries()) {
    for (const answer of step.answers) {
      const game = new Chess(step.fen);
      assert.doesNotThrow(() => game.move(parts(answer)), `${lesson.id} step ${number + 1}: ${answer}`);
      if (lesson.id === 'mates') assert.ok(game.isCheckmate(), `${lesson.id} step ${number + 1} is not mate`);
    }
  }
}
console.log(`lessons ok (${LESSONS.length})`);

// Puzzles: legal lines that end on the solver's move; mate puzzles end in mate
const puzzles = JSON.parse(read('public/data/puzzles.json'));
assert.ok(puzzles.length >= 40, 'too few puzzles');
assert.equal(new Set(puzzles.map(p => p.id)).size, puzzles.length, 'duplicate ids');
for (const puzzle of puzzles) {
  const game = new Chess(puzzle.fen);
  assert.equal(puzzle.solution.length % 2, 1, `puzzle ${puzzle.id} ends on the wrong side`);
  for (const move of puzzle.solution.filter((_, i) => i % 2 === 0)) {
    assert.ok(!move[4] || move[4] === 'q', `puzzle ${puzzle.id} needs an underpromotion`);
  }
  for (const move of puzzle.solution) assert.doesNotThrow(() => game.move(parts(move)), `puzzle ${puzzle.id}: ${move}`);
  const mate = puzzle.theme.match(/^Mate in (\d)/);
  if (mate) {
    assert.ok(game.isCheckmate(), `puzzle ${puzzle.id} does not end in mate`);
    assert.equal(puzzle.solution.length, 2 * mate[1] - 1, `puzzle ${puzzle.id} length`);
  }
}
console.log(`puzzles ok (${puzzles.length})`);

// Variants: replay games recorded with python-chess; legal moves and results
// must match in every position
const fingerprint = moves => {
  let value = 2166136261;
  for (const c of moves.sort().join(',')) value = Math.imul(value ^ c.charCodeAt(0), 16777619) >>> 0;
  return value;
};
const games = JSON.parse(read('test/variant-games.json'));
for (const [number, record] of games.entries()) {
  const game = new VariantGame(record.variant);
  for (const [i, move] of record.moves.entries()) {
    const where = `${record.variant} game ${number}, move ${i + 1}`;
    assert.equal(game.outcome(), null, `${where}: ended early`);
    assert.equal(fingerprint(game.moves().map(m => m.lan)), record.legal[i], `${where}: legal moves differ`);
    game.moveUci(move);
  }
  const end = game.outcome();
  assert.equal(end ? end.winner ?? 'draw' : null, record.result, `${record.variant} game ${number}: result`);
  while (game.undo());
  assert.equal(game.position.key(), new VariantGame(record.variant).position.key(), 'take back');
}
console.log(`variant rules ok (${games.length} games)`);

// Variant bots only ever answer with legal moves, and leave the game untouched
for (const variant of ['antichess', 'crazyhouse', 'threecheck']) {
  const game = new VariantGame(variant);
  for (let ply = 0; ply < 40 && !game.outcome(); ply++) {
    const key = game.position.key();
    const level = ply % 2 ? { depth: 2, spread: 120 } : { milliseconds: 30 };
    const move = chooseVariantMove(game, level);
    assert.equal(game.position.key(), key, `${variant}: search changed the position`);
    game.moveUci(move);
  }
}
console.log('variant bots ok');

// Engine: loads its network and finds a mate in one
let wasm;
const view = () => new DataView(wasm.memory.buffer);
const system = new Proxy({
  clock_time_get: (c, p, at) => { view().setBigUint64(at, BigInt(Date.now()) * 1000000n, true); return 0; },
  environ_sizes_get: (count, size) => { view().setUint32(count, 0, true); view().setUint32(size, 0, true); return 0; },
}, { get: (known, name) => known[name] || (() => 0) });
({ instance: { exports: wasm } } = await WebAssembly.instantiate(read('public/engine/chessy.wasm'), { wasi_snapshot_preview1: system }));
wasm._initialize?.();
const buffer = () => new Uint8Array(wasm.memory.buffer, wasm.buffer_address(), 1 << 20);
const network = read('public/engine/chessy.nnue');
buffer().set(network);
assert.equal(wasm.load_network(network.length), 1, 'network did not load');
const request = new TextEncoder().encode('6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1\n');
buffer().set(request);
const length = wasm.search_position(request.length, 4, 0, 0);
assert.match(new TextDecoder().decode(buffer().slice(0, length)), /^e1e8 /);
console.log('engine ok');
