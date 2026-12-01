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
export function botMove({ bot, variant, moves, timeLeft, newGame }) {
  if (!worker) start();
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, bot, variant, moves, timeLeft, newGame });
  });
}
