// Runs Chessy (WebAssembly) away from the page, so thinking never freezes it.
import { Chess } from '/vendor/chess.js';
import { botById, levelFor, OPENINGS, REPERTOIRE } from './bots.js';
import { chooseChockerMove } from './chocker.js';
import { isQuiet } from './tactics.js';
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
function search(moves, { depth = 0, nodes = 0, milliseconds = 0 }, fen = 'startpos', avoid = []) {
  const text = new TextEncoder().encode(`${fen}\n${moves.join(' ')}\n${avoid.join(' ')}`);
  buffer().set(text);
  const length = wasm.search_position(text.length, depth, nodes, milliseconds);
  const reply = new TextDecoder().decode(buffer().slice(0, length));
  const [move, score] = reply.split(' ');
  if (move === 'error') throw new Error(reply);
  return { move, score: Number(score) };
}

const uci = move => move.from + move.to + (move.promotion || '');
const pick = list => list[Math.floor(Math.random() * list.length)];

function openingMove(game, lines = OPENINGS) {
  const played = game.history();
  const next = lines.filter(line => line.length > played.length &&
    played.every((san, i) => line[i] === san)).map(line => line[played.length]);
  if (!next.length) return null;
  const san = pick(next);
  return game.moves({ verbose: true }).find(m => m.san === san) || null;
}

// Every legal move with its score, judged `depth` half-moves ahead
// `fen` is the position the moves start from, when it is not the usual one
function scoreMoves(game, moves, depth, fen) {
  return game.moves({ verbose: true }).map(move => {
    game.move(move);
    let score;
    if (game.isCheckmate()) score = MATE;
    else if (game.isDraw()) score = 0;
    else score = -search([...moves, uci(move)], { depth: Math.max(1, depth - 1) }, fen || 'startpos').score;
    game.undo();
    return { move: uci(move), score };
  });
}

// A weaker player that still makes sensible moves: moves close to the best one
// are picked at random, the closer the likelier.
function casualMove(game, moves, { depth, spread, worst, book }, fen) {
  const opening = book && !fen && openingMove(game);
  if (opening) return uci(opening);
  const scored = scoreMoves(game, moves, depth, fen);
  const best = Math.max(...scored.map(s => s.score));
  const mate = scored.find(s => s.score === MATE);
  if (mate) return mate.move;
  const choices = scored.filter(s => best - s.score <= worst);
  const weights = choices.map(s => Math.exp((s.score - best) / spread));
  let roll = Math.random() * weights.reduce((a, b) => a + b, 0);
  return (choices.find((_, i) => (roll -= weights[i]) <= 0) || choices[0]).move;
}

function chooseMove(botId, moves, timeLeft, fen, rating) {
  const game = fen ? new Chess(fen) : new Chess();
  for (const m of moves) game.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] });
  const bot = botById(botId);

  if (bot.id === 'randy') return { move: uci(pick(game.moves({ verbose: true }))) };
  if (bot.id === 'chocker') return chooseChockerMove(game, moves, { search, scoreMoves }, timeLeft);
  if (bot.id === 'antiguess') {
    const scored = scoreMoves(game, moves, 3, fen);
    const worst = Math.min(...scored.map(s => s.score));
    return { move: pick(scored.filter(s => s.score === worst)).move };
  }
  if (bot.id === 'trashtalker') {
    const scored = scoreMoves(game, moves, 3, fen);
    const best = Math.max(...scored.map(s => s.score));
    const bad = scored.filter(s => best - s.score >= 150);
    return { move: pick(bad.length ? bad : scored).move };
  }
  if (bot.id === 'adaptive') {
    return { move: (rating ?? 1000) >= 1650 ? search(moves, { depth: 4 }, fen || 'startpos').move : casualMove(game, moves, levelFor(rating ?? 1000), fen) };
  }
  if (bot.casual) return { move: casualMove(game, moves, bot.casual, fen) };

  // The strongest bots follow a book of sound main lines for the first moves (standard chess, usual start)
  if ((bot.id === 'hard' || bot.id === 'max') && !fen && moves.length < 16) {
    const book = openingMove(game, REPERTOIRE);
    if (book) return { move: uci(book) };
  }
  const limit = { ...bot.search };
  // Do not lose on time in fast games
  if (timeLeft && limit.milliseconds) limit.milliseconds = Math.max(50, Math.min(limit.milliseconds, timeLeft * 30));
  return { move: search(moves, limit, fen || 'startpos').move };
}

