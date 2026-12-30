// The Insights tab: what your reviewed games say about you, and your own mistakes as puzzles.
import { Chess } from '/vendor/chess.js';
import { Board } from './board.js';
import { reviews, mistakeBox, saveReviews, sound, profile, activity, daily, dayKey, GOALS, fixed, saveFixed, pending } from './store.js';
import * as chesscom from './chesscom.js';
import { reviewChesscom } from './autoreview.js';
import { loadChesscom, cached } from './games-load.js';
import { renderGameStats } from './game-stats-ui.js';
import { typicalAccuracy } from './analysis.js';
import { metrics, takeaways, playerNames, nextBox, dueIn, PHASES, streak, weeklySummary, PIECE_NAMES, mistakeTypes, trainingPlan } from './insights-data.js';

const $ = id => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';
const PLAYER_KEY = 'chessInsightsPlayer';

const el = (tag, props = {}, ...children) => { const n = Object.assign(document.createElement(tag), props); n.append(...children); return n; };
const svg = (tag, attrs = {}) => { const n = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
const pct = v => v === null || v === undefined ? '–' : `${Math.round(v)}%`;

let board = null;
let current = null; // the mistake being practised: { item, game, tries }
let queue = [];

export function initInsights() {
  $('ins-player').onchange = () => { localStorage.setItem(PLAYER_KEY, $('ins-player').value); render(); };
  $('ins-practice').onclick = () => practise(false);
  $('ins-practice-all').onclick = () => practise(true);
  $('ins-clear').onclick = () => {
    if (!confirm('Forget all the games kept for Insights? Your reviews themselves are not affected.')) return;
    reviews.length = 0;
    for (const key of Object.keys(mistakeBox)) delete mistakeBox[key];
    saveReviews();
    showInsights();
  };
  $('ins-cc-user').value = localStorage.getItem('chesscomUser') || '';
  $('ins-cc-go').onclick = gradeChesscom;
  $('ins-cc-stats').onclick = statsChesscom;
  $('ins-cc-user').onkeydown = event => { if (event.key === 'Enter') gradeChesscom(); };
  $('ins-skip').onclick = () => finish(false, true);
  $('ins-next').onclick = nextMistake;
  $('ins-stop').onclick = () => { stopPractice(); showInsights(); };
}

async function statsChesscom() {
  const name = chesscom.usernameFrom($('ins-cc-user').value);
  if (!name) return;
  localStorage.setItem('chesscomUser', name);
  const box = $('ins-cc-games');
  $('ins-cc-stats').disabled = true;
  try {
    renderGameStats(box, cached('chesscom', name));
    $('ins-cc-message').textContent = 'Loading months from Chess.com…';
    const { games } = await loadChesscom(name, { onProgress: n => { $('ins-cc-message').textContent = `Loading months from Chess.com… ${n}`; } });
    $('ins-cc-message').textContent = `${games.length.toLocaleString()} standard games kept in this browser.`;
    $('ins-cc-message').className = 'feedback';
    renderGameStats(box, games);
  } catch (error) {
    $('ins-cc-message').textContent = error.status === 404 ? `Chess.com has no player called "${name}".` : error.message;
    $('ins-cc-message').className = 'feedback bad';
  } finally { $('ins-cc-stats').disabled = false; }
}

async function gradeChesscom() {
  const name = chesscom.usernameFrom($('ins-cc-user').value);
  const note = (text, bad = false) => { $('ins-cc-message').textContent = text; $('ins-cc-message').className = bad ? 'feedback bad' : 'feedback'; };
  if (!name) return;
  localStorage.setItem('chesscomUser', name);
  $('ins-cc-go').disabled = true;
  note('Asking Chess.com…');
  try {
    const games = await chesscom.recentGames(name, 15);
    const t = chesscom.tally(games, name);
    const ratings = Object.entries(t.ratings).map(([speed, r]) => `${speed} ${r}`).join(', ');
    $('ins-cc-record').textContent = games.length ? `Last ${games.length} games: ${t.win} won, ${t.draw} drawn, ${t.loss} lost${ratings ? `. Ratings: ${ratings}` : ''}.` : '';
    const added = await reviewChesscom(name, note);
    note(added ? `Added ${added} game${added > 1 ? 's' : ''} to Insights.` : games.length ? 'Nothing new to add: those games are already graded, or too short.' : 'That player has no games yet.');
    if (added) showInsights();
  } catch (error) {
    note(error.status === 404 ? `Chess.com has no player called "${name}".` : error.message, true);
  } finally { $('ins-cc-go').disabled = false; }
}

export function stopPractice() {
  current = null;
  $('ins-drill').hidden = true;
  $('learn-insights').hidden = false;
}

export function showInsights() {
  stopPractice();
  const names = playerNames(reviews);
  $('ins-empty').hidden = names.length > 0;
  $('ins-main').hidden = names.length === 0;
  if (!names.length) return;
  const wanted = localStorage.getItem(PLAYER_KEY) ?? [profile.lichess?.name, profile.username].find(n => names.includes(n));
  $('ins-player').replaceChildren(...names.map(name => el('option', { value: name, textContent: name })));
  $('ins-player').value = names.includes(wanted) ? wanted : names[0];
  render();
}

function render() {
  const player = $('ins-player').value;
  const m = metrics(reviews, player);
  const stat = (value, label) => el('div', { className: 'stat' }, el('strong', { textContent: value }), el('small', { textContent: label }));
  $('ins-stats').replaceChildren(
    stat(m.games, 'Games reviewed'), stat(pct(m.accuracy), 'Average accuracy'),
    stat(m.blunderRate === null ? '–' : m.blunderRate.toFixed(1), 'Blunders per 100 moves'),
    stat(pct(m.conversion), 'Winning positions won'), stat(pct(m.resilience), 'Lost positions saved'),
    stat(m.daring.brilliant + m.daring.interesting, 'Brilliant or interesting sacrifices'));
  const days = streak(activity);
  const week = weeklySummary(reviews, player);
  $('ins-streak').textContent = days ? `🔥 ${days} day${days > 1 ? 's' : ''} in a row` : 'No streak yet: play, review or solve a puzzle today.';
  $('ins-week').textContent = week.text;
  $('ins-todo').replaceChildren(...week.todo.map(text => el('li', { textContent: text })));
  const today = daily.date === dayKey() ? daily : { game: 0, puzzle: 0, review: 0 };
  $('ins-goals').replaceChildren(...GOALS.map(([key, label, need]) => el('li', { className: today[key] >= need ? 'done' : '', textContent: `${today[key] >= need ? '✅' : '⬜'} ${label}${need > 1 ? ` (${Math.min(today[key], need)}/${need})` : ''}` })));
  // Compared with what is typical at your rating (the accuracy curve behind performance ratings, read backwards)
  const rating = profile.lichess?.ratings?.rapid?.rating ?? profile.lichess?.ratings?.blitz?.rating ?? profile.rapidRating;
  $('ins-compare').textContent = m.accuracy === null || !rating ? 'Needs a few reviewed games.' :
    `At ${rating}, a typical accuracy is about ${Math.round(typicalAccuracy(rating))}%. Yours is ${Math.round(m.accuracy)}%, ${Math.abs(m.accuracy - typicalAccuracy(rating)) < 1.5 ? 'right about typical' : m.accuracy > typicalAccuracy(rating) ? `${Math.round(m.accuracy - typicalAccuracy(rating))} points above, so you play better than your rating` : `${Math.round(typicalAccuracy(rating) - m.accuracy)} points below, so your rating may be flattering`}. (An estimate, not a ranking against other players.)`;
  const types = mistakeTypes(reviews, player, fixed);
  const plan = trainingPlan(m, types);
  $('ins-plan').replaceChildren(...(plan.length ? plan : [{ text: 'Review a few more games and a plan will appear.' }]).map(item => el('li', {},
    item.text, ...(item.drill ? [' ', el('button', { className: 'link', textContent: 'Open', onclick: () => { pending.drill = item.drill; location.hash = '#learn'; } })] : []))));
  $('ins-pieces').replaceChildren(el('tr', {}, ...['Piece', 'Moves', 'Mistakes', 'Per 100'].map(t => el('th', { textContent: t }))),
    ...(m.pieces.length ? m.pieces : []).map(p => el('tr', {}, el('td', { textContent: PIECE_NAMES[p.type][0].toUpperCase() + PIECE_NAMES[p.type].slice(1) }), el('td', { textContent: p.moves }), el('td', { textContent: p.bad }), el('td', { textContent: (100 * p.bad / p.moves).toFixed(1) }))));
  $('ins-tactics').textContent = [
    m.pieces.length ? '' : 'Piece statistics come from games reviewed after this update.',
    m.themes.bad ? `Of ${m.themes.bad} mistakes: ${m.themes.mate} missed a mate, ${m.themes.material} missed winning material.` : '',
    m.time.known ? `Clock data in ${m.time.known} moves; ${m.time.trouble} played under 30 seconds.` : 'Clock times come with Lichess games.',
  ].filter(Boolean).join(' ');
  $('ins-types').replaceChildren(el('tr', {}, ...['Mistake', 'Total', 'Since fixed', ''].map(t => el('th', { textContent: t }))),
    ...types.slice(0, 6).map(t => el('tr', {}, el('td', { textContent: t.label }), el('td', { textContent: t.count }),
      el('td', { textContent: t.fixedAt ? (t.since ? `${t.since} again` : 'none: fixed ✓') : t.since }),
      el('td', {}, el('button', { className: 'link', textContent: t.fixedAt && !t.since ? 'Undo' : 'Mark fixed', onclick: () => { if (t.fixedAt && !t.since) delete fixed[t.id]; else fixed[t.id] = Date.now(); saveFixed(); render(); } })))));
  const lines = takeaways(m);
  $('ins-notes').replaceChildren(...(lines.length ? lines : ['Review a few more games and this will fill in.']).map(text => el('li', { textContent: text })));
  graph(m.series);
  radar([...m.phases.map(p => [p.name, p.accuracy]), ['Winning', m.conversion], ['Saving', m.resilience], ['Safety', m.safety]]);
  $('ins-phase').replaceChildren(el('tr', {}, ...['Phase', 'Moves', 'Accuracy', 'Blunders per 100'].map(t => el('th', { textContent: t }))),
    ...m.phases.map(p => el('tr', {}, el('td', { textContent: p.name }), el('td', { textContent: p.moves }), el('td', { textContent: pct(p.accuracy) }), el('td', { textContent: p.blunders === null ? '–' : p.blunders.toFixed(1) }))));
  $('ins-openings').replaceChildren(el('tr', {}, ...['Opening', 'Games', 'Points', 'Accuracy'].map(t => el('th', { textContent: t }))),
    ...m.openings.slice(0, 8).map(o => el('tr', {}, el('td', { textContent: o.name }), el('td', { textContent: o.games }), el('td', { textContent: pct(o.score) }), el('td', { textContent: pct(o.accuracy) }))));
  const items = mistakesOf(player);
  const due = items.filter(i => (mistakeBox[i.id]?.due ?? 0) <= Date.now());
  $('ins-practice-note').textContent = items.length ? `${items.length} mistakes kept from your games, ${due.length} due today. Find the better move; the ones you miss come back sooner.` : 'No mistakes kept yet.';
  $('ins-practice').disabled = !due.length;
  $('ins-practice').textContent = due.length ? `Practise ${due.length} due` : 'Nothing due today';
  $('ins-practice-all').disabled = !items.length;
}

// A line over the games, with a straight trend line through it
function graph(series) {
  const box = $('ins-graph');
  box.replaceChildren();
  if (series.length < 2) return box.append(Object.assign(svg('text', { x: 10, y: 45, fill: 'currentColor', 'font-size': 7 }), { textContent: 'Needs two reviewed games with moves beyond the opening book.' }));
  const x = i => 20 + i * 290 / (series.length - 1), y = v => 80 - 0.7 * v;
  for (const v of [0, 50, 100]) box.append(svg('line', { x1: 20, x2: 310, y1: y(v), y2: y(v), stroke: 'currentColor', 'stroke-opacity': .15 }), Object.assign(svg('text', { x: 2, y: y(v) + 3, 'font-size': 8, fill: 'currentColor' }), { textContent: v }));
  box.append(svg('polyline', { points: series.map((v, i) => `${x(i)},${y(v)}`).join(' '), fill: 'none', stroke: 'var(--accent)', 'stroke-width': 2 }));
  const n = series.length, mx = (n - 1) / 2, my = series.reduce((a, b) => a + b, 0) / n;
  const slope = series.reduce((a, v, i) => a + (i - mx) * (v - my), 0) / series.reduce((a, _, i) => a + (i - mx) ** 2, 0);
  box.append(svg('line', { x1: x(0), x2: x(n - 1), y1: y(my - slope * mx), y2: y(my + slope * mx), stroke: 'currentColor', 'stroke-dasharray': '4 3', 'stroke-opacity': .6 }));
  series.forEach((v, i) => box.append(svg('circle', { cx: x(i), cy: y(v), r: 2.5, fill: 'var(--accent)' })));
}

// The spider web: one spoke for each skill, 0 at the middle and 100 at the edge
function radar(axes) {
  const box = $('ins-radar');
  box.replaceChildren();
  const R = 85, angle = i => -Math.PI / 2 + i * 2 * Math.PI / axes.length;
  for (const ring of [25, 50, 75, 100]) box.append(svg('polygon', { points: axes.map((_, i) => `${R * ring / 100 * Math.cos(angle(i))},${R * ring / 100 * Math.sin(angle(i))}`).join(' '), fill: 'none', stroke: 'currentColor', 'stroke-opacity': .18 }));
  axes.forEach(([name, value], i) => {
    box.append(svg('line', { x1: 0, y1: 0, x2: R * Math.cos(angle(i)), y2: R * Math.sin(angle(i)), stroke: 'currentColor', 'stroke-opacity': .18 }));
    const label = Object.assign(svg('text', { x: (R + 8) * Math.cos(angle(i)), y: (R + 8) * Math.sin(angle(i)) + 3, 'text-anchor': Math.cos(angle(i)) > .3 ? 'start' : Math.cos(angle(i)) < -.3 ? 'end' : 'middle', 'font-size': 9, fill: 'currentColor' }), { textContent: `${name}${value === null ? '' : ' ' + Math.round(value)}` });
    box.append(label);
  });
  box.append(svg('polygon', { points: axes.map(([, v], i) => `${R * (v ?? 0) / 100 * Math.cos(angle(i))},${R * (v ?? 0) / 100 * Math.sin(angle(i))}`).join(' '), fill: 'var(--accent)', 'fill-opacity': .3, stroke: 'var(--accent)', 'stroke-width': 2 }));
}

// ---------- your mistakes as puzzles ----------

function mistakesOf(player) {
  const items = [];
  for (const record of reviews) {
    const side = record.white === player ? 0 : record.black === player ? 1 : -1;
    for (const mistake of record.mistakes ?? []) if (mistake.side === side) items.push({ ...mistake, id: `${record.key}#${mistake.ply}`, against: side === 0 ? record.black : record.white });
  }
  return items;
}

function practise(all) {
  const items = mistakesOf($('ins-player').value).filter(i => all || (mistakeBox[i.id]?.due ?? 0) <= Date.now());
  queue = items.sort(() => Math.random() - 0.5);
  if (!queue.length) return;
  board ||= new Board($('ins-board'), attempt);
  $('learn-insights').hidden = true;
  $('ins-drill').hidden = false;
  nextMistake();
}

function nextMistake() {
  const item = queue.shift();
  if (!item) { stopPractice(); showInsights(); return; }
  const game = new Chess(item.fen);
  current = { item, game, tries: 0, done: false };
  $('ins-left').textContent = `${queue.length + 1} left`;
  $('ins-prompt').textContent = `${game.turn() === 'w' ? 'White' : 'Black'} to move. In this game you played ${item.san}, which was a ${item.kind}. Find a better move.`;
  $('ins-feedback').textContent = '';
  $('ins-feedback').className = 'feedback';
  $('ins-next').hidden = true;
  $('ins-skip').hidden = false;
  paint();
}

function paint(last = null) {
  board.show({ game: current.game, orientation: current.item.side === 0 ? 'w' : 'b', movable: current.done ? null : current.game.turn(), lastMove: last });
}

function attempt({ from, to, promotion }) {
  if (!current || current.done) return;
  const uci = from + to + (promotion || '');
  if (uci === current.item.best) {
    const move = current.game.move({ from, to, promotion });
    current.moved = true;
    sound(move.captured ? 'capture' : 'move');
    $('ins-feedback').textContent = current.tries ? 'Yes, that is the engine\'s move, but it took more than one try, so it will come back tomorrow.' : 'Yes, that is the engine\'s move.';
    $('ins-feedback').className = 'feedback good';
    return finish(current.tries === 0, false, { from: move.from, to: move.to });
  }
  current.tries++;
  paint();
  if (current.tries >= 2) return finish(false, false);
  $('ins-feedback').textContent = 'Not that one. Try again.';
  $('ins-feedback').className = 'feedback bad';
}

function finish(correct, skipped, last = null) {
  const { item, game } = current;
  current.done = true;
  if (!correct && !current.moved) { // show the answer
    const best = game.move({ from: item.best.slice(0, 2), to: item.best.slice(2, 4), promotion: item.best[4] });
    last = { from: best.from, to: best.to };
    $('ins-feedback').textContent = `${skipped ? 'Skipped. ' : ''}The engine's move was ${best.san}. This one will come back tomorrow.`;
    $('ins-feedback').className = 'feedback bad';
  }
  const box = nextBox(mistakeBox[item.id]?.box ?? 0, correct);
  mistakeBox[item.id] = { box, due: Date.now() + dueIn(box) };
  saveReviews();
  $('ins-next').hidden = false;
  $('ins-skip').hidden = true;
  paint(last);
}
