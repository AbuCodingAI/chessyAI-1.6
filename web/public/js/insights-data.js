// What the reviewed games add up to. Pure functions: no page, no storage.
import { winPercent, gameAccuracy } from './analysis.js';

const VALUE = { q: 9, r: 5, b: 3, n: 3 };
export const PHASES = [['o', 'Opening'], ['m', 'Middlegame'], ['e', 'Endgame']];
const UNRATED = new Set(['book', 'forced']);

// o = opening, m = middlegame, e = endgame (little material left), from the position before the move
export function phaseOf(fen, ply) {
  let material = 0;
  for (const ch of fen.split(' ')[0]) material += VALUE[ch.toLowerCase()] ?? 0;
  if (material <= 16) return 'e';
  return ply < 20 ? 'o' : 'm';
}

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

// A reviewed game, small enough to keep many of them.
// move: [side (0 white, 1 black), kind, win% lost, accuracy, hopeless (0/1), phase, white's eval in tens of centipawns]
export function compactReview({ game, headers, result, notes, items, opening, extras }) {
  const moves = notes.map((note, i) => [
    game.moves[i].color === 'w' ? 0 : 1, note.kind, Math.round(note.loss * 10) / 10, Math.round(note.accuracy), note.hopeless ? 1 : 0,
    phaseOf(game.fens[i], i),
    // items[i + 1] is scored for the side to move after the move
    Math.round(clamp(game.moves[i].color === 'w' ? -items[i + 1].score : items[i + 1].score, -1500, 1500) / 10),
    extras?.[i]?.piece ?? '', extras?.[i]?.theme ?? '', extras?.[i]?.left ?? null,
  ]);
  const sans = game.moves.map(m => m.san);
  const mistakes = notes.map((note, i) => ({ note, i })).filter(({ note }) => ['mistake', 'blunder', 'missed', 'worst'].includes(note.kind) && note.best)
    .sort((a, b) => b.note.loss - a.note.loss).slice(0, 12)
    .map(({ note, i }) => ({ ply: i, fen: game.fens[i], best: note.best, san: sans[i], kind: note.kind, side: game.moves[i].color === 'w' ? 0 : 1 }));
  return {
    key: [headers.White, headers.Black, headers.Date, headers.UTCTime ?? '', sans.length, sans.slice(0, 6).join('')].join('|'),
    at: Date.now(), white: headers.White ?? '', black: headers.Black ?? '', date: headers.Date ?? '', result: result ?? '*',
    opening: opening ?? headers.Opening ?? '', sans: sans.join(' '), moves, mistakes,
  };
}

// The names that appear in the most games first
export function playerNames(records) {
  const counts = new Map();
  for (const r of records) for (const name of new Set([r.white, r.black])) if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([name]) => name);
}

const sideOf = (record, player) => record.white === player ? 0 : record.black === player ? 1 : -1;
const scoreOf = (record, side) => record.result === '1-0' ? (side === 0 ? 1 : 0) : record.result === '0-1' ? (side === 1 ? 1 : 0) : record.result === '1/2-1/2' ? 0.5 : null;
const noteOf = m => ({ kind: m[1], accuracy: m[3], hopeless: !!m[4] });
const rated = m => !UNRATED.has(m[1]) && !m[4];
const mean = list => list.length ? list.reduce((a, b) => a + b, 0) / list.length : null;

