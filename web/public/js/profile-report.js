// The profile report: one Lichess player, one format at a time. The formats played are listed at the side;
// the page shows the rating (to a decimal), its graph over a chosen period, where it ranks, the records
// (best wins, streaks, opponents), and the average accuracy of the games reviewed on this site.
import * as lichess from './lichess.js';
import { reviews, profile } from './store.js';
import { metrics } from './insights-data.js';
import { typicalAccuracy } from './analysis.js';
import { nameNodes } from './titles.js';
import { loadLichess, loadChesscom, cached } from './games-load.js';
import { usernameFrom } from './chesscom.js';
import { renderGameStats } from './game-stats-ui.js';
import { compare as compareGames } from './game-stats.js';
import { PERIODS, playedFormats, pointsFor, inPeriod, gain, decimal, playTime, summarise, betterThan } from './report-data.js';

const $ = id => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';
const USER_KEY = 'reportUser';

const el = (tag, props = {}, ...children) => { const n = Object.assign(document.createElement(tag), props); n.append(...children); return n; };
const svg = (tag, attrs = {}) => { const n = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
const date = t => new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
const signed = n => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}`;

let state = null; // { user, formats, histories, format, period, perf: {format: summary} }

export function initReport() {
  $('report-go').onclick = () => load($('report-user').value.trim());
  $('report-user').onkeydown = event => { if (event.key === 'Enter') load($('report-user').value.trim()); };
  $('report-period').replaceChildren(...PERIODS.map(([id, label]) => el('button', { type: 'button', textContent: label, onclick: () => { if (state) { state.period = id; render(); } } })));
  $('report-period').dataset.ready = '1';
  $('report-older').onclick = () => loadStats(true);
  $('report-compare-go').onclick = compareWith;
  $('report-combine').onclick = () => { saveExtras(); statsFor = null; loadStats(false); };
  $('report-compare-user').onkeydown = event => { if (event.key === 'Enter') compareWith(); };
}

// #report or #report/name
export function showReport(name) {
  const wanted = name || localStorage.getItem(USER_KEY) || profile.lichess?.name || '';
  $('report-user').value = wanted;
  if (wanted && state?.user.username.toLowerCase() !== wanted.toLowerCase()) load(wanted);
  else if (!wanted) say('Type a Lichess username to see its report. Log in with Lichess on your profile to open yours straight away.', false);
}

function say(text, bad = true) {
  $('report-message').textContent = text;
  $('report-message').className = bad ? 'feedback bad' : 'feedback';
}

async function load(name) {
  if (!name) return;
  say('Asking Lichess…', false);
  $('report-body').hidden = true;
  try {
    const [user, first] = await Promise.all([lichess.userStatus(name), lichess.ratingHistory(name).catch(() => [])]);
    // Lichess sometimes sends an empty history when busy: ask once more before giving up on the graph
    let histories = first;
    if (!histories.length) { await new Promise(r => setTimeout(r, 1500)); histories = await lichess.ratingHistory(name).catch(() => []); }
    const formats = playedFormats(user);
    if (!formats.length) return say(`${user.username} has no rated games yet.`);
    localStorage.setItem(USER_KEY, user.username);
    const keep = state?.user.username === user.username ? state : null;
    state = { user, formats, histories, format: keep?.format && formats.some(f => f.id === keep.format) ? keep.format : formats[0].id, period: keep?.period ?? '90', perf: {} };
    if (!keep && pointsFor(histories, state.format).filter(p => p.t >= Date.now() - 90 * 86400000).length < 1) state.period = 'all'; // nothing lately: show it all
    say('', false);
    await render();
  } catch (error) {
    say(error.message);
  }
}

async function render() {
  const { user, formats, format } = state;
  $('report-body').hidden = false;
  $('report-formats').replaceChildren(el('h3', { textContent: 'Formats played' }), ...formats.map(f => {
    const row = el('button', { type: 'button', className: 'format-row', onclick: () => { state.format = f.id; render(); } },
      el('strong', { textContent: f.label }), el('span', { textContent: `${f.rating}${f.provisional ? '?' : ''}` }), el('small', { textContent: `${f.games.toLocaleString()} games` }));
    row.setAttribute('aria-pressed', String(f.id === format));
    return row;
  }));
  [...$('report-period').children].forEach((button, i) => button.setAttribute('aria-pressed', String(PERIODS[i][0] === state.period)));
  $('report-name').replaceChildren(...nameNodes(user.title ? `${user.title} ${user.username}` : user.username));

  const wanted = format;
  if (!state.perf[wanted]) {
    $('report-main').setAttribute('aria-busy', 'true');
    try { state.perf[wanted] = summarise(await lichess.userPerf(user.username, wanted)); } catch (error) { return say(error.message); }
    finally { $('report-main').removeAttribute('aria-busy'); }
    if (state?.format !== wanted) return; // the player moved on while it loaded
  }
  const s = state.perf[wanted];
  const label = formats.find(f => f.id === wanted).label;
  const points = pointsFor(state.histories, wanted);
  const days = PERIODS.find(p => p[0] === state.period)[2];
  const g = gain(points, days);

  $('report-rating').textContent = decimal(s.rating);
  $('report-rating-note').textContent = `${label}${s.deviation ? ` · uncertainty ±${Math.round(s.deviation)}` : ''}${s.provisional ? ' · provisional' : ''}`;
  const percentile = betterThan(s.percentile);
  $('report-better').textContent = percentile === null
    ? 'Lichess gives no ranking for this format yet (it needs a settled rating).'
    : `You are better than ${percentile}% of ${label} players on Lichess.`;

  const m = metrics(reviews, user.username);
  const typical = s.rating ? typicalAccuracy(s.rating) : null;
  $('report-accuracy').textContent = m.accuracy === null
    ? 'Review some of this player\'s games on this site to see an average accuracy.'
    : `Average accuracy over ${m.games} reviewed game${m.games > 1 ? 's' : ''}: ${Math.round(m.accuracy)}%${typical ? ` (about ${Math.round(typical)}% is typical at ${Math.round(s.rating)})` : ''}.`;

  const stat = (value, note) => el('div', { className: 'stat' }, el('strong', { textContent: value }), el('small', { textContent: note }));
  const period = PERIODS.find(p => p[0] === state.period)[1].toLowerCase();
  $('report-stats').replaceChildren(
    stat(g ? signed(g.delta) : '–', `Rating change, ${period}`),
    stat(s.highest ? String(s.highest.rating) : '–', s.highest ? `Highest, ${date(s.highest.at)}` : 'Highest'),
    stat(s.lowest ? String(s.lowest.rating) : '–', 'Lowest'),
    stat(s.opponentAverage ? String(Math.round(s.opponentAverage)) : '–', 'Average opponent rating'),
    stat(String(s.winStreak.best), 'Longest winning streak'),
    stat(String(s.lossStreak.best), 'Longest losing streak'),
    stat(s.winStreak.now ? String(s.winStreak.now) : s.lossStreak.now ? `−${s.lossStreak.now}` : '0', 'Current streak'),
    stat(playTime(s.seconds), 'Time played'),
    stat(String(s.playStreak), 'Most games in a row'),
    stat(s.progress === null ? '–' : signed(s.progress), 'Last 12 games'));

  graph(inPeriod(points, days), g);
  record(s);
  list($('report-best'), s.bestWins, 'No wins recorded.');
  list($('report-worst'), s.worstLosses, 'No losses recorded.');
  { const e = readExtras(user.username); $('report-extra').value = e.lichess.join(', '); $('report-extra-cc').value = e.chesscom; }
  loadStats(false);
  $('report-link').href = `${lichess.host()}/@/${encodeURIComponent(user.username)}/perf/${encodeURIComponent(wanted)}`;
}

// The rating over the period, with the high and low marked
function graph(points, g) {
  const box = $('report-graph');
  box.replaceChildren();
  if (points.length < 2) return box.append(Object.assign(svg('text', { x: 10, y: 45, fill: 'currentColor', 'font-size': 7 }), { textContent: state.histories.length ? 'No rated games in this period.' : 'Lichess sent no rating history. Try again in a minute.' }));
  const lo = Math.min(...points.map(p => p.rating)), hi = Math.max(...points.map(p => p.rating));
  const pad = Math.max(10, (hi - lo) * 0.15), min = lo - pad, max = hi + pad;
  const t0 = points[0].t, t1 = points.at(-1).t || t0 + 1;
  const x = t => 30 + (t - t0) * 280 / (t1 - t0 || 1), y = r => 80 - (r - min) * 70 / (max - min);
  for (const r of [lo, Math.round((lo + hi) / 2), hi]) {
    box.append(svg('line', { x1: 30, x2: 310, y1: y(r), y2: y(r), stroke: 'currentColor', 'stroke-opacity': .15 }),
      Object.assign(svg('text', { x: 2, y: y(r) + 3, 'font-size': 8, fill: 'currentColor' }), { textContent: Math.round(r) }));
  }
  box.append(svg('polyline', { points: points.map(p => `${x(p.t)},${y(p.rating)}`).join(' '), fill: 'none', stroke: 'var(--accent)', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
  for (const [rating, colour] of [[hi, '#2f9e5b'], [lo, '#cc3a33']]) {
    const p = points.find(q => q.rating === rating);
    box.append(svg('circle', { cx: x(p.t), cy: y(p.rating), r: 3, fill: colour }));
  }
  box.append(Object.assign(svg('text', { x: 30, y: 89, 'font-size': 7, fill: 'currentColor' }), { textContent: date(t0) }),
    Object.assign(svg('text', { x: 310, y: 89, 'font-size': 7, fill: 'currentColor', 'text-anchor': 'end' }), { textContent: date(points.at(-1).t) }));
  box.setAttribute('aria-label', `Rating from ${Math.round(points[0].rating)} to ${Math.round(points.at(-1).rating)}${g ? `, a change of ${signed(g.delta)}` : ''}`);
}

// Wins, draws and losses as a bar
function record(s) {
  const part = (n, cls, name) => el('span', { className: `seg ${cls}`, style: `width:${s.total ? 100 * n / s.total : 0}%`, title: `${name}: ${n.toLocaleString()}` });
  $('report-bar').replaceChildren(part(s.wins, 'win', 'Won'), part(s.draws, 'draw', 'Drawn'), part(s.losses, 'loss', 'Lost'));
  $('report-record').textContent = s.total
    ? `${s.wins.toLocaleString()} won (${Math.round(100 * s.wins / s.total)}%), ${s.draws.toLocaleString()} drawn (${Math.round(100 * s.draws / s.total)}%), ${s.losses.toLocaleString()} lost (${Math.round(100 * s.losses / s.total)}%). ${s.tournaments.toLocaleString()} in tournaments.`
    : 'No finished games.';
}

// Best wins or worst losses: the opponent, their rating, and a link to review the game here
function list(box, games, empty) {
  box.replaceChildren(...(games.length ? games : [null]).map(game => game
    ? el('li', {}, el('strong', { textContent: String(game.rating ?? '?') }), ' ', ...nameNodes(game.title ? `${game.title} ${game.name}` : game.name),
      ` · ${date(game.at)} · `, el('a', { href: `#review/lichess/${game.id}`, textContent: 'Review' }))
    : el('li', { className: 'muted', textContent: empty })));
}

