// Chessy's WebAssembly engine, loaded in Node for the tools that build and check the trainers' data.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// ---------- the engine ----------
export let wasm;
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
export function search(fen, { moves = [], avoid = [], nodes = 25000 } = {}) {
  const text = new TextEncoder().encode(`${fen}\n${moves.join(' ')}\n${avoid.join(' ')}`);
  buffer().set(text);
  const length = wasm.search_position(text.length, 0, nodes, 0);
  const [move, score] = new TextDecoder().decode(buffer().slice(0, length)).split(' ');
  return { move, score: Number(score) };
}

