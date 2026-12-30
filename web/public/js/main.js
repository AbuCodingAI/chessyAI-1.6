// Page switching, the profile and settings.
import { initPlay, playKey, update as updatePlay } from './play.js';
import { initPuzzles, showPuzzles } from './puzzles.js';
import { initLessons, showLessons } from './lessons.js';
import { initSync, showSync, syncProfile } from './sync.js';
import { initData } from './data.js';
import { initLibrary } from './library.js';
import { initBackgrounds, applyBackground } from './backgrounds.js';
import { initHub, showHub } from './hub.js';
import { initLive, showLive, showWatch, leaveLive, liveKey } from './live.js';
import { initReview, showReview, reviewKey } from './review.js';
import { applyModes, initModes, toggleMode, showShortcuts } from './modes.js';
import * as lichess from './lichess.js';
import { pieceElement } from './board.js';
import { initEditor, showEditor } from './editor.js';
import { initPwa } from './pwa.js';
import { initStudy, showStudy } from './study.js';
import { initQuantum, showQuantum } from './quantum.js';
import { initReport, showReport } from './profile-report.js';
import { initLanguage, t } from './i18n.js';
import { Chess } from '/vendor/chess.js';
import { ACHIEVEMENTS, settings, profile, stats, unlocked, save, toast, applyEvalMode } from './store.js';

const $ = id => document.getElementById(id);
const VIEWS = {
  play: showHub, live: showLive, watch: showWatch, review: showReview, editor: showEditor, study: showStudy, puzzles: showPuzzles, learn: showLessons, quantum: showQuantum, report: showReport,
  profile: showProfile, settings: null, about: null,
};
// Focus and theatre mode apply only while a game is on the board: being played, watched or reviewed,
// not on the menus in front of them
const gameOnBoard = name => ({
  play: () => !$('match').hidden,
  live: () => !$('play-game').hidden,
  watch: () => !$('watch-actions').hidden,
  review: () => !$('review').hidden,
})[name]?.() ?? false;

function syncGameview() {
  document.body.classList.toggle('gameview', gameOnBoard(current));
  applyModes();
}
new MutationObserver(syncGameview).observe(document.querySelector('main'), { subtree: true, attributes: true, attributeFilter: ['hidden'] });
let current = null;
const AVATARS = ['👤', '😀', '😎', '🤓', '🧙', '🦁', '🐯', '🦅', '🐉', '🦄', '👑', '⚡', '🔥', '⭐', '💎', '🎯', '🏆', '🎮', '🎨', '🚀'];

function route() {
  // The address is #page or #page/more, for example #review/lichess/q7ZvsdUF
  const [page, ...rest] = location.hash.slice(1).split('/');
  const name = page in VIEWS ? page : 'play';
  if ((current === 'live' || current === 'watch') && name !== current) leaveLive();
  current = name;
  for (const view of document.querySelectorAll('.view')) view.hidden = view.id !== `${name === 'watch' ? 'live' : name}-view`;
  syncGameview();
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === `#${name === 'live' || name === 'quantum' ? 'play' : name === 'report' ? 'profile' : name}`) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  for (const tab of document.querySelectorAll('.modeswitch a')) tab.setAttribute('aria-selected', String(tab.dataset.mode === name));
  VIEWS[name]?.(rest.join('/'));
  window.scrollTo(0, 0);
}

