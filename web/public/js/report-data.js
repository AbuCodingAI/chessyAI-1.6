// The numbers behind the profile report. Pure functions over what Lichess sends: no page, no storage.
// Sources: /api/user/{name} (formats played), /api/user/{name}/perf/{perf} (records) and /api/user/{name}/rating-history.

export const FORMATS = [
  ['bullet', 'Bullet'], ['blitz', 'Blitz'], ['rapid', 'Rapid'], ['classical', 'Classical'], ['ultraBullet', 'UltraBullet'],
  ['correspondence', 'Correspondence'], ['chess960', 'Chess960'], ['crazyhouse', 'Crazyhouse'], ['antichess', 'Antichess'],
  ['atomic', 'Atomic'], ['horde', 'Horde'], ['kingOfTheHill', 'King of the Hill'], ['racingKings', 'Racing Kings'], ['threeCheck', 'Three-check'],
];
export const PERIODS = [['7', 'Week', 7], ['30', 'Month', 30], ['90', '3 months', 90], ['365', 'Year', 365], ['all', 'All time', Infinity]];
const DAY = 86400000;

// The formats a player has played (rated games), most played first
export function playedFormats(user) {
  return FORMATS.map(([id, label]) => ({ id, label, ...user?.perfs?.[id] }))
    .filter(f => f.games > 0)
    .map(f => ({ id: f.id, label: f.label, games: f.games, rating: f.rating, provisional: !!f.prov }))
    .sort((a, b) => b.games - a.games);
}

const key = text => String(text).toLowerCase().replace(/[^a-z0-9]/g, '');

// One format's rating history as [{ t, rating }], oldest first. Lichess months count from 0.
export function pointsFor(histories, perf) {
  const found = (histories ?? []).find(h => key(h.name) === key(perf));
  return (found?.points ?? []).map(([y, m, d, rating]) => ({ t: Date.UTC(y, m, d), rating })).sort((a, b) => a.t - b.t);
}

// The part of a history inside the period (`days` back from `now`); the last point before it is kept so a
// line can start at the left edge with the rating the player had then
export function inPeriod(points, days, now = Date.now()) {
  if (!Number.isFinite(days)) return points;
  const cutoff = now - days * DAY;
  const before = points.filter(p => p.t < cutoff).at(-1);
  const inside = points.filter(p => p.t >= cutoff);
  return before ? [{ ...before, t: cutoff }, ...inside] : inside;
}

// What the rating did over the period: from the rating at its start (or the first game in it) to the latest
export function gain(points, days, now = Date.now()) {
  const part = inPeriod(points, days, now);
  if (part.length < 2) return null;
  const from = part[0].rating, to = part.at(-1).rating;
  return { from, to, delta: to - from, high: Math.max(...part.map(p => p.rating)), low: Math.min(...part.map(p => p.rating)) };
}

export const decimal = rating => Number.isFinite(rating) ? rating.toFixed(1) : '–';

// Hours and minutes for a time played, in seconds
export function playTime(seconds) {
  if (!seconds) return '–';
  const hours = Math.floor(seconds / 3600), minutes = Math.round(seconds % 3600 / 60);
  return hours >= 48 ? `${Math.round(hours / 24)} days` : hours ? `${hours} h ${minutes} min` : `${minutes} min`;
}

// The records of one format, flattened for showing. `perfData` is the /perf/{perf} answer.
export function summarise(perfData) {
  const perf = perfData?.perf ?? {}, stat = perfData?.stat ?? {}, count = stat.count ?? {};
  const game = result => result ? { rating: result.opRating, name: result.opId?.name ?? 'Anonymous', title: result.opId?.title ?? null, at: Date.parse(result.at), id: result.gameId } : null;
  const streak = side => ({ now: stat.resultStreak?.[side]?.cur?.v ?? 0, best: stat.resultStreak?.[side]?.max?.v ?? 0, id: stat.resultStreak?.[side]?.max?.to?.gameId ?? null });
  const total = (count.win ?? 0) + (count.loss ?? 0) + (count.draw ?? 0);
  return {
    rating: perf.glicko?.rating ?? null, deviation: perf.glicko?.deviation ?? null, provisional: !!perf.glicko?.provisional,
    games: perf.nb ?? count.rated ?? 0, progress: perf.progress ?? null,
    percentile: Number.isFinite(perfData?.percentile) ? perfData.percentile : null,
    highest: stat.highest ? { rating: stat.highest.int, at: Date.parse(stat.highest.at), id: stat.highest.gameId } : null,
    lowest: stat.lowest ? { rating: stat.lowest.int, at: Date.parse(stat.lowest.at), id: stat.lowest.gameId } : null,
    wins: count.win ?? 0, losses: count.loss ?? 0, draws: count.draw ?? 0, total,
    opponentAverage: count.opAvg ?? null, seconds: count.seconds ?? 0, tournaments: count.tour ?? 0,
    bestWins: (stat.bestWins?.results ?? []).map(game).slice(0, 5),
    worstLosses: (stat.worstLosses?.results ?? []).map(game).slice(0, 5),
    winStreak: streak('win'), lossStreak: streak('loss'),
    playStreak: stat.playStreak?.nb?.max?.v ?? 0,
  };
}

// "Better than 87% of players" from the percentile Lichess gives (the share of the format's players you are above)
export const betterThan = percentile => percentile === null ? null : Math.max(0, Math.min(100, Math.round(percentile * 10) / 10));
