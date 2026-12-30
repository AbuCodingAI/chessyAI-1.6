// Talking to Lichess (https://lichess.org/api). Everything here runs in the
// browser: Lichess allows that, and signing in uses OAuth with PKCE, so no
// secret is involved. The access token stays in this browser.
const REAL_HOST = 'https://lichess.org';
const AUTH_KEY = 'lichessAuth';
const SCOPE = 'board:play';

// Tests can point the site at a stand-in Lichess, but only from this computer
export function host() {
  const custom = localStorage.getItem('lichessHost');
  const here = /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
  return custom && here && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(custom) ? custom : REAL_HOST;
}

export class LichessError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

// ---------- signing in ----------

const base64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomString = length => base64url(crypto.getRandomValues(new Uint8Array(length)));
export const challengeFor = async verifier =>
  base64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));

const redirectUri = () => `${location.origin}/`;
const clientId = () => location.host;

export function session() {
  try {
    const saved = JSON.parse(localStorage.getItem(AUTH_KEY));
    return saved?.token && saved.expires > Date.now() ? saved : null;
  } catch {
    return null;
  }
}

// Sends the player to Lichess to approve the app
export async function login() {
  const verifier = randomString(48);
  const state = randomString(16);
  sessionStorage.setItem('lichessLogin', JSON.stringify({ verifier, state }));
  const query = new URLSearchParams({
    response_type: 'code', client_id: clientId(), redirect_uri: redirectUri(), scope: SCOPE,
    code_challenge_method: 'S256', code_challenge: await challengeFor(verifier), state,
  });
  location.href = `${host()}/oauth?${query}`;
}

