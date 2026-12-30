// Loading a player's games for the statistics, and keeping the compact form in this browser so the next visit
// only asks for what is new. Lichess: newest first, then older on request. Chess.com: one archive per month.
import * as lichess from './lichess.js';
import * as chesscom from './chesscom.js';
import { fromLichess, fromChesscom } from './game-stats.js';

const KEEP = 2500;
const cacheKey = (source, name) => `games:${source}:${name.toLowerCase()}`;

function read(source, name) {
  try { return JSON.parse(localStorage.getItem(cacheKey(source, name))) ?? { games: [], months: [] }; } catch { return { games: [], months: [] }; }
}
function write(source, name, cache) {
  cache.games = cache.games.sort((a, b) => b.t - a.t).slice(0, KEEP);
  try { localStorage.setItem(cacheKey(source, name), JSON.stringify(cache)); } catch { /* too big to keep: carry on without */ }
}
const merge = (games, more) => [...new Map([...games, ...more].map(g => [g.id, g])).values()];

export const cached = (source, name) => read(source, name).games;

// Lichess: what is new since the newest kept game; with `older`, a batch from before the oldest one
export async function loadLichess(name, { max = 500, older = false, onProgress = () => {}, signal } = {}) {
  const cache = read('lichess', name);
  const newest = cache.games.reduce((t, g) => Math.max(t, g.t), 0), oldest = cache.games.reduce((t, g) => Math.min(t, g.t), Infinity);
  const range = older && cache.games.length ? { until: oldest - 1 } : newest ? { since: newest + 1 } : {};
  let added = 0, seen = 0;
  for await (const game of lichess.userGames(name, { max, ...range, signal })) {
    seen++;
    const kept = fromLichess(game, name);
    if (kept) { cache.games.push(kept); added++; }
    if (seen % 25 === 0) onProgress(seen);
  }
  cache.games = merge([], cache.games);
  write('lichess', name, cache);
  return { games: cache.games, added, fetched: seen };
}

// Chess.com: the last `months` months; finished months are kept, the latest two are asked for again
export async function loadChesscom(name, { months = 12, onProgress = () => {} } = {}) {
  const cache = read('chesscom', name);
  const archives = (await chesscom.archiveList(name)).slice(-months);
  const fresh = new Set(archives.slice(-2));
  let done = 0;
  for (const url of archives.slice().reverse()) {
    if (cache.months.includes(url) && !fresh.has(url)) continue;
    const games = (await chesscom.monthGames(url)).map(g => fromChesscom(g, name)).filter(Boolean);
    cache.games = merge(cache.games, games);
    if (!cache.months.includes(url)) cache.months.push(url);
    onProgress(++done);
  }
  write('chesscom', name, cache);
  return { games: cache.games, added: done };
}
