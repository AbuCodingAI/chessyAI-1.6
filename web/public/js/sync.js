// Linking the profile to a Lichess account: ratings and game counts come from Lichess.
// This needs a real login, so that only the account's owner can link it.
import { setName, titled } from './titles.js';
import * as lichess from './lichess.js';
import { profile, save } from './store.js';
import { reviewLatest } from './autoreview.js';

const $ = id => document.getElementById(id);
const STALE = 6 * 3600 * 1000;
const PERFS = [['bullet', 'Bullet'], ['blitz', 'Blitz'], ['rapid', 'Rapid'], ['classical', 'Classical'], ['puzzle', 'Puzzles']];
let refresh = () => {};

// Reads the logged-in account and keeps what the site shows: ratings (when they are not still provisional), counts, title
export async function syncProfile() {
  const user = await lichess.account();
  const ratings = {};
  for (const [perf] of PERFS) {
    const entry = user.perfs?.[perf];
    if (entry && (entry.games > 0 || perf === 'puzzle')) ratings[perf] = { rating: entry.rating, games: entry.games, provisional: !!entry.prov };
  }
  profile.lichess = {
    name: user.username, title: user.title ?? null, ratings, syncedAt: Date.now(),
    count: user.count ? { all: user.count.all, win: user.count.win, loss: user.count.loss, draw: user.count.draw } : null,
    since: user.createdAt ?? null,
  };
  for (const perf of ['rapid', 'blitz', 'bullet']) {
    if (ratings[perf] && !ratings[perf].provisional) profile[`${perf}Rating`] = ratings[perf].rating;
  }
  if (profile.username === 'ChessPlayer') profile.username = user.username;
  save();
  // Grade the latest games in the background, for the Insights page
  reviewLatest(user.username, say).then(n => say(n ? `Added ${n} recent game${n > 1 ? 's' : ''} to Insights.` : ''))
    .catch(() => say(''));
  return profile.lichess;
}

export function initSync(onChange) {
  refresh = onChange;
  $('ls-login').onclick = () => lichess.login();
  $('ls-sync').onclick = () => sync();
  $('ls-unlink').onclick = async () => { await lichess.logout(); profile.lichess = null; save(); showSync(); refresh(); };
}

async function sync() {
  if (!lichess.session()) return lichess.login(); // the login ran out: sign in again
  say('Reading your Lichess profile…');
  try {
    await syncProfile();
    say('');
    showSync();
    refresh();
  } catch (error) {
    say(error.message, true);
  }
}

function say(text, bad = false) {
  $('ls-message').textContent = text;
  $('ls-message').className = bad ? 'feedback bad' : 'feedback';
}

export function showSync() {
  const linked = profile.lichess;
  $('ls-linked').hidden = !linked;
  $('ls-unlinked').hidden = !!linked;
  if (!linked) return;
  const signedIn = !!lichess.session();
  $('ls-expired').hidden = signedIn;
  $('ls-sync').textContent = signedIn ? 'Sync now' : 'Log in to sync';
  setName($('ls-title'), titled(linked.title, linked.name));
  $('ls-open').href = `${lichess.host()}/@/${encodeURIComponent(linked.name)}`;
  const age = Math.round((Date.now() - linked.syncedAt) / 60000);
  $('ls-synced').textContent = age < 1 ? 'just now' : age < 60 ? `${age} min ago` : age < 1440 ? `${Math.round(age / 60)} h ago` : `${Math.round(age / 1440)} days ago`;
  const cell = (value, label) => {
    const box = document.createElement('div');
    box.className = 'stat';
    box.innerHTML = '<strong></strong><small></small>';
    box.children[0].textContent = value;
    box.children[1].textContent = label;
    return box;
  };
  $('ls-ratings').replaceChildren(...PERFS.filter(([perf]) => linked.ratings[perf]).map(([perf, label]) =>
    cell(`${linked.ratings[perf].rating}${linked.ratings[perf].provisional ? '?' : ''}`, `${label}${linked.ratings[perf].games ? ` · ${linked.ratings[perf].games.toLocaleString()}` : ''}`)));
  const c = linked.count;
  $('ls-count').textContent = c ? `${c.all.toLocaleString()} games on Lichess: ${c.win.toLocaleString()} won, ${c.loss.toLocaleString()} lost, ${c.draw.toLocaleString()} drawn.` : '';
  // Quietly bring it up to date when it is old
  if (signedIn && Date.now() - linked.syncedAt > STALE) sync();
}
