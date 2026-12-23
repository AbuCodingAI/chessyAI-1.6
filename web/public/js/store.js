import { setEvalMode } from './evalmode.js';

// Everything kept between visits. Key names match earlier versions of the site,
// so returning players keep their records.
function read(key, defaults) {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(defaults)) return Array.isArray(saved) ? saved : defaults;
    return { ...defaults, ...saved };
  } catch {
    return defaults;
  }
}

export const settings = read('chessSettings', {
  soundEnabled: true, hintsEnabled: true, theme: 'classic', pieceStyle: 'classic', skin: 'aero', glossy: true, glassBoard: false, blindfold: false, reduceEffects: false, language: 'en', typedMoves: false, announceMoves: true, colorblind: false, background: 'none', confetti: true,
  darkMode: window.matchMedia?.('(prefers-color-scheme: dark)').matches || false,
  coordinates: true, animations: true, autoPromote: 'queen',
  focusMode: false, theatreMode: false, volume: 0.6, autoFlip: false, showCaptured: true,
  highlightLast: true, confirmResign: true, notifyTurn: true,
  evalMode: 'chessy', evalRating: 0, // evalRating 0: use the rating of the linked Lichess account, or the one on the profile
});
export const profile = read('chessProfile', {
  username: 'ChessPlayer', avatar: '👤', memberSince: new Date().getFullYear(),
  rapidRating: 1200, blitzRating: 1200, bulletRating: 1200,
  lichess: null, // the linked Lichess account, see sync.js
});
// Tells the evaluation display which kind of evaluation to show, and for what rating
export function applyEvalMode() {
  const rating = settings.evalRating > 0 ? settings.evalRating :
    profile.lichess?.ratings?.rapid?.rating ?? profile.lichess?.ratings?.blitz?.rating ?? profile.rapidRating;
  setEvalMode(settings.evalMode, rating);
}
export const stats = read('chessStats', {
  gamesPlayed: 0, wins: 0, losses: 0, draws: 0, totalMoves: 0, streak: 0,
});
const oldPuzzles = read('puzzleStats', {});
export const puzzleStats = read('chessPuzzles', {
  solved: oldPuzzles.solved || 0, rating: oldPuzzles.rating || 1200, streak: 0, done: [],
});
export const lessons = read('lessonProgress', { completed: [] });
export const drillStats = read('chessDrills', {}); // best results in the trainers
export const unlocked = read('chessAchievements', []);
export const history = read('chessHistory', []); // finished games, newest first