// Scores every position of a game, for the review page. Each one is reported as
// soon as it is ready: { index, score (side to move), best, second }. Where the move
// played was the engine's choice, `second` is the best alternative: { score, move },
// which shows whether that move was the only good one.
// Each position gets the same amount of work (a number of nodes, not a time), so the
// same game always gets the same grades.
function analyse({ id, fen = 'startpos', moves, nodes }) {
  wasm.new_game();
  const game = fen === 'startpos' ? new Chess() : new Chess(fen);
  for (let index = 0; index <= moves.length; index++) {
    let item;
    const legal = game.isGameOver() ? [] : game.moves({ verbose: true });
    if (game.isGameOver()) item = { score: game.isCheckmate() ? -32000 : 0, best: null };
    else if (legal.length === 1) {
      // With one legal move the engine stops after a glance, so judge the position by what follows the move
      const only = legal[0];
      const uci = only.from + only.to + (only.promotion || '');
      const next = new Chess(game.fen());
      next.move(only);
      let score;
      if (next.isGameOver()) score = next.isCheckmate() ? 31999 : 0;
      else {
        const reply = search([...moves.slice(0, index), uci], { nodes }, fen).score;
        // a mate is one move further away from here than from there
        score = Math.abs(reply) >= 31700 ? -reply + Math.sign(reply) : -reply;
      }
      item = { score, best: uci, second: null };
    } else {
      const found = search(moves.slice(0, index), { nodes }, fen);
      item = { score: found.score, best: found.move, second: null };
      if (index < moves.length && moves[index] === found.move && found.score > -31000 && game.moves().length > 1) {
        const other = search(moves.slice(0, index), { nodes: Math.max(20000, nodes / 2) }, fen, [found.move]);
        if (other.move !== 'none' && other.move !== found.move) item.second = { score: other.score, move: other.move };
      }
    }
    postMessage({ id, progress: { index, total: moves.length + 1, ...item } });
    if (index < moves.length) game.move({ from: moves[index].slice(0, 2), to: moves[index].slice(2, 4), promotion: moves[index][4] });
  }
  postMessage({ id, finished: true });
}

// A position, reached by two weak sides playing each other, where `winner` is
// clearly ahead by about `target` pawns and nothing is hanging, for the conversion
// trainer. color: 'w' or 'b' to insist on that side being the one ahead.
function generate({ target, color }) {
  let window = [target * 100, target * 100 + 120];
  for (let attempt = 0; attempt < 60; attempt++) {
    if (attempt === 30) window = [window[0] * 0.8, window[1] + 100]; // be less picky
    // `side` ends up ahead: the other side plays carelessly
    const side = color || (attempt % 2 ? 'b' : 'w');
    const careless = { depth: 1, spread: 260, worst: 800 };
    const careful = { depth: 1, spread: 60, worst: 250 };
    wasm.new_game();
    const game = new Chess();
    const moves = [];
    for (let ply = 0; ply < 80 && !game.isGameOver(); ply++) {
      const book = ply < 8 ? openingMove(game) : null;
      const next = book ? uci(book) : casualMove(game, moves, game.turn() === side ? careful : careless);
      game.move({ from: next.slice(0, 2), to: next.slice(2, 4), promotion: next[4] });
      moves.push(next);
      // only positions where the side that is ahead is to move, so the trainer starts with your move
      if (ply < 12 || game.isGameOver() || game.isCheck() || game.turn() !== side) continue;
      const { score } = search(moves, { nodes: 12000 });
      if (score > window[1] + 250) break; // already lopsided: start another game
      if (score >= window[0] && score <= window[1] && isQuiet(game)) {
        const confirmed = search(moves, { nodes: 60000 }).score;
        if (confirmed >= window[0] - 30 && confirmed <= window[1] + 60) return { fen: game.fen(), advantage: confirmed, winner: side };
      }
    }
  }
  throw new Error('Could not find a suitable position. Please try again.');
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
    if (data.analyse) {
      await ready;
      analyse(data);
      return;
    }
    if (data.evaluate) {
      await ready;
      const found = search(data.moves, { nodes: data.nodes }, data.fen);
      postMessage({ id: data.id, score: found.score, best: found.move });
      return;
    }
    if (data.lines) { // the best few moves, each found by ruling out the ones before it
      await ready;
      const found = [], avoid = [];
      for (let i = 0; i < data.count; i++) {
        const next = search(data.moves, { nodes: data.nodes }, data.fen, avoid);
        if (next.move === 'none' || avoid.includes(next.move)) break;
        found.push(next); avoid.push(next.move);
      }
      postMessage({ id: data.id, lines: found });
      return;
    }
    if (data.generate) {
      await ready;
      postMessage({ id: data.id, position: generate(data) });
      return;
    }
    if (data.variant) {
      postMessage({ id: data.id, ...variantMove(data.variant, data.bot, data.moves, data.timeLeft) });
      return;
    }
    await ready;
    if (data.newGame) wasm.new_game();
    postMessage({ id: data.id, ...chooseMove(data.bot, data.moves, data.timeLeft, data.fen, data.rating) });
  } catch (error) {
    postMessage({ id: data.id, error: error.message });
  }
};