export function metrics(records, player) {
  const games = [];
  for (const record of records) {
    const side = sideOf(record, player);
    if (side < 0) continue;
    const mine = record.moves.filter(m => m[0] === side);
    games.push({ record, side, mine, score: scoreOf(record, side), accuracy: gameAccuracy(mine.map(noteOf)) });
  }
  games.sort((a, b) => a.record.at - b.record.at);
  const all = games.flatMap(g => g.mine);
  const ratedMoves = all.filter(rated);
  const per100 = kinds => ratedMoves.length ? 100 * ratedMoves.filter(m => kinds.includes(m[1])).length / ratedMoves.length : null;

  const phases = PHASES.map(([id, name]) => {
    const moves = ratedMoves.filter(m => m[5] === id);
    return { id, name, moves: moves.length, accuracy: moves.length >= 5 ? gameAccuracy(moves.map(noteOf)) : null, blunders: moves.length ? 100 * moves.filter(m => (m[1] === 'blunder' || m[1] === 'worst')).length / moves.length : null };
  });

  // Winning positions (75% or better at some point): how many were won. Lost ones (25% or worse): how many were saved.
  const won = [], lost = [];
  for (const g of games) {
    if (g.score === null) continue;
    if (!g.record.moves.length) continue;
    const wins = g.record.moves.map(m => winPercent((g.side === 0 ? 10 : -10) * m[6])); // my winning chances after each move
    if (Math.max(...wins) >= 75) won.push(g.score === 1);
    if (Math.min(...wins) <= 25) lost.push(g.score >= 0.5);
  }
  const conversion = won.length >= 2 ? 100 * won.filter(Boolean).length / won.length : null;
  const resilience = lost.length >= 2 ? 100 * lost.filter(Boolean).length / lost.length : null;

  const byOpening = new Map();
  for (const g of games) {
    const name = (g.record.opening || 'Unknown opening').split(':')[0].trim();
    const entry = byOpening.get(name) ?? { name, games: 0, points: 0, scored: 0, accuracies: [] };
    entry.games++;
    if (g.score !== null) { entry.points += g.score; entry.scored++; }
    if (g.accuracy !== null) entry.accuracies.push(g.accuracy);
    byOpening.set(name, entry);
  }
  const openings = [...byOpening.values()].sort((a, b) => b.games - a.games).map(o => ({ name: o.name, games: o.games, score: o.scored ? 100 * o.points / o.scored : null, accuracy: mean(o.accuracies) }));

  // Which pieces the mistakes come from, and what the engine's move would have done: [piece, theme, clock] sit at the end of a move
  const BAD = ['mistake', 'blunder', 'missed', 'worst'];
  const pieces = ['q', 'r', 'b', 'n', 'p', 'k'].map(type => {
    const moves = ratedMoves.filter(m => m[7] === type);
    return { type, moves: moves.length, bad: moves.filter(m => BAD.includes(m[1])).length };
  }).filter(p => p.moves >= 5);
  const themed = ratedMoves.filter(m => BAD.includes(m[1]));
  const themes = { mate: themed.filter(m => m[8] === 'mate').length, material: themed.filter(m => m[8] === 'material').length, bad: themed.length };
  const clocked = ratedMoves.filter(m => m[9] !== null && m[9] !== undefined);
  const hurried = clocked.filter(m => m[9] < 30), calm = clocked.filter(m => m[9] >= 30);
  const rate = list => list.length >= 8 ? 100 * list.filter(m => BAD.includes(m[1])).length / list.length : null;
  const time = { known: clocked.length, trouble: hurried.length, troubleRate: rate(hurried), calmRate: rate(calm) };

  const daring = { brilliant: ratedMoves.filter(m => m[1] === 'brilliant').length, interesting: ratedMoves.filter(m => m[1] === 'interesting').length };
  const blunderRate = per100(['blunder', 'worst']), mistakeRate = per100(['mistake', 'blunder', 'missed', 'worst']);
  return {
    games: games.length, accuracy: mean(games.map(g => g.accuracy).filter(a => a !== null)),
    series: games.filter(g => g.accuracy !== null).map(g => g.accuracy),
    phases, conversion, resilience, openings, blunderRate, mistakeRate, pieces, themes, time, daring,
    wonCount: won.length, lostCount: lost.length,
    safety: mistakeRate === null ? null : clamp(100 - 6 * mistakeRate, 0, 100),
  };
}

