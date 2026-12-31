// Draws the game statistics (see game-stats.js) into a box: performance by opponent rating, rating averages,
// an activity calendar, when you play best, how games end, opponents, openings and the game list.
import { ENDS, byOpponentRating, bandNote, byHour, byWeekday, activity, dayKey, endings, opponents, openings, rollingAverages, recentChange, days, filterGames, speedsPlayed, record } from './game-stats.js';

const SVG = 'http://www.w3.org/2000/svg';
const el = (tag, props = {}, ...children) => { const n = Object.assign(document.createElement(tag), props); n.append(...children); return n; };
const svg = (tag, attrs = {}) => { const n = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
const pct = v => v === null || v === undefined ? '–' : `${Math.round(100 * v)}%`;
const card = (title, ...body) => el('div', { className: 'card' }, el('h2', { textContent: title }), ...body);
const table = (head, rows) => el('table', {}, el('tr', {}, ...head.map(h => el('th', { textContent: h }))), ...rows.map(r => el('tr', {}, ...r.map(c => c instanceof Node ? c : el('td', { textContent: c })))));
const bar = (share, tone = 'win') => el('td', { className: 'barcell' }, el('span', { className: `fill ${tone}`, style: `width:${Math.round(100 * (share ?? 0))}%` }));
const wdl = t => `${t.win}-${t.draw}-${t.loss}`;
const SPEEDS = { bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rapid', classical: 'Classical', daily: 'Daily', correspondence: 'Correspondence', ultraBullet: 'UltraBullet' };
const reviewLink = g => g.source === 'lichess' ? { href: `#review/lichess/${g.id}`, textContent: 'Review' } : { href: g.url, textContent: 'Chess.com', target: '_blank', rel: 'noopener noreferrer' };

// `games` is the whole list; the speed and colour pickers narrow what the sections use
const BAND_KEY = 'statsBand';
const readBand = () => { try { return { step: 100, from: '', to: '', ...JSON.parse(localStorage.getItem(BAND_KEY)) }; } catch { return { step: 100, from: '', to: '' }; } };

export function renderGameStats(box, games, { speed = 'all', color = 'all' } = {}) {
  box.replaceChildren();
  if (!games.length) return box.append(el('p', { className: 'muted', textContent: 'No games to show yet.' }));
  const speeds = speedsPlayed(games);
  const pick = (label, options, value, apply) => {
    const select = el('select', { onchange: () => apply(select.value) }, ...options.map(([v, text]) => el('option', { value: v, textContent: text, selected: v === value })));
    return el('label', { className: 'field' }, label, ' ', select);
  };
  box.append(el('div', { className: 'buttons' },
    pick('Format', [['all', 'All formats'], ...speeds.map(s => [s, SPEEDS[s] ?? s])], speed, v => renderGameStats(box, games, { speed: v, color })),
    pick('Colour', [['all', 'Both colours'], ['white', 'White'], ['black', 'Black']], color, v => renderGameStats(box, games, { speed, color: v }))));
  const list = filterGames(games, { speed, color });
  if (!list.length) return box.append(el('p', { className: 'muted', textContent: 'No games with those filters.' }));
  const all = record(list);
  box.append(el('p', { textContent: `${all.games.toLocaleString()} games: ${all.win} won, ${all.draw} drawn, ${all.loss} lost (${pct(all.winRate)} win rate, ${pct(all.score)} score).` }));

  // The headline: how the results change with the opponent's rating
  const band = readBand();
  const rerender = () => renderGameStats(box, games, { speed, color });
  const range = (label, key, placeholder) => el('label', { className: 'field' }, label, ' ', el('input', {
    type: 'number', min: 0, max: 4000, step: 50, value: band[key], placeholder, onchange: event => { localStorage.setItem(BAND_KEY, JSON.stringify({ ...band, [key]: event.target.value })); rerender(); },
  }));
  const picker = el('div', { className: 'buttons' },
    el('label', { className: 'field' }, 'Band size ', el('select', { onchange: event => { localStorage.setItem(BAND_KEY, JSON.stringify({ ...band, step: Number(event.target.value) })); rerender(); } },
      ...[25, 50, 100, 150, 200, 300, 500].map(n => el('option', { value: n, textContent: String(n), selected: n === Number(band.step) })))),
    range('From rating', 'from', 'any'), range('To rating', 'to', 'any'));
  const inside = list.filter(g => (band.from === '' || g.oppRating >= Number(band.from)) && (band.to === '' || g.oppRating <= Number(band.to)));
  const bands = byOpponentRating(inside, Number(band.step) || 100, band.from === '' ? 0 : Number(band.from));
  box.append(card('Performance by opponent rating', picker,
    table(['Opponent rating', 'Games', 'Win rate', '', 'Score', 'W-D-L'], bands.map(b => [`${b.from}–${band.to === '' ? b.to : Math.min(b.to, Number(band.to))}`, String(b.games), pct(b.winRate), bar(b.winRate), pct(b.score), wdl(b)])),
    el('p', { className: 'muted', textContent: bandNote(bands) || 'Win rate is wins divided by games; score counts a draw as half.' })));

  const averages = rollingAverages(list), change = recentChange(list, 30);
  box.append(card('Rating',
    change ? el('p', { textContent: `Over the last ${change.games} games: ${change.from} to ${change.to} (${change.delta > 0 ? '+' : change.delta < 0 ? '−' : ''}${Math.abs(change.delta)}).` }) : '',
    table(['Last games', 'Average rating'], averages.map(a => [a.games < a.n ? `all ${a.games}` : String(a.n), String(Math.round(a.rating))]))));

  box.append(card('Activity', calendar(list), el('p', { className: 'muted', textContent: (({ active, perDay }) => `${active} days with games, ${perDay.toFixed(1)} games on each.`)(days(list)) })));

  const hours = byHour(list), weekdays = byWeekday(list);
  const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const bestHour = hours.map((t, h) => ({ ...t, h })).filter(t => t.games >= 5).sort((a, b) => b.score - a.score)[0];
  box.append(card('When you play',
    bestHour ? el('p', { textContent: `Your best hour so far: ${String(bestHour.h).padStart(2, '0')}:00 (${pct(bestHour.score)} score over ${bestHour.games} games).` }) : '',
    table(['Day', 'Games', 'Score', ''], weekdays.map((t, d) => [names[d], String(t.games), pct(t.score), bar(t.score, 'draw')])),
    table(['Hour', 'Games', 'Score', ''], hours.map((t, h) => t.games ? [`${String(h).padStart(2, '0')}:00`, String(t.games), pct(t.score), bar(t.score, 'draw')] : null).filter(Boolean))));

  const ends = endings(list);
  const endRows = Object.keys(ENDS).map(k => [ENDS[k], String(ends.win[k] ?? 0), String(ends.loss[k] ?? 0), String(ends.draw[k] ?? 0)]).filter(r => r.slice(1).some(n => n !== '0'));
  box.append(card('How games end', table(['Ending', 'Won', 'Lost', 'Drawn'], endRows)));

  const opp = opponents(list);
  const line = (label, o) => o ? el('p', {}, el('strong', { textContent: `${label}: ` }), `${o.name}, ${o.games} games (${wdl(o)})`) : '';
  box.append(card('Opponents', line('Most played', opp.rival), line('Toughest (3 games or more)', opp.toughest), el('p', { className: 'muted', textContent: `${opp.distinct.toLocaleString()} different opponents.` }),
    table(['Opponent', 'Games', 'W-D-L', 'Score'], opp.list.slice(0, 8).map(o => [o.name, String(o.games), wdl(o), pct(o.score)]))));

  const section = (title, c) => {
    const o = openings(list, c);
    return el('div', {}, el('h3', { textContent: title }),
      o.best ? el('p', {}, el('strong', { textContent: 'Best weapon: ' }), `${o.best.name} (${pct(o.best.score)} over ${o.best.games})`) : '',
      o.worst && o.worst !== o.best ? el('p', {}, el('strong', { textContent: 'Biggest struggle: ' }), `${o.worst.name} (${pct(o.worst.score)} over ${o.worst.games})`) : '',
      o.list.length ? table(['Opening', 'Games', 'W-D-L', 'Score'], o.list.slice(0, 8).map(x => [x.name, String(x.games), wdl(x), pct(x.score)])) : el('p', { className: 'muted', textContent: 'No opening names for these games.' }));
  };
  box.append(card('Openings', section('As White', 'white'), section('As Black', 'black')));

  box.append(gameList(list));
}

// Twelve months of days as small squares, darker for more games
function calendar(list) {
  const counts = activity(list), now = new Date(), start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7 * 52 - ((now.getDay() + 6) % 7));
  const max = Math.max(1, ...counts.values());
  const chart = svg('svg', { viewBox: '0 0 700 105', role: 'img', 'aria-label': 'Games played each day of the last year', class: 'calendar' });
  for (let week = 0; week < 53; week++) for (let day = 0; day < 7; day++) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + week * 7 + day);
    if (date > now) continue;
    const n = counts.get(dayKey(date.getTime())) ?? 0;
    const cell = svg('rect', { x: week * 13, y: day * 14, width: 11, height: 11, rx: 2, fill: n ? 'var(--accent)' : 'currentColor', 'fill-opacity': n ? 0.25 + 0.75 * n / max : 0.08 });
    cell.append(Object.assign(svg('title'), { textContent: `${date.toLocaleDateString()}: ${n} game${n === 1 ? '' : 's'}` }));
    chart.append(cell);
  }
  return chart;
}

