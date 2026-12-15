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
import { ACHIEVEMENTS, settings, profile, stats, unlocked, save, toast } from './store.js';

const $ = id => document.getElementById(id);
const VIEWS = {
  play: showHub, live: showLive, watch: showWatch, review: showReview, puzzles: showPuzzles, learn: showLessons,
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
    if (link.hash === `#${name === 'live' ? 'play' : name}`) link.setAttribute('aria-current', 'page');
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
  applyBackground();
}

function initSettings() {
  for (const input of document.querySelectorAll('[data-setting]')) {
    const key = input.dataset.setting;
    if (input.type === 'checkbox') input.checked = settings[key];
    else input.value = settings[key];
    input.onchange = () => {
      if (key === 'focusMode' || key === 'theatreMode') return toggleMode(key);
      settings[key] = input.type === 'checkbox' ? input.checked : input.type === 'range' ? Number(input.value) : input.value;
      save();
      applySettings();
      updatePlay();
    };
  }
}

initSettings();
applySettings();
initPlay();
initLive();
initHub();
initBackgrounds();
initLibrary();
initData();
initSync(showProfile);
initReview();
initPuzzles();
initLessons();
initProfile();
initModes();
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
