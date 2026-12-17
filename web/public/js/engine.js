// Page side of the engine worker: ask for a move, get a promise.
let worker = null;
let nextId = 0;
const waiting = new Map();

function start() {
  worker = new Worker('/js/engine-worker.js', { type: 'module' });
  worker.onmessage = ({ data }) => {
    const request = waiting.get(data.id);
    waiting.delete(data.id);
    if (!request) return;
    if (data.error) request.reject(new Error(data.error));
    else request.resolve(data);
  };
  worker.onerror = () => stop('The chess engine could not start in this browser.');
}

// Abandons whatever the engine is doing
export function stop(reason = 'cancelled') {
  worker?.terminate();
  worker = null;
  for (const request of waiting.values()) request.reject(new Error(reason));
  waiting.clear();
}

// Resolves with { move } in UCI notation, plus whatever else the bot has to say
// Scores every position of a game on a worker of its own, so a bot's thinking is
// not disturbed. onItem receives { index, total, score, best } as they come in.
// Returns { done: Promise<void>, cancel() }.
export function analyseGame({ fen = 'startpos', moves, nodes = 450000, onItem }) {
  const task = new Worker('/js/engine-worker.js', { type: 'module' });
  let finish, fail;
  const done = new Promise((resolve, reject) => { finish = resolve; fail = reject; });
  task.onmessage = ({ data }) => {
    if (data.error) { task.terminate(); fail(new Error(data.error)); }
    else if (data.progress) onItem(data.progress);
    else if (data.finished) { task.terminate(); finish(); }
  };
  task.onerror = () => { task.terminate(); fail(new Error('The chess engine could not start in this browser.')); };
  task.postMessage({ id: 0, analyse: true, fen, moves, nodes });
  return { done, cancel() { task.terminate(); fail(new Error('cancelled')); } };
}

// fen: a position to play on from, instead of the usual start (standard chess only)
export function botMove({ bot, variant, moves, timeLeft, newGame, fen, rating }) {
  return ask({ bot, variant, moves, timeLeft, newGame, fen, rating });
}

function ask(message) {
  if (!worker) start();
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, ...message });
  });
}

// A quiet position where one side is clearly winning, about `target` pawns up.
// Resolves with { fen, advantage (centipawns), winner: 'w' | 'b' }.
export async function generatePosition({ target, color }) {
  return (await ask({ generate: true, target, color })).position;
}

// The best few moves in a position, [{ move, score }] best first (score for the side to move)
export async function topLines({ fen, moves, count = 3, nodes = 120000 }) {
  const lines = (await ask({ lines: true, fen, moves, count, nodes })).lines;
  return lines.sort((a, b) => b.score - a.score); // a shallow search can order them slightly wrong
}

// The engine's best move and score (for the side to move) after `moves` from `fen`
export async function evaluate({ fen, moves, nodes = 250000 }) {
  const { score, best } = await ask({ evaluate: true, fen, moves, nodes });
  return { score, best };
}