// ---------- the statistics from the games ----------

let statsFor = null; // the player the statistics on the page belong to
let loading = false;

async function loadStats(older) {
  const name = state.user.username;
  const extras = readExtras(name);
  const draw = games => renderGameStats($('report-games'), [...games, ...extras.lichess.flatMap(n => cached('lichess', n)), ...(extras.chesscom ? cached('chesscom', extras.chesscom) : [])]);
  const note = text => { $('report-games-note').textContent = text; };
  if (statsFor !== name) { // a different player: show what is kept, then ask for what is new
    statsFor = name;
    $('report-games').replaceChildren();
    draw(cached('lichess', name));
  }
  if (loading) return;
  loading = true;
  $('report-older').disabled = true;
  try {
    note('Loading games from Lichess…');
    const { games, added } = await loadLichess(name, { max: 500, older, onProgress: n => note(`Loading games from Lichess… ${n}`) });
    note(`${games.length.toLocaleString()} standard games kept in this browser${added ? `, ${added} new` : ''}. Lichess sends about 20 a second, so older games are loaded 500 at a time.`);
    const names = [];
    for (const other of extras.lichess) { note(`Loading games of ${other}…`); await loadLichess(other, { max: 500 }); names.push(other); }
    if (extras.chesscom) { note(`Loading Chess.com games of ${extras.chesscom}…`); await loadChesscom(extras.chesscom); names.push(extras.chesscom); }
    if (names.length) note(`${games.length.toLocaleString()} games of ${name}, combined with ${names.join(', ')}.`);
    if (state?.user.username === name) draw(games);
  } catch (error) {
    note(`${error.message} ${cached('lichess', name).length ? 'Showing the games kept from before.' : ''}`);
  } finally {
    loading = false;
    $('report-older').disabled = false;
  }
}