// A few plain sentences about what stands out
export function takeaways(m) {
  const lines = [];
  const phases = m.phases.filter(p => p.accuracy !== null).sort((a, b) => a.accuracy - b.accuracy);
  if (phases.length >= 2) lines.push(`Your weakest phase is the ${phases[0].name.toLowerCase()} (${Math.round(phases[0].accuracy)}% accuracy); your best is the ${phases.at(-1).name.toLowerCase()} (${Math.round(phases.at(-1).accuracy)}%).`);
  if (m.blunderRate !== null) lines.push(m.blunderRate < 1 ? 'You rarely blunder: fewer than one move in a hundred.' : `You blunder about once every ${Math.round(100 / m.blunderRate)} moves.`);
  if (m.conversion !== null) lines.push(`You turned ${Math.round(m.conversion)}% of your winning positions (${m.wonCount} games) into wins.`);
  if (m.resilience !== null) lines.push(`You saved ${Math.round(m.resilience)}% of the games where you were close to lost (${m.lostCount} games).`);
  const known = m.openings.filter(o => o.games >= 2 && o.score !== null);
  if (known.length >= 2) {
    const best = [...known].sort((a, b) => b.score - a.score)[0], worst = [...known].sort((a, b) => a.score - b.score)[0];
    if (best !== worst) lines.push(`Your best opening is the ${best.name} (${Math.round(best.score)}% of the points); the ${worst.name} has gone worst (${Math.round(worst.score)}%).`);
  }
  if (m.series.length >= 6) {
    const half = Math.floor(m.series.length / 2), change = mean(m.series.slice(-half)) - mean(m.series.slice(0, half));
    if (Math.abs(change) >= 2) lines.push(`Your accuracy is ${change > 0 ? 'up' : 'down'} ${Math.abs(Math.round(change))} points between your earlier and your later games.`);
  }
  if (m.daring && m.daring.brilliant + m.daring.interesting > 0) {
    const { brilliant, interesting } = m.daring;
    lines.push(`You found ${brilliant} brilliant and ${interesting} interesting sacrifice${brilliant + interesting > 1 ? 's' : ''} in ${m.games} game${m.games > 1 ? 's' : ''}. Brilliant ones were the best move; interesting ones kept the advantage but were not.`);
  }
  const worstPiece = [...(m.pieces ?? [])].filter(p => p.bad >= 2).sort((a, b) => b.bad / b.moves - a.bad / a.moves)[0];
  if (worstPiece) lines.push(`Most of your mistakes come with the ${PIECE_NAMES[worstPiece.type]}: ${worstPiece.bad} in ${worstPiece.moves} moves.`);
  if (m.themes?.bad >= 4 && m.themes.mate + m.themes.material >= 2) {
    lines.push(`In ${m.themes.mate + m.themes.material} of your ${m.themes.bad} mistakes the engine had a mate or a win of material to play.`);
  }
  if (m.time?.troubleRate !== null && m.time?.calmRate !== null && m.time.troubleRate > m.time.calmRate + 3) {
    lines.push(`Short of time (under 30 s) you go wrong ${m.time.troubleRate.toFixed(0)}% of the time, against ${m.time.calmRate.toFixed(0)}% when you have it.`);
  }
  return lines;
}

export const PIECE_NAMES = { p: 'pawns', n: 'knights', b: 'bishops', r: 'rooks', q: 'queen', k: 'king' };

// The kinds of mistake you keep making: piece and phase together. fixed: { id: time you marked it fixed }.
// Counts only mistakes since then, so a fixed one that comes back shows up again.
export function mistakeTypes(records, player, fixed = {}) {
  const BAD = ['mistake', 'blunder', 'missed', 'worst'], types = new Map();
  for (const record of records) {
    const side = sideOf(record, player);
    if (side < 0) continue;
    for (const m of record.moves) {
      if (m[0] !== side || !BAD.includes(m[1]) || !m[7] || m[4]) continue;
      const id = `${m[7]}-${m[5]}`;
      const entry = types.get(id) ?? { id, piece: m[7], phase: m[5], count: 0, since: 0 };
      entry.count++;
      if (record.at > (fixed[id] ?? 0)) entry.since++;
      types.set(id, entry);
    }
  }
  const phase = Object.fromEntries(PHASES);
  return [...types.values()].map(t => ({ ...t, label: `${PIECE_NAMES[t.piece][0].toUpperCase()}${PIECE_NAMES[t.piece].slice(1)} in the ${phase[t.phase].toLowerCase()}`,
    fixedAt: fixed[t.id] ?? null })).sort((a, b) => b.since - a.since || b.count - a.count);
}

