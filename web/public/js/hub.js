// The Play menu: Chessy on the left, Lichess on the right. Starting either one brings up the board.
import { nameNodes, titled } from './titles.js';
import * as lichess from './lichess.js';
import { currentLive } from './live.js';

const $ = id => document.getElementById(id);

// A player's name with any title, and the rating after it
function named(name, rating) {
  const span = document.createElement('span');
  span.append(...nameNodes(name), rating);
  return span;
}

export function initHub() {
  $('hub-play').onclick = () => {
    if (!lichess.session()) { lichess.login(); return; }
    // The Live page does the seeking; the choice travels in the address
    location.hash = `#live/seek/${$('hub-time').value}/${$('hub-rated').checked ? 'rated' : 'casual'}`;
  };
  $('hub-logout').onclick = async () => { await lichess.logout(); showHub(); };
}

// Your last three Lichess games, each opening in Review
let recentFor = null;
async function showRecent(name) {
  const list = $('hub-recent');
  if (!name) { list.hidden = true; recentFor = null; return; }
  if (recentFor === name) return;
  recentFor = name;
  try {
    const games = (await lichess.recentGames(name, 3)).slice(0, 3);
    if (recentFor !== name) return;
    list.replaceChildren(...games.map(game => {
      const mine = game.players.white.user?.name?.toLowerCase() === name.toLowerCase() ? 'white' : 'black';
      const theirs = game.players[mine === 'white' ? 'black' : 'white'];
      const result = game.winner ? (game.winner === mine ? 'Win' : 'Loss') : game.status === 'started' ? 'Live' : 'Draw';
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `recent-game ${result.toLowerCase()}`;
      const who = theirs.user?.name ?? (theirs.aiLevel ? `Stockfish ${theirs.aiLevel}` : 'Anonymous');
      const rating = theirs.rating ? ` ${theirs.rating}` : '';
      button.append(
        Object.assign(document.createElement('b'), { textContent: result }),
        named(titled(theirs.user?.title, who), rating),
        Object.assign(document.createElement('small'), { textContent: game.speed ?? '' }));
      button.onclick = () => { location.hash = `#review/lichess/${game.id}`; };
      item.append(button);
      return item;
    }));
    list.hidden = !games.length;
  } catch { list.hidden = true; recentFor = null; }
}

// Arenas on Lichess now or soon; each opens on Lichess, where you join
let arenasAt = 0;
async function showArenas() {
  const list = $('hub-arenas');
  if (Date.now() - arenasAt < 120000) return;
  arenasAt = Date.now();
  try {
    const arenas = (await lichess.arenas()).slice(0, 5);
    list.replaceChildren(...arenas.map(arena => {
      const when = arena.started ? 'on now' : `starts in ${Math.max(1, Math.round((arena.startsAt - Date.now()) / 60000))} min`;
      const link = Object.assign(document.createElement('a'), { href: `https://lichess.org/tournament/${arena.id}`, target: '_blank', rel: 'noopener',
        textContent: `${arena.name} · ${arena.clock} · ${arena.minutes} min` });
      const note = Object.assign(document.createElement('small'), { textContent: `${arena.players} players · ${when}` });
      const item = document.createElement('li');
      item.append(link, note);
      return item;
    }));
    list.hidden = !arenas.length;
    $('hub-arenas-title').hidden = !arenas.length;
  } catch { list.hidden = true; $('hub-arenas-title').hidden = true; arenasAt = 0; }
}

export function showHub() {
  const signedIn = lichess.session();
  $('hub-signed').hidden = !signedIn;
  if (signedIn) $('hub-name').textContent = signedIn.username ?? 'your account';
  $('hub-play').textContent = signedIn ? 'Play' : 'Log in with Lichess to play';
  const game = currentLive();
  $('hub-return').hidden = !(game && !game.over);
  showRecent(signedIn?.username);
  showArenas();
}