function showProfile() {
  showSync();
  $('avatar').textContent = profile.avatar;
  $('username').value = profile.username;
  $('member-since').textContent = profile.memberSince;
  for (const category of ['rapid', 'blitz', 'bullet']) {
    $(`${category}-rating`).textContent = profile[`${category}Rating`];
    const linked = !!profile.lichess?.ratings?.[category];
    $(`${category}-rating`).nextElementSibling.textContent = `${t(category[0].toUpperCase() + category.slice(1))} · ${linked ? t('Lichess rating') : t('Chessy rating')}`;
  }
  const rate = stats.gamesPlayed ? Math.round(100 * stats.wins / stats.gamesPlayed) : 0;
  const values = {
    'Games': stats.gamesPlayed, 'Wins': stats.wins, 'Losses': stats.losses, 'Draws': stats.draws,
    'Win rate': `${rate}%`, 'Moves played': stats.totalMoves,
  };
  $('stats').replaceChildren(...Object.entries(values).map(([label, value]) => {
    const card = document.createElement('div');
    card.className = 'stat';
    card.innerHTML = '<strong></strong><small></small>';
    card.children[0].textContent = value;
    card.children[1].textContent = label;
    return card;
  }));
  $('achievement-count').textContent =
    `${ACHIEVEMENTS.filter(a => unlocked.includes(a.id)).length} of ${ACHIEVEMENTS.length}`;
  $('achievements').replaceChildren(...ACHIEVEMENTS.map(a => {
    const card = document.createElement('div');
    card.className = `achievement ${unlocked.includes(a.id) ? 'unlocked' : ''}`;
    card.innerHTML = '<span></span><div><strong></strong><small></small></div>';
    card.querySelector('span').textContent = unlocked.includes(a.id) ? a.icon : '🔒';
    card.querySelector('strong').textContent = a.name;
    card.querySelector('small').textContent = a.description;
    return card;
  }));
}

function initProfile() {
  $('username').onchange = () => {
    profile.username = $('username').value.trim().slice(0, 24) || 'ChessPlayer';
    save();
    showProfile();
    updatePlay();
  };
  $('avatars').replaceChildren(...AVATARS.map(avatar => {
    const button = Object.assign(document.createElement('button'), { textContent: avatar, type: 'button' });
    button.onclick = () => {
      profile.avatar = avatar;
      save();
      showProfile();
      $('avatar-dialog').close();
    };
    return button;
  }));
  $('avatar').onclick = () => $('avatar-dialog').showModal();
  $('reset-stats').onclick = () => {
    if (!confirm('Reset your game statistics? Ratings, puzzles and achievements are kept.')) return;
    Object.assign(stats, { gamesPlayed: 0, wins: 0, losses: 0, draws: 0, totalMoves: 0, streak: 0 });
    save();
    showProfile();
  };
}

function applySettings() {
  document.body.classList.toggle('dark', settings.darkMode);
  document.body.dataset.theme = settings.theme;
  document.body.dataset.skin = settings.skin;
  document.body.classList.toggle('glossy', settings.glossy);
  document.body.classList.toggle('glassboard', !!settings.glassBoard);
  document.body.classList.toggle('blindfold', !!settings.blindfold);
  document.body.classList.toggle('lite', !!settings.reduceEffects);
  document.body.classList.toggle('typedmoves', !!settings.typedMoves);
  document.body.classList.toggle('colorblind', !!settings.colorblind);
  applyBackground();
  drawPreview();
  applyEvalMode();
}