// Where to practise next, from what the games show. Each item names a trainer (a drill id on the Learn page) or a page.
export function trainingPlan(m, types = []) {
  const plan = [];
  const weakest = m.phases.filter(p => p.accuracy !== null).sort((a, b) => a.accuracy - b.accuracy)[0];
  if (weakest?.id === 'e') plan.push({ text: 'Endgames: your weakest phase. Play out king-and-pawn and rook endings.', drill: 'endgame' });
  if (weakest?.id === 'm') plan.push({ text: 'Middlegames: your weakest phase. Practise plans in typical positions.', drill: 'middlegame' });
  if (weakest?.id === 'o') plan.push({ text: 'Openings: your weakest phase. Learn your lines with the opening trainer.', drill: 'openings' });
  if (m.blunderRate !== null && m.blunderRate >= 1.5) plan.push({ text: 'Blunders: puzzles trained against the clock build the habit of checking first.', drill: 'time' });
  if (m.themes?.mate >= 2) plan.push({ text: 'You missed mates: practise the checkmate patterns.', drill: 'mates' });
  if (m.conversion !== null && m.conversion < 70) plan.push({ text: 'Winning won games: the conversion trainer plays them out against Chessy.', drill: 'conversion' });
  if (m.resilience !== null && m.resilience < 30) plan.push({ text: 'Saving bad positions: the defending trainer.', drill: 'defence' });
  const top = types.find(t => t.since >= 2);
  if (top) plan.push({ text: `Your most frequent mistake: ${top.label.toLowerCase()} (${top.since}). Practise your own mistakes below.` });
  return plan.slice(0, 4);
}

// Days in a row with some activity, counting back from today (or from yesterday, if today has none yet)
export function streak(days, today = new Date()) {
  const key = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const have = new Set(days);
  const day = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (!have.has(key(day))) day.setDate(day.getDate() - 1);
  let count = 0;
  while (have.has(key(day))) { count++; day.setDate(day.getDate() - 1); }
  return count;
}

// One short paragraph about the last seven days, and up to three things to work on
export function weeklySummary(records, player, now = Date.now()) {
  const DAY = 86400000;
  const week = records.filter(r => r.at > now - 7 * DAY), before = records.filter(r => r.at <= now - 7 * DAY && r.at > now - 14 * DAY);
  const m = metrics(week, player);
  if (!m.games) return { text: 'You have not reviewed a game in the last 7 days.', todo: ['Review a game from this week: Lichess games are added when you sync.'] };
  let text = `This week you reviewed ${m.games} game${m.games > 1 ? 's' : ''}`;
  if (m.accuracy !== null) text += ` with ${Math.round(m.accuracy)}% accuracy`;
  const last = metrics(before, player);
  if (m.accuracy !== null && last.accuracy !== null && Math.abs(m.accuracy - last.accuracy) >= 1) text += `, ${m.accuracy > last.accuracy ? 'up' : 'down'} ${Math.round(Math.abs(m.accuracy - last.accuracy))} on the week before`;
  text += '.';
  const todo = [];
  const phases = m.phases.filter(p => p.accuracy !== null).sort((a, b) => a.accuracy - b.accuracy);
  if (phases.length) todo.push(`Work on the ${phases[0].name.toLowerCase()}: your accuracy there was ${Math.round(phases[0].accuracy)}%.`);
  if (m.blunderRate !== null && m.blunderRate >= 1) todo.push(`Slow down before you commit: you blundered about once every ${Math.round(100 / m.blunderRate)} moves.`);
  if (m.conversion !== null && m.conversion < 70) todo.push(`Practise winning won positions (the conversion trainer): you won ${Math.round(m.conversion)}% of them.`);
  if (m.resilience !== null && m.resilience < 30) todo.push('Practise defending worse positions: few of your lost-looking games were saved.');
  todo.push('Play your due mistakes below, so the same ones stop coming back.');
  return { text, todo: todo.slice(0, 3) };
}

// The days until a mistake comes back after 1, 2, 3 ... right answers; a wrong answer starts over
export const INTERVALS = [1, 3, 7, 21];
export function nextBox(box, correct) { return correct ? Math.min(box + 1, INTERVALS.length) : 0; }
export const dueIn = box => INTERVALS[Math.min(box, INTERVALS.length - 1)] * 86400000;