// A game finished on this site, kept so it can be reviewed later
// The days something was played, reviewed or solved (YYYY-MM-DD, local time), for the streak
export const activity = read('chessActivity', []);
export const dayKey = (time = Date.now()) => { const d = new Date(time); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const daily = read('chessDaily', { date: '', game: 0, puzzle: 0, review: 0 });
export const fixed = read('chessFixed', {}); // mistake types marked as fixed: { id: time }
export const saveFixed = () => localStorage.setItem('chessFixed', JSON.stringify(fixed));
export const GOALS = [['game', 'Play a game', 1], ['puzzle', 'Solve 3 puzzles', 3], ['review', 'Review a game', 1]];
export function markActive(kind) {
  const today = dayKey();
  if (kind) {
    if (daily.date !== today) Object.assign(daily, { date: today, game: 0, puzzle: 0, review: 0 });
    daily[kind]++;
    try { localStorage.setItem('chessDaily', JSON.stringify(daily)); } catch { /* not kept */ }
  }
  if (activity.at(-1) === today) return;
  activity.push(today);
  activity.splice(0, Math.max(0, activity.length - 400));
  try { localStorage.setItem('chessActivity', JSON.stringify(activity)); } catch { /* not kept */ }
}

export function addHistory(game) {
  markActive('game');
  history.unshift(game);
  history.length = Math.min(history.length, 40);
  localStorage.setItem('chessHistory', JSON.stringify(history));
}

// Hand-over between pages: a game that the review page should open
export const reviews = read('chessReviews', []);       // reviewed games, in a compact form (see insights-data.js)
export const mistakeBox = read('chessMistakeBox', {}); // your own mistakes being practised: { key: { box, due } }
export function saveReviews() {
  reviews.sort((a, b) => b.at - a.at);
  reviews.length = Math.min(reviews.length, 120);
  try { localStorage.setItem('chessReviews', JSON.stringify(reviews)); localStorage.setItem('chessMistakeBox', JSON.stringify(mistakeBox)); } catch { /* storage full: the reviews are simply not kept */ }
}
export const pending = { review: null, position: null, drill: null };

// The game in progress, so closing the tab does not lose it
export const resume = {
  load: () => { try { return JSON.parse(localStorage.getItem('chessResume')); } catch { return null; } },
  save: data => localStorage.setItem('chessResume', JSON.stringify(data)),
  clear: () => localStorage.removeItem('chessResume'),
};
export const remembered = {
  load: () => { try { return JSON.parse(localStorage.getItem('chessChoice')) || {}; } catch { return {}; } },
  save: data => localStorage.setItem('chessChoice', JSON.stringify(data)),
};

export function save() {
  localStorage.setItem('chessSettings', JSON.stringify(settings));
  localStorage.setItem('chessProfile', JSON.stringify(profile));
  localStorage.setItem('chessStats', JSON.stringify(stats));
  localStorage.setItem('chessPuzzles', JSON.stringify(puzzleStats));
  localStorage.setItem('lessonProgress', JSON.stringify(lessons));
  localStorage.setItem('chessDrills', JSON.stringify(drillStats));
  localStorage.setItem('chessAchievements', JSON.stringify(unlocked));
}

export const ACHIEVEMENTS = [
  ['first-game', '🎮', 'First Game', 'Finish your first game', () => stats.gamesPlayed >= 1],
  ['first-win', '🏆', 'First Victory', 'Beat a bot', () => stats.wins >= 1],
  ['win-streak-3', '🔥', 'Hot Streak', 'Win 3 games in a row', () => stats.streak >= 3],
  ['games-10', '⚔️', 'Warrior', 'Play 10 games', () => stats.gamesPlayed >= 10],
  ['games-50', '🛡️', 'Veteran', 'Play 50 games', () => stats.gamesPlayed >= 50],
  ['games-100', '👑', 'Champion', 'Play 100 games', () => stats.gamesPlayed >= 100],
  ['wins-10', '⭐', 'Rising Star', 'Win 10 games', () => stats.wins >= 10],
  ['wins-25', '💎', 'Diamond Player', 'Win 25 games', () => stats.wins >= 25],
  ['wins-50', '🌟', 'Master', 'Win 50 games', () => stats.wins >= 50],
  ['moves-100', '♟️', 'Tactician', 'Make 100 moves', () => stats.totalMoves >= 100],
  ['moves-500', '♞', 'Strategist', 'Make 500 moves', () => stats.totalMoves >= 500],
  ['moves-1000', '♜', 'Grandmaster', 'Make 1000 moves', () => stats.totalMoves >= 1000],
  ['beat-noob', '🎯', 'Beginner Beater', 'Defeat Noob', game => game?.won === 'noob'],
  ['beat-master', '🧠', 'Master Slayer', 'Defeat Hard or Chessy 1.6', game => ['hard', 'max'].includes(game?.won)],
  ['beat-randomguy', '🔥', 'Legend', 'Defeat Random Guy', game => game?.won === 'randomguy'],
  ['puzzle-10', '🧩', 'Puzzle Solver', 'Solve 10 puzzles', () => puzzleStats.solved >= 10],
  ['puzzle-50', '🎓', 'Puzzle Master', 'Solve 50 puzzles', () => puzzleStats.solved >= 50],
  ['puzzle-streak-5', '⚡', 'Puzzle Streak', 'Solve 5 puzzles in a row', () => puzzleStats.streak >= 5],
].map(([id, icon, name, description, met]) => ({ id, icon, name, description, met }));

export function toast(icon, title, text) {
  const box = document.createElement('div');
  box.className = 'toast';
  for (const [tag, value] of [['span', icon], ['strong', title], ['small', text]]) {
    box.append(Object.assign(document.createElement(tag), { textContent: value }));
  }
  document.getElementById('toasts').append(box);
  setTimeout(() => box.remove(), 4000);
}

export function checkAchievements(game) {
  for (const a of ACHIEVEMENTS) {
    if (!unlocked.includes(a.id) && a.met(game)) {
      unlocked.push(a.id);
      toast(a.icon, 'Achievement unlocked', a.name);
    }
  }
  save();
}

let audio = null;
const TONES = { move: [330, 0.07], capture: [220, 0.12], check: [520, 0.16], end: [392, 0.4], wrong: [140, 0.2] };

export function sound(kind) {
  if (!settings.soundEnabled) return;
  try {
    audio ||= new AudioContext();
    const [frequency, length] = TONES[kind];
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.frequency.value = frequency;
    oscillator.type = 'triangle';
    gain.gain.setValueAtTime(0.2 * (settings.volume ?? 0.6), audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + length);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start();
    oscillator.stop(audio.currentTime + length);
  } catch { /* sound is a nicety */ }
}