// Call when the page loads. Handles the return from Lichess if that is what
// happened: resolves with { username } on success, an Error otherwise, or null
// when this is an ordinary page load.
export async function finishLogin() {
  const params = new URLSearchParams(location.search);
  const pending = JSON.parse(sessionStorage.getItem('lichessLogin') || 'null');
  if (!pending || !(params.has('code') || params.has('error'))) return null;
  sessionStorage.removeItem('lichessLogin');
  history.replaceState(null, '', location.pathname + location.hash);
  if (params.get('state') !== pending.state) return new Error('The sign-in did not match this browser. Please try again.');
  if (params.has('error')) return new Error(params.get('error') === 'access_denied' ? 'Sign-in was cancelled.' : 'Lichess refused the sign-in.');

  const response = await fetch(`${host()}/api/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code', code: params.get('code'), code_verifier: pending.verifier,
      redirect_uri: redirectUri(), client_id: clientId(),
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) return new Error('Lichess did not give out a token. Please try again.');
  localStorage.setItem(AUTH_KEY, JSON.stringify({ token: data.access_token, expires: Date.now() + data.expires_in * 1000 }));
  const account = await get('/api/account', { auth: true });
  localStorage.setItem(AUTH_KEY, JSON.stringify({
    token: data.access_token, expires: Date.now() + data.expires_in * 1000, username: account.username,
  }));
  return { username: account.username };
}

export async function logout() {
  const current = session();
  localStorage.removeItem(AUTH_KEY);
  if (current) {
    // Tell Lichess to forget the token as well
    await fetch(`${host()}/api/token`, { method: 'DELETE', headers: { Authorization: `Bearer ${current.token}` } }).catch(() => {});
  }
}

// ---------- requests ----------

async function request(path, { auth = false, method = 'GET', form, accept = 'application/json', signal } = {}) {
  const headers = { Accept: accept };
  if (auth) {
    const current = session();
    if (!current) throw new LichessError('You are not signed in to Lichess.', 401);
    headers.Authorization = `Bearer ${current.token}`;
  }
  const response = await fetch(host() + path, { method, headers, signal, body: form ? new URLSearchParams(form) : undefined });
  if (response.ok) return response;
  let message = `Lichess answered ${response.status}.`;
  if (response.status === 429) message = 'Lichess is asking us to slow down. Please wait a minute and try again.';
  else if (response.status === 401) message = 'Your Lichess sign-in has expired. Please sign in again.';
  else if (response.status === 404) message = 'Lichess does not know that game or player.';
  else {
    const body = await response.json().catch(() => null);
    if (body?.error) message = typeof body.error === 'string' ? body.error : JSON.stringify(body.error);
  }
  throw new LichessError(message, response.status);
}

const get = async (path, options) => (await request(path, options)).json();

// Lines of newline-delimited JSON, as they arrive. Blank lines (keep-alives) are skipped.
export async function* ndjson(body) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) if (line.trim()) yield JSON.parse(line);
    }
    if (pending.trim()) yield JSON.parse(pending);
  } finally {
    reader.releaseLock?.();
  }
}

const stream = async (path, options) => ndjson((await request(path, { accept: 'application/x-ndjson', ...options })).body);

// ---------- looking at games (no sign-in needed) ----------

const safeName = name => {
  if (!/^[A-Za-z0-9_-]{2,30}$/.test(name)) throw new LichessError('That is not a valid Lichess username.', 400);
  return name;
};
const safeId = id => {
  if (!/^[A-Za-z0-9]{8}$/.test(id)) throw new LichessError('That is not a valid game ID.', 400);
  return id;
};

// Accepts a link, an 8-letter ID, or the 12-letter ID Lichess shows to players
export function gameIdFrom(text) {
  const match = /(?:lichess\.org\/)?([A-Za-z0-9]{8})(?:[A-Za-z0-9]{4})?(?:[/?#]|$)/.exec(text.trim());
  return match ? match[1] : null;
}

// Arenas that are on now or about to start: [{ id, name, minutes, clock, players, startsAt, started }]
export async function arenas() {
  const data = await get('/api/tournament');
  const rows = [...(data.started ?? []).map(t => ({ ...t, started: true })), ...(data.created ?? []).map(t => ({ ...t, started: false }))];
  return rows.filter(t => !t.variant || t.variant.key === 'standard').slice(0, 30).map(t => ({
    id: t.id, name: t.fullName ?? t.name ?? 'Arena', minutes: t.minutes, clock: t.clock ? `${t.clock.limit / 60}+${t.clock.increment}` : '',
    players: t.nbPlayers ?? 0, startsAt: t.startsAt, started: t.started,
  }));
}

// A Lichess study link: { id, chapter } or null
export function studyIdFrom(text) {
  const match = /lichess\.org\/study\/([A-Za-z0-9]{8})(?:\/([A-Za-z0-9]{8}))?/.exec(text.trim());
  return match ? { id: match[1], chapter: match[2] ?? null } : null;
}
// The chapters of a public study, as PGN text (one game for each chapter)
export async function exportStudy(id, chapter) {
  if (!/^[A-Za-z0-9]{8}$/.test(id)) throw new LichessError('That is not a valid study.', 400);
  const path = chapter && /^[A-Za-z0-9]{8}$/.test(chapter) ? `/api/study/${id}/${chapter}.pgn` : `/api/study/${id}.pgn`;
  return (await request(path, { accept: 'application/x-chess-pgn' })).text();
}

export const tvChannels = () => get('/api/tv/channels');
export const tvFeed = (channel, signal) => stream(channel === 'best' ? '/api/tv/feed' : `/api/tv/${encodeURIComponent(channel)}/feed`, { signal });
export const watchGame = (id, signal) => stream(`/api/stream/game/${safeId(id)}`, { signal });
// Who is playing right now: the best players of each time control, and the game each one is in
export const topPlayers = perf => get(`/api/player/top/10/${perf}`).then(data => data.users);
export const playersPlaying = ids => get(`/api/users/status?ids=${ids.join(',')}&withGameIds=true`);
export const userStatus = name => get(`/api/user/${safeName(name)}`);
// The records of one format, and the rating history of all of them (for the profile report)
export const userPerf = (name, perf) => get(`/api/user/${safeName(name)}/perf/${encodeURIComponent(perf)}`);
export const ratingHistory = name => get(`/api/user/${safeName(name)}/rating-history`);

// A player's games, newest first, for statistics. since/until are milliseconds.
export async function* userGames(name, { max = 500, since, until, signal } = {}) {
  const query = new URLSearchParams({ max, opening: 'true', moves: 'false', clocks: 'false', evals: 'false', ...(since ? { since } : {}), ...(until ? { until } : {}) });
  yield* await stream(`/api/games/user/${safeName(name)}?${query}`, { signal });
}

export async function recentGames(name, max = 15) {
  const games = [];
  for await (const game of await stream(`/api/games/user/${safeName(name)}?max=${max}&opening=true&moves=false`)) games.push(game);
  return games;
}

// Looking games up: one game by its ID, or a player's games (against one opponent, in one speed)
export const gameInfo = id => get(`/game/export/${safeId(id)}?moves=false&opening=true`);
export async function searchGames({ player, vs, speed, max = 25 }) {
  const query = new URLSearchParams({ max, opening: true, moves: false });
  if (vs) query.set('vs', safeName(vs));
  if (speed) query.set('perfType', speed);
  const games = [];
  for await (const game of await stream(`/api/games/user/${safeName(player)}?${query}`)) games.push(game);
  return games;
}

// The masters database: games between very strong players, by position. `play` is the moves so far in UCI.
const EXPLORER = 'https://explorer.lichess.ovh';
export async function mastersPosition(play) {
  const response = await fetch(`${EXPLORER}/masters?play=${play.join(',')}`);
  if (!response.ok) throw new LichessError(response.status === 429 ? 'The games database is busy. Try again in a minute.' : `The games database answered ${response.status}.`, response.status);
  return response.json();
}
export async function mastersGame(id) {
  if (!/^[A-Za-z0-9]{8}$/.test(id)) throw new LichessError('That is not a valid game ID.', 400);
  const response = await fetch(`${EXPLORER}/masters/pgn/${id}`);
  if (!response.ok) throw new LichessError('Could not fetch that game.', response.status);
  return response.text();
}

// One game, ready for the review page: { variant, startFen, sans, headers, result }
export async function exportGame(id) {
  const game = await get(`/game/export/${safeId(id)}?moves=true&opening=true&tags=true&clocks=true`);
  const name = side => {
    const player = game.players?.[side] ?? {};
    return player.user?.name ?? (player.aiLevel ? `Stockfish level ${player.aiLevel}` : 'Anonymous');
  };
  const result = game.winner === 'white' ? '1-0' : game.winner === 'black' ? '0-1' : game.status === 'started' ? '*' : '1/2-1/2';
  return {
    variant: ourVariant(game.variant), variantName: game.variant,
    startFen: game.initialFen && game.initialFen !== 'startpos' ? game.initialFen : null,
    sans: (game.moves || '').split(' ').filter(Boolean), result,
    clocks: game.clocks ?? null, increment: game.clock?.increment ?? 0,
    headers: {
      White: name('white'), Black: name('black'),
      ...(game.players?.white?.user?.title ? { WhiteTitle: game.players.white.user.title } : {}),
      ...(game.players?.black?.user?.title ? { BlackTitle: game.players.black.user.title } : {}),
      ...(game.players?.white?.rating ? { WhiteElo: String(game.players.white.rating) } : {}),
      ...(game.players?.black?.rating ? { BlackElo: String(game.players.black.rating) } : {}), Event: `${game.speed ?? ''} ${game.rated ? 'rated' : 'casual'}`.trim(),
      Site: `${host()}/${game.id}`, Date: new Date(game.createdAt).toISOString().slice(0, 10).replace(/-/g, '.'),
      WhiteElo: game.players?.white?.rating ?? '?', BlackElo: game.players?.black?.rating ?? '?',
      ...(game.opening ? { Opening: game.opening.name, ECO: game.opening.eco } : {}),
    },
  };
}

// Lichess's names for the variants this site can show
const VARIANTS = { standard: 'standard', fromPosition: 'standard', antichess: 'antichess', crazyhouse: 'crazyhouse', threeCheck: 'threecheck' };
export const ourVariant = key => VARIANTS[key] ?? null;
export const lichessVariant = ours => ({ threecheck: 'threeCheck' })[ours] ?? ours;

// ---------- playing (sign-in needed) ----------

export const account = () => get('/api/account', { auth: true });
export const events = signal => stream('/api/stream/event', { auth: true, signal });
export const boardGame = (id, signal) => stream(`/api/board/game/stream/${safeId(id)}`, { auth: true, signal });

// Looks for an opponent for as long as the returned request stays open
export async function seek({ variant, time, increment, rated, color }, signal) {
  const form = { time, increment, rated: Boolean(rated), variant: lichessVariant(variant) };
  if (color && color !== 'random') form.color = color;
  const response = await request('/api/board/seek', { auth: true, method: 'POST', form, signal });
  // The reply says nothing: it ends when an opponent was found
  await response.text();
}

const post = (path, options) => request(path, { auth: true, method: 'POST', ...options });
export const sendMove = (id, uci, offeringDraw = false) =>
  post(`/api/board/game/${safeId(id)}/move/${encodeURIComponent(uci)}${offeringDraw ? '?offeringDraw=true' : ''}`);
export const resign = id => post(`/api/board/game/${safeId(id)}/resign`);
export const abort = id => post(`/api/board/game/${safeId(id)}/abort`);
export const answerDraw = (id, yes) => post(`/api/board/game/${safeId(id)}/draw/${yes ? 'yes' : 'no'}`);