// Every kept game, filtered by result and opening, 40 at a time
function gameList(all) {
  let shown = 40;
  const result = el('select', { onchange: draw }, ...[['all', 'Any result'], ['1', 'Won'], ['0.5', 'Drawn'], ['0', 'Lost']].map(([v, t]) => el('option', { value: v, textContent: t })));
  const text = el('input', { type: 'search', placeholder: 'Opponent or opening', 'aria-label': 'Search games', oninput: draw });
  const rows = el('div', { className: 'found-list' });
  const more = el('button', { textContent: 'Show more', onclick: () => { shown += 40; draw(); } });
  const count = el('p', { className: 'muted' });
  function draw() {
    const needle = text.value.trim().toLowerCase();
    const found = all.filter(g => (result.value === 'all' || g.result === Number(result.value)) && (!needle || g.opp.toLowerCase().includes(needle) || g.opening.toLowerCase().includes(needle))).sort((a, b) => b.t - a.t);
    count.textContent = `${found.length.toLocaleString()} games`;
    rows.replaceChildren(...found.slice(0, shown).map(g => el('div', { className: 'game-row' },
      `${new Date(g.t).toLocaleDateString()} · ${g.white ? 'White' : 'Black'} vs ${g.opp} (${g.oppRating ?? '?'}) · ${g.result === 1 ? 'Won' : g.result === 0 ? 'Lost' : 'Drawn'}${g.opening ? ` · ${g.opening}` : ''} · `,
      el('a', reviewLink(g)))));
    more.hidden = found.length <= shown;
  }
  draw();
  return card('Games', el('div', { className: 'buttons' }, result, text), count, rows, more);
}