async function compareWith() {
  const other = $('report-compare-user').value.trim();
  const say = (text, bad = true) => { $('report-compare-message').textContent = text; $('report-compare-message').className = bad ? 'feedback bad' : 'feedback'; };
  if (!other || !state) return;
  say('Loading games from Lichess…', false);
  try {
    const mine = cached('lichess', state.user.username).length ? cached('lichess', state.user.username) : (await loadLichess(state.user.username, { max: 500 })).games;
    const theirs = (await loadLichess(other, { max: 500 })).games;
    if (!theirs.length) return say(`No standard games found for ${other}.`);
    const [a, b] = compareGames(mine, theirs);
    const pct = v => v === null ? '–' : `${Math.round(100 * v)}%`;
    const row = (label, f) => el('tr', {}, el('th', { textContent: label }), el('td', { textContent: f(a) }), el('td', { textContent: f(b) }));
    $('report-compare').replaceChildren(el('table', {},
      el('tr', {}, el('th'), el('th', { textContent: state.user.username }), el('th', { textContent: other })),
      row('Games', x => x.games.toLocaleString()), row('Won', x => pct(x.win / x.games)), row('Drawn', x => pct(x.draw / x.games)), row('Lost', x => pct(x.loss / x.games)),
      row('Score', x => pct(x.score)), row('Average opponent', x => x.opponentAverage ? String(Math.round(x.opponentAverage)) : '–'),
      row('Rating, last 10 games', x => x.rating ? String(Math.round(x.rating)) : '–'), row('Different opponents', x => String(x.distinct)),
      row('Days with games', x => String(x.active)), row('Games per active day', x => x.perDay.toFixed(1)),
      row('Main openings', x => x.top.map(o => o.name).join(', ') || '–')));
    say('', false);
  } catch (error) {
    say(error.message);
  }
}

// Other accounts of the same player, kept for this player in this browser
const extrasKey = name => `reportExtras:${name.toLowerCase()}`;
function readExtras(name) {
  try { return { lichess: [], chesscom: '', ...JSON.parse(localStorage.getItem(extrasKey(name))) }; } catch { return { lichess: [], chesscom: '' }; }
}
function saveExtras() {
  const lichessNames = $('report-extra').value.split(',').map(n => n.trim()).filter(n => /^[A-Za-z0-9_-]{2,30}$/.test(n) && n.toLowerCase() !== state.user.username.toLowerCase());
  localStorage.setItem(extrasKey(state.user.username), JSON.stringify({ lichess: lichessNames, chesscom: usernameFrom($('report-extra-cc').value) }));
}
