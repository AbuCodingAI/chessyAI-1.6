// Statistics over a player's games, from Lichess or Chess.com. Pure functions: no page, no network, no storage.
// A game is { id, source, t (ms), speed, white (I played White), me (my rating after), opp, oppRating,
//             result (1 won, .5 drawn, 0 lost), end, opening, url? }

export const ENDS = { mate: 'Checkmate', resign: 'Resignation', time: 'Time', draw: 'Agreement or rule', stalemate: 'Stalemate', other: 'Other' };
const DAY = 86400000;

// ---------- from the two sites ----------

const LICHESS_ENDS = { mate: 'mate', resign: 'resign', outoftime: 'time', timeout: 'time', draw: 'draw', stalemate: 'stalemate' };

// One game of Lichess's export (ndjson) for the player `name`; null when it does not count
export function fromLichess(game, name) {
  if (game.variant && game.variant !== 'standard') return null;
  if (!['mate', 'resign', 'outoftime', 'timeout', 'draw', 'stalemate', 'cheat', 'unknownFinish', 'variantEnd'].includes(game.status)) return null;
  const me = ['white', 'black'].find(c => game.players?.[c]?.user?.name?.toLowerCase() === name.toLowerCase());
  if (!me) return null;
  const other = me === 'white' ? 'black' : 'white';
  const mine = game.players[me], theirs = game.players[other];
  return {
    id: game.id, source: 'lichess', t: game.createdAt, speed: game.speed, white: me === 'white',
    me: Number.isFinite(mine.rating) ? mine.rating + (mine.ratingDiff ?? 0) : null,
    opp: theirs.user?.name ?? (theirs.aiLevel ? `Stockfish ${theirs.aiLevel}` : 'Anonymous'), oppRating: theirs.rating ?? null,
    result: !game.winner ? 0.5 : game.winner === me ? 1 : 0,
    end: LICHESS_ENDS[game.status] ?? 'other', opening: family(game.opening?.name),
  };
}

const CHESSCOM_DRAWS = new Set(['agreed', 'repetition', 'insufficient', '50move', 'timevsinsufficient']);

// One game of Chess.com's monthly archive for `name`
export function fromChesscom(game, name) {
  if (game.rules !== 'chess') return null;
  const me = ['white', 'black'].find(c => game[c]?.username?.toLowerCase() === name.toLowerCase());
  if (!me) return null;
  const mine = game[me], theirs = game[me === 'white' ? 'black' : 'white'];
  const won = mine.result === 'win', draw = CHESSCOM_DRAWS.has(mine.result) || mine.result === 'stalemate';
  const how = won ? theirs.result : mine.result; // how the game ended is the loser's result
  const end = draw ? (mine.result === 'stalemate' ? 'stalemate' : 'draw')
    : how === 'checkmated' ? 'mate' : how === 'resigned' ? 'resign' : how === 'timeout' ? 'time' : 'other';
  return {
    id: game.uuid ?? game.url, source: 'chesscom', t: (game.end_time ?? 0) * 1000, speed: game.time_class, white: me === 'white',
    me: mine.rating ?? null, opp: theirs.username ?? 'Anonymous', oppRating: theirs.rating ?? null,
    result: won ? 1 : draw ? 0.5 : 0, end, opening: family(openingFromPgn(game.pgn)), url: game.url,
  };
}

// "Sicilian Defense: Najdorf Variation" -> "Sicilian Defense"
export function family(name) {
  return name ? String(name).split(':')[0].trim() : '';
}

