// Runs Chessy (WebAssembly) away from the page, so thinking never freezes it.
import { Chess } from '/vendor/chess.js';
import { botById, OPENINGS } from './bots.js';
import { chooseChockerMove } from './chocker.js';
import { VariantGame } from './variants/rules.js';
import { chooseVariantMove } from './variants/ai.js';

const MATE = 100000;
let wasm = null;

async function load() {
  const [binary, network] = await Promise.all(
    ['/engine/chessy.wasm', '/engine/chessy.nnue'].map(async url => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`cannot load ${url}`);
      return response.arrayBuffer();
    }));

  // The few system calls the C++ library asks for
  const view = () => new DataView(wasm.memory.buffer);
  const system = {
    clock_time_get: (_clock, _precision, address) => {
      view().setBigUint64(address, BigInt(Math.round(performance.now() * 1e6)), true);
      return 0;
    },
    environ_sizes_get: (count, size) => {
      view().setUint32(count, 0, true);
      view().setUint32(size, 0, true);
      return 0;
    },
    environ_get: () => 0,
    proc_exit: code => { throw new Error(`engine stopped (${code})`); },
  };
  for (const name of ['fd_close', 'fd_fdstat_get', 'fd_read', 'fd_seek', 'fd_write']) {
    system[name] = () => 8; // "bad file descriptor": the engine prints nothing
  }

  const { instance } = await WebAssembly.instantiate(binary, { wasi_snapshot_preview1: system });
  wasm = instance.exports;
  wasm._initialize?.();
  buffer().set(new Uint8Array(network));
  if (!wasm.load_network(network.byteLength)) throw new Error('bad network file');
}

const buffer = () => new Uint8Array(wasm.memory.buffer, wasm.buffer_address(), 1 << 20);

// Best move and score (side to move) after `moves` from the start
function search(moves, { depth = 0, nodes = 0, milliseconds = 0 }) {
  const text = new TextEncoder().encode(`startpos\n${moves.join(' ')}`);
  buffer().set(text);
  const length = wasm.search_position(text.length, depth, nodes, milliseconds);
  const reply = new TextDecoder().decode(buffer().slice(0, length));
  const [move, score] = reply.split(' ');
  if (move === 'error') throw new Error(reply);
  return { move, score: Number(score) };
}

const uci = move => move.from + move.to + (move.promotion || '');
const pick = list => list[Math.floor(Math.random() * list.length)];

function openingMove(game) {
  const played = game.history();
  const next = OPENINGS.filter(line => line.length > played.length &&
    played.every((san, i) => line[i] === san)).map(line => line[played.length]);
  if (!next.length) return null;
  const san = pick(next);
  return game.moves({ verbose: true }).find(m => m.san === san) || null;
}

// Every legal move with its score, judged `depth` half-moves ahead
function scoreMoves(game, moves, depth) {
  return game.moves({ verbose: true }).map(move => {
    game.move(move);
    let score;
    if (game.isCheckmate()) score = MATE;
    else if (game.isDraw()) score = 0;
    else score = -search([...moves, uci(move)], { depth: Math.max(1, depth - 1) }).score;
    game.undo();
    return { move: uci(move), score };
  });
}

// A weaker player that still makes sensible moves: moves close to the best one
// are picked at random, the closer the likelier.
function casualMove(game, moves, { depth, spread, worst, book }) {
  const opening = book && openingMove(game);
  if (opening) return uci(opening);
  const scored = scoreMoves(game, moves, depth);
  const best = Math.max(...scored.map(s => s.score));
  const mate = scored.find(s => s.score === MATE);
  if (mate) return mate.move;
  const choices = scored.filter(s => best - s.score <= worst);
  const weights = choices.map(s => Math.exp((s.score - best) / spread));
  let roll = Math.random() * weights.reduce((a, b) => a + b, 0);
  return (choices.find((_, i) => (roll -= weights[i]) <= 0) || choices[0]).move;
}

function chooseMove(botId, moves, timeLeft) {
  const game = new Chess();
  for (const m of moves) game.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] });
  const bot = botById(botId);

  if (bot.id === 'randy') return { move: uci(pick(game.moves({ verbose: true }))) };
  if (bot.id === 'chocker') return chooseChockerMove(game, moves, { search, scoreMoves }, timeLeft);
  if (bot.id === 'antiguess') {
    const scored = scoreMoves(game, moves, 3);
    const worst = Math.min(...scored.map(s => s.score));
    return { move: pick(scored.filter(s => s.score === worst)).move };
  }
  if (bot.id === 'trashtalker') {
    const scored = scoreMoves(game, moves, 3);
    const best = Math.max(...scored.map(s => s.score));
    const bad = scored.filter(s => best - s.score >= 150);
    return { move: pick(bad.length ? bad : scored).move };
  }
  if (bot.casual) return { move: casualMove(game, moves, bot.casual) };

  const limit = { ...bot.search };
  // Do not lose on time in fast games
  if (timeLeft && limit.milliseconds) limit.milliseconds = Math.max(50, Math.min(limit.milliseconds, timeLeft * 30));
  return { move: search(moves, limit).move };
}

function variantMove(variant, botId, moves, timeLeft) {
  const game = new VariantGame(variant);
  for (const move of moves) game.moveUci(move);
  const level = botId === 'randy' ? { random: true } : { ...botById(botId).level };
  if (timeLeft && level.milliseconds) level.milliseconds = Math.max(50, Math.min(level.milliseconds, timeLeft * 30));
  return { move: chooseVariantMove(game, level) };
}

const ready = load();
ready.catch(() => {}); // reported when a standard game asks for a move

onmessage = async ({ data }) => {
  try {
    if (data.variant) {
      postMessage({ id: data.id, ...variantMove(data.variant, data.bot, data.moves, data.timeLeft) });
      return;
    }
    await ready;
    if (data.newGame) wasm.new_game();
    postMessage({ id: data.id, ...chooseMove(data.bot, data.moves, data.timeLeft) });
  } catch (error) {
    postMessage({ id: data.id, error: error.message });
  }
};
