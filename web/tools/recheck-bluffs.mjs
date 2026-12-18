// Drops the "bluff" sacrifices in public/data/drills.json that still leave the player ahead.
// A bluff has to throw the advantage away (see BLUFF_KEEPS in make-drills.mjs).
//   node tools/recheck-bluffs.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import { wasm, search } from './node-engine.mjs';

const BLUFF_KEEPS = 40;
const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public/data/drills.json');
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
const kept = [];
let dropped = 0;
for (const item of data.sacrifices) {
  if (item.verdict !== 'bluff') { kept.push(item); continue; }
  const game = new Chess(item.fen);
  game.move({ from: item.sac.slice(0, 2), to: item.sac.slice(2, 4), promotion: item.sac[4] });
  wasm.new_game();
  const score = -search(game.fen(), { nodes: 200000 }).score; // for the side that made the sacrifice
  if (score <= BLUFF_KEEPS) kept.push(item);
  else { dropped++; console.log(`dropped ${item.sac} in ${item.fen}: still ${(score / 100).toFixed(1)}`); }
}
data.sacrifices = kept;
fs.writeFileSync(file, JSON.stringify(data));
console.log(`kept ${kept.filter(s => s.verdict === 'bluff').length} bluffs, dropped ${dropped}`);