function openingFromPgn(pgn) {
  const url = /\[ECOUrl "[^"]*\/openings\/([^"]+)"\]/.exec(pgn ?? '')?.[1];
  return url ? url.replace(/-\d.*$/, '').replace(/-/g, ' ') : '';
}

// ---------- the statistics ----------

export const score = list => list.length ? list.reduce((sum, g) => sum + g.result, 0) / list.length : null;
const count = (list, value) => list.filter(g => g.result === value).length;
const tally = list => ({ games: list.length, win: count(list, 1), draw: count(list, 0.5), loss: count(list, 0), score: score(list), winRate: list.length ? count(list, 1) / list.length : null });

export const record = tally;

export function filterGames(games, { speed = 'all', color = 'all' } = {}) {
  return games.filter(g => (speed === 'all' || g.speed === speed) && (color === 'all' || (color === 'white') === g.white));
}

export const speedsPlayed = games => [...new Set(games.map(g => g.speed))].filter(Boolean)
  .sort((a, b) => games.filter(g => g.speed === b).length - games.filter(g => g.speed === a).length);

// Results by the opponent's rating, in bands of `step` (1600-1699 and so on), lowest first
// With `origin`, the bands start there instead of at a multiple of the step (a range of 1625 to 1900 in steps of 50
// gives 1625-1674, 1675-1724 and so on)
export function byOpponentRating(games, step = 100, origin = 0) {
  const bands = new Map();
  for (const g of games) {
    if (!Number.isFinite(g.oppRating)) continue;
    if (g.oppRating < origin) continue;
    const from = origin + Math.floor((g.oppRating - origin) / step) * step;
    if (!bands.has(from)) bands.set(from, []);
    bands.get(from).push(g);
  }
  return [...bands].sort((a, b) => a[0] - b[0]).map(([from, list]) => ({ from, to: from + step - 1, ...tally(list) }));
}

// Local hour of day (0-23) and day of week (0 = Monday)
export const byHour = games => Array.from({ length: 24 }, (_, h) => tally(games.filter(g => new Date(g.t).getHours() === h)));
export const byWeekday = games => Array.from({ length: 7 }, (_, d) => tally(games.filter(g => (new Date(g.t).getDay() + 6) % 7 === d)));

// Games per day for the last year: Map of 'YYYY-MM-DD' -> number
export const dayKey = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export function activity(games, now = Date.now()) {
  const days = new Map();
  for (const g of games) if (g.t >= now - 371 * DAY) days.set(dayKey(g.t), (days.get(dayKey(g.t)) ?? 0) + 1);
  return days;
}

// How games ended, for wins, losses and draws separately: { win: {mate: 3, ...}, loss: {...}, draw: {...} }
export function endings(games) {
  const out = { win: {}, loss: {}, draw: {} };
  for (const g of games) {
    const side = g.result === 1 ? 'win' : g.result === 0 ? 'loss' : 'draw';
    out[side][g.end] = (out[side][g.end] ?? 0) + 1;
  }
  return out;
}

// The opponents met most, and the toughest (lowest score against, with at least `min` games)
export function opponents(games, min = 3) {
  const by = new Map();
  for (const g of games) by.set(g.opp, [...(by.get(g.opp) ?? []), g]);
  const list = [...by].map(([name, list]) => ({ name, ...tally(list) }));
  return {
    list: list.sort((a, b) => b.games - a.games || a.name.localeCompare(b.name)),
    rival: list.reduce((best, o) => !best || o.games > best.games ? o : best, null),
    toughest: list.filter(o => o.games >= min).sort((a, b) => a.score - b.score || b.games - a.games)[0] ?? null,
    distinct: list.length,
  };
}

// Openings (the family before the colon) for one colour: most played, best score, worst score
export function openings(games, color, min = 3) {
  const by = new Map();
  for (const g of games) if (g.opening && g.white === (color === 'white')) by.set(g.opening, [...(by.get(g.opening) ?? []), g]);
  const list = [...by].map(([name, list]) => ({ name, ...tally(list) }));
  const enough = list.filter(o => o.games >= min);
  return {
    list: list.sort((a, b) => b.games - a.games || a.name.localeCompare(b.name)),
    best: enough.sort((a, b) => b.score - a.score || b.games - a.games)[0] ?? null,
    worst: enough.sort((a, b) => a.score - b.score || b.games - a.games)[0] ?? null,
  };
}

// Average rating over the last N games (newest first), for each N that there are games for
export function rollingAverages(games, sizes = [10, 20, 50, 100, 200, 500]) {
  const rated = games.filter(g => Number.isFinite(g.me)).sort((a, b) => b.t - a.t);
  return sizes.filter(n => rated.length >= Math.min(n, 1)).map(n => {
    const part = rated.slice(0, n);
    return { n, games: part.length, rating: part.reduce((s, g) => s + g.me, 0) / part.length };
  });
}

// Rating change over the last `n` games: from the rating after the game before them to the latest
export function recentChange(games, n = 30) {
  const rated = games.filter(g => Number.isFinite(g.me)).sort((a, b) => a.t - b.t);
  if (rated.length < 2) return null;
  const last = rated.slice(-n);
  const before = rated.length > n ? rated[rated.length - n - 1] : last[0];
  const delta = last.at(-1).me - before.me;
  return { games: last.length, from: before.me, to: last.at(-1).me, delta };
}

export function days(games) {
  const active = new Set(games.map(g => dayKey(g.t)));
  return { active: active.size, perDay: active.size ? games.length / active.size : 0 };
}

// Two players side by side
export function compare(a, b) {
  const one = games => ({
    ...tally(games), opponentAverage: games.filter(g => Number.isFinite(g.oppRating)).reduce((s, g, _, l) => s + g.oppRating / l.length, 0) || null,
    distinct: opponents(games).distinct, ...days(games), top: openings(games, 'white').list.slice(0, 1).concat(openings(games, 'black').list.slice(0, 1)),
    rating: rollingAverages(games, [10])[0]?.rating ?? null,
  });
  return [one(a), one(b)];
}

// A short note under the opponent bands: where the player does best and worst
export function bandNote(bands, min = 5) {
  const enough = bands.filter(b => b.games >= min);
  if (enough.length < 2) return '';
  const best = enough.reduce((x, y) => y.score > x.score ? y : x), worst = enough.reduce((x, y) => y.score < x.score ? y : x);
  return `Best against ${best.from}-${best.to} (${Math.round(100 * best.score)}% score), hardest against ${worst.from}-${worst.to} (${Math.round(100 * worst.score)}%).`;
}
