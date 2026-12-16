// Tactics puzzles, chosen near the player's puzzle rating.
import { Chess } from '/vendor/chess.js';
import { Board } from './board.js';
import { puzzleStats, save, sound, checkAchievements, markActive, dayKey } from './store.js';

const $ = id => document.getElementById(id);
let board;
let puzzles = null;
let current = null; // { puzzle, game, step, solver, failed, done, hint, last }

export async function showPuzzles() {
  board ||= new Board($('puzzle-board'), attempt);
  if (!puzzles) {
    try {
      const response = await fetch('/data/puzzles.json');
      if (!response.ok) throw new Error();
      puzzles = await response.json();
    } catch {
      $('puzzle-feedback').textContent = 'Could not load the puzzles. Please reload the page.';
      return;
    }
  }
  if (current) render();
  else next();
}

// The daily puzzle: the same one for everyone on a given date, chosen from the date alone
function dailyPuzzle() {
  const text = dayKey();
  let hash = 0;
  for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return puzzles[hash % puzzles.length];
}

function dailyState() {
  const daily = puzzleStats.daily ??= { streak: 0, last: null };
  const today = dayKey();
  const yesterday = dayKey(Date.now() - 864e5);
  if (daily.last !== today && daily.last !== yesterday) daily.streak = 0; // a missed day ends it
  return { daily, today, done: daily.last === today };
}

function showDaily() {
  const puzzle = dailyPuzzle();
  const game = new Chess(puzzle.fen);
  current = { puzzle, game, step: 0, solver: game.turn(), failed: false, done: false, hint: null, last: null, daily: true };
  $('puzzle-feedback').textContent = 'Today\'s daily puzzle.';
  $('puzzle-feedback').className = 'feedback';
  render();
}

function renderDaily() {
  if (!puzzles) return;
  const { daily, done } = dailyState();
  $('puzzle-daily').textContent = `📅 Daily puzzle${done ? ' ✓' : ''}${daily.streak ? ` · ${daily.streak} day${daily.streak > 1 ? 's' : ''}` : ''}`;
}

function next() {
  // Unsolved puzzles closest to your rating, with some variety
  let pool = puzzles.filter(p => !puzzleStats.done.includes(p.id) && p.id !== current?.puzzle.id);
  if (!pool.length) {
    puzzleStats.done = [];
    pool = puzzles.filter(p => p.id !== current?.puzzle.id);
  }
  pool.sort((a, b) => Math.abs(a.rating - puzzleStats.rating) - Math.abs(b.rating - puzzleStats.rating));
  const puzzle = pool[Math.floor(Math.random() * Math.min(6, pool.length))];
  const game = new Chess(puzzle.fen);
  current = { puzzle, game, step: 0, solver: game.turn(), failed: false, done: false, hint: null, last: null };
  $('puzzle-feedback').textContent = '';
  $('puzzle-feedback').className = 'feedback';
  render();
}

function render() {
  const { puzzle, game, solver, done, hint, last, step } = current;
  board.show({
    game, orientation: solver, lastMove: last, hint,
    movable: done || step % 2 ? null : solver,
  });
  const side = solver === 'w' ? 'White' : 'Black';
  $('puzzle-title').textContent = puzzle.theme.startsWith('Mate') ?
    `${side} to move: ${puzzle.theme.toLowerCase()}` : `${side} to move and win`;
  // The theme would give the answer away, so it appears afterwards
  $('puzzle-theme').textContent = done || puzzle.theme.startsWith('Mate') ? puzzle.theme : 'Find the best move';
  $('puzzle-rating').textContent = `Rating ${puzzle.rating}`;
  $('puzzle-user-rating').textContent = puzzleStats.rating;
  $('puzzle-solved').textContent = puzzleStats.solved;
  $('puzzle-streak').textContent = puzzleStats.streak;
  $('puzzle-hint').disabled = $('puzzle-solution').disabled = done;
  renderDaily();
  renderProgress();
}

// The rating over your last puzzles, and by theme (weakest first)
function renderProgress() {
  const points = puzzleStats.history ?? [];
  $('puzzle-progress').hidden = points.length < 2;
  if (points.length < 2) return;
  const low = Math.min(...points) - 20, high = Math.max(...points) + 20;
  const line = points.map((r, i) => `${(i / (points.length - 1) * 200).toFixed(1)},${(50 - (r - low) / (high - low) * 50).toFixed(1)}`).join(' ');
  $('puzzle-graph').innerHTML = `<polyline points="${line}" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke"/>`;
  $('puzzle-themes').replaceChildren(...Object.entries(puzzleStats.themes ?? {}).sort((a, b) => a[1] - b[1]).map(([theme, rating]) => {
    const row = document.createElement('li');
    row.append(Object.assign(document.createElement('span'), { textContent: theme }), Object.assign(document.createElement('b'), { textContent: rating }));
    return row;
  }));
}

