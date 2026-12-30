// Chess.com games, to look at and review. Read-only: Chess.com's public game archive needs no login, only a
// username, so nothing about you is sent beyond that name. You cannot play on Chess.com from here.
const API = 'https://api.chess.com/pub/player';

// The variants this site can show; the rest are listed but cannot be opened
const SUPPORTED = ['chess', 'crazyhouse'];

// "https://www.chess.com/member/Hikaru", "@hikaru" or "hikaru" -> "hikaru"
export function usernameFrom(text) {
  const match = /chess\.com\/(?:member|players?)\/([\w-]+)/i.exec(text ?? '');
  return (match ? match[1] : String(text ?? '').trim().replace(/^@/, '')).toLowerCase();
}

async function get(url) {
  const response = await fetch(url);
  if (response.status === 404) throw Object.assign(new Error('Chess.com does not know that player.'), { status: 404 });
  if (!response.ok) throw new Error(`Chess.com answered with an error (${response.status}). Try again in a minute.`);
  return response.json();
}

// What one archived game looks like in a list
export function summarise(game) {
  const winner = game.white?.result === 'win' ? 'white' : game.black?.result === 'win' ? 'black' : null;
  return {
    url: game.url, pgn: game.pgn, ended: game.end_time ?? 0, speed: game.time_class, rules: game.rules, rated: game.rated !== false,
    supported: SUPPORTED.includes(game.rules) && !!game.pgn,
    players: {
      white: { name: game.white?.username ?? 'Anonymous', rating: game.white?.rating },
      black: { name: game.black?.username ?? 'Anonymous', rating: game.black?.rating },
    },
    result: winner === 'white' ? '1–0' : winner === 'black' ? '0–1' : '½–½',
  };
}

// The latest games, newest first. Archives are one list per month, so months are read from the newest back
// until there are enough games.
export async function recentGames(name, count = 15) {
  const { archives = [] } = await get(`${API}/${encodeURIComponent(name)}/games/archives`);
  const games = [];
  for (const month of [...archives].reverse().slice(0, 4)) {
    const { games: batch = [] } = await get(month);
    games.push(...batch.map(summarise));
    if (games.length >= count) break;
  }
  return games.sort((a, b) => b.ended - a.ended).slice(0, count);
}

// The player's title (GM, IM ...), if they have one
export async function title(name) {
  try { return (await get(`${API}/${encodeURIComponent(name)}`)).title ?? null; } catch { return null; }
}

// Wins, draws and losses of `name` over the listed games, and their latest rating in each speed
export function tally(games, name) {
  const me = String(name).toLowerCase();
  const out = { win: 0, draw: 0, loss: 0, ratings: {} };
  for (const game of games) { // newest first
    const side = ['white', 'black'].find(c => game.players[c].name.toLowerCase() === me);
    if (!side) continue;
    const score = game.result === '½–½' ? 'draw' : (game.result === '1–0') === (side === 'white') ? 'win' : 'loss';
    out[score]++;
    const rating = game.players[side].rating;
    if (rating && !(game.speed in out.ratings)) out.ratings[game.speed] = rating;
  }
  return out;
}

// The monthly archive addresses of a player (oldest first), and the games of one month
export const archiveList = async name => (await get(`${API}/${encodeURIComponent(name)}/games/archives`)).archives ?? [];
export const monthGames = async url => (await get(url)).games ?? [];
