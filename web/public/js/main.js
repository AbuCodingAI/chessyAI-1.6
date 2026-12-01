// Page switching, the profile and settings.
import { initPlay, playKey, update as updatePlay } from './play.js';
import { initPuzzles, showPuzzles } from './puzzles.js';
import { initLessons, showLessons } from './lessons.js';
import { ACHIEVEMENTS, settings, profile, stats, unlocked, save } from './store.js';

const $ = id => document.getElementById(id);
const VIEWS = { play: null, puzzles: showPuzzles, learn: showLessons, profile: showProfile, settings: null, about: null };
const AVATARS = ['👤', '😀', '😎', '🤓', '🧙', '🦁', '🐯', '🦅', '🐉', '🦄', '👑', '⚡', '🔥', '⭐', '💎', '🎯', '🏆', '🎮', '🎨', '🚀'];

function route() {
  const name = location.hash.slice(1) in VIEWS ? location.hash.slice(1) : 'play';
  for (const view of document.querySelectorAll('.view')) view.hidden = view.id !== `${name}-view`;
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === `#${name}`) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  VIEWS[name]?.();
  window.scrollTo(0, 0);
}

function showProfile() {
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
}

function initSettings() {
  for (const input of document.querySelectorAll('[data-setting]')) {
    const key = input.dataset.setting;
    if (input.type === 'checkbox') input.checked = settings[key];
    else input.value = settings[key];
    input.onchange = () => {
      settings[key] = input.type === 'checkbox' ? input.checked : input.value;
      save();
      applySettings();
      updatePlay();
    };
  }
}

initSettings();
applySettings();
initPlay();
initPuzzles();
initLessons();
initProfile();
window.addEventListener('hashchange', route);
route();

document.addEventListener('keydown', event => {
  if (event.ctrlKey || event.metaKey || event.altKey || /INPUT|SELECT|TEXTAREA/.test(event.target.tagName)) return;
  if (!$('play-view').hidden) playKey(event.key.toLowerCase());
});