function feedback(text, kind) {
  $('puzzle-feedback').textContent = text;
  $('puzzle-feedback').className = `feedback ${kind}`;
}

function rate(solved) {
  const expected = 1 / (1 + 10 ** ((current.puzzle.rating - puzzleStats.rating) / 400));
  const change = Math.round(32 * ((solved ? 1 : 0) - expected));
  puzzleStats.rating = Math.max(100, puzzleStats.rating + change);
  // a history for the graph, and a rating of its own for each theme
  puzzleStats.history = [...(puzzleStats.history ?? [1200]), puzzleStats.rating].slice(-60);
  puzzleStats.themes ??= {};
  const theme = current.puzzle.theme;
  const own = puzzleStats.themes[theme] ?? 1200;
  const themeExpected = 1 / (1 + 10 ** ((current.puzzle.rating - own) / 400));
  puzzleStats.themes[theme] = Math.max(100, own + Math.round(48 * ((solved ? 1 : 0) - themeExpected)));
  return change;
}

// A puzzle counts against you once, at the first miss
function miss() {
  if (current.failed) return;
  current.failed = true;
  puzzleStats.streak = 0;
  rate(false);
  save();
}

function apply(uci) {
  const move = current.game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  current.last = { from: move.from, to: move.to };
  current.step++;
  current.hint = null;
  sound(current.game.isCheck() ? 'check' : move.captured ? 'capture' : 'move');
}

function attempt({ from, to, promotion }) {
  const { puzzle, game, step } = current;
  const uci = from + to + (promotion || '');
  // Any checkmate is as good as the listed one
  const trial = new Chess(game.fen());
  trial.move({ from, to, promotion });
  if (uci !== puzzle.solution[step] && !trial.isCheckmate()) {
    miss();
    sound('wrong');
    feedback('Not that one. Try again.', 'bad');
    render();
    return;
  }
  apply(uci);
  if (current.game.isCheckmate() || current.step >= puzzle.solution.length) return solved();
  feedback('Good! Keep going.', 'good');
  render();
  const now = current;
  setTimeout(() => {
    if (current !== now) return;
    apply(puzzle.solution[now.step]);
    render();
  }, 500);
}

function solved() {
  current.done = true;
  puzzleStats.done.push(current.puzzle.id);
  if (current.daily) {
    const { daily, today, done } = dailyState();
    if (!current.failed && !done) { daily.streak++; daily.last = today; }
    feedback(current.failed ? 'Solved, after a miss. No streak for the daily puzzle.' : done ? 'Solved again. Today\'s daily puzzle was already counted.' : `Daily puzzle solved! ${daily.streak} day${daily.streak > 1 ? 's' : ''} in a row.`, 'good');
    markActive('puzzle');
    save();
    checkAchievements();
    render();
    return;
  }
  if (current.failed) feedback('Solved, after a miss.', 'good');
  else {
    puzzleStats.solved++;
    markActive('puzzle');
    puzzleStats.streak++;
    const change = rate(true);
    feedback(`Solved! +${change} rating`, 'good');
  }
  save();
  checkAchievements();
  render();
}

function showHint() {
  miss();
  current.hint = current.puzzle.solution[current.step].slice(0, 2);
  feedback('Move the highlighted piece.', '');
  render();
}

function showSolution() {
  miss();
  current.done = true;
  render();
  const now = current;
  const playNext = () => {
    if (current !== now || now.step >= now.puzzle.solution.length) return;
    apply(now.puzzle.solution[now.step]);
    render();
    setTimeout(playNext, 800);
  };
  feedback('Here is the solution.', '');
  playNext();
}

export function initPuzzles() {
  $('puzzle-next').onclick = () => puzzles && next();
  $('puzzle-daily').onclick = () => puzzles && showDaily();
  $('puzzle-hint').onclick = () => current && !current.done && showHint();
  $('puzzle-solution').onclick = () => current && !current.done && showSolution();
}

export const currentPuzzle = () => current;
