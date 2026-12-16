// The Play menu: Chessy on the left, Lichess on the right. Starting either one brings up the board.
import * as lichess from './lichess.js';
import { currentLive } from './live.js';

const $ = id => document.getElementById(id);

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
        Object.assign(document.createElement('span'), { textContent: `${who}${rating}` }),
        Object.assign(document.createElement('small'), { textContent: game.speed ?? '' }));
      button.onclick = () => { location.hash = `#review/lichess/${game.id}`; };
      item.append(button);
      return item;
    }));
    list.hidden = !games.length;
  } catch { list.hidden = true; recentFor = null; }
}

export function showHub() {
  const signedIn = lichess.session();
  $('hub-signed').hidden = !signedIn;
  if (signedIn) $('hub-name').textContent = signedIn.username ?? 'your account';
  $('hub-play').textContent = signedIn ? 'Play' : 'Log in with Lichess to play';
  const game = currentLive();
  $('hub-return').hidden = !(game && !game.over);
  showRecent(signedIn?.username);
}