// A small live board in Settings, so every change shows at once
const THEMES = [...document.querySelectorAll('[data-setting="theme"] option')].map(o => [o.value, o.textContent]);
function drawPreview() {
  const board = $('settings-board');
  if (!board) return;
  const game = new Chess('r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQK2R b KQkq - 0 5');
  const marks = { c5: 'last', f8: 'last', f6: 'selected', g4: 'target', e4: 'capture' };
  const cells = [];
  for (let rank = 7; rank >= 0; rank--) for (let file = 0; file < 8; file++) {
    const name = 'abcdefgh'[file] + (rank + 1);
    const square = document.createElement('div');
    square.className = `square ${(file + rank) % 2 ? 'light' : 'dark'}${marks[name] && settings.highlightLast !== false ? ' ' + marks[name] : ''}`;
    const piece = game.get(name);
    if (piece) square.append(pieceElement(piece));
    if (settings.coordinates) {
      if (rank === 0) square.append(Object.assign(document.createElement('i'), { className: 'file', textContent: 'abcdefgh'[file] }));
      if (file === 0) square.append(Object.assign(document.createElement('i'), { className: 'rank', textContent: String(rank + 1) }));
    }
    cells.push(square);
  }
  board.replaceChildren(...cells);
  const swatches = $('theme-swatches');
  if (swatches && !swatches.children.length) {
    swatches.replaceChildren(...THEMES.map(([value, name]) => {
      const button = Object.assign(document.createElement('button'), { type: 'button', className: 'swatch', title: name });
      button.dataset.theme = value;
      button.append(Object.assign(document.createElement('span'), { textContent: name }));
      button.onclick = () => {
        settings.theme = value; save(); applySettings(); updatePlay();
        document.querySelector('[data-setting="theme"]').value = value;
      };
      return button;
    }));
  }
  for (const swatch of swatches?.children ?? []) swatch.setAttribute('aria-pressed', String(swatch.dataset.theme === settings.theme));
}

function initSettings() {
  for (const input of document.querySelectorAll('[data-setting]')) {
    const key = input.dataset.setting;
    if (input.type === 'checkbox') input.checked = settings[key];
    else input.value = settings[key];
    input.onchange = () => {
      if (key === 'focusMode' || key === 'theatreMode') return toggleMode(key);
      if (key === 'language') { settings.language = input.value; save(); return location.reload(); }
      settings[key] = input.type === 'checkbox' ? input.checked : input.type === 'range' || input.type === 'number' ? Number(input.value) : input.value;
      save();
      applySettings();
      updatePlay();
    };
  }
}

initSettings();
applySettings();
// The text box under a board: type a move and press Enter
for (const form of document.querySelectorAll('form.typemove')) {
  form.onsubmit = event => {
    event.preventDefault();
    const input = form.querySelector('input'), note = form.querySelector('.typemove-message');
    const board = $(form.dataset.board)?._board;
    const problem = board ? board.playText(input.value) : 'There is no game to move in.';
    note.textContent = problem;
    note.classList.toggle('bad', !!problem);
    if (!problem) input.value = '';
  };
}
initPlay();
initLive();
initHub();
initBackgrounds();
initLibrary();
initData();
initSync(showProfile);
initReview();
initEditor();
initStudy();
initQuantum();
initReport();
initPuzzles();
initLessons();
initProfile();
initModes();
initPwa();
initLanguage(settings.language).then(() => { if (current === 'quantum') showQuantum(); });
window.addEventListener('hashchange', route);

// Coming back from Lichess after signing in
lichess.finishLogin().then(result => {
  if (result instanceof Error) toast('⚠️', 'Lichess sign-in', result.message);
  else if (result) {
    toast('♞', 'Signed in to Lichess', result.username);
    syncProfile().then(() => toast('♞', 'Profile synced', 'Your Lichess ratings are in your profile.')).catch(() => {});
    location.hash = '#play';
  }
}).catch(error => toast('⚠️', 'Lichess sign-in', error.message)).finally(route);

document.addEventListener('keydown', event => {
  if (event.ctrlKey || event.metaKey || event.altKey || /INPUT|SELECT|TEXTAREA/.test(event.target.tagName)) return;
  const key = event.key.toLowerCase();
  if (event.target.closest?.('dialog')) return;
  if (key === '?') return showShortcuts();
  if (document.body.classList.contains('gameview')) {
    if (key === 'z') return toggleMode('focusMode');
    if (key === 't') return toggleMode('theatreMode');
    if (key === 'escape' && (settings.focusMode || settings.theatreMode)) return $('mode-exit').click();
  }
  if (['arrowleft', 'arrowright', 'home', 'end'].includes(key)) event.preventDefault();
  if (current === 'play') playKey(key);
  else if (current === 'live') liveKey(key);
  else if (current === 'review') reviewKey(key);
});
