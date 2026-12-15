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
  $('hub-rated').onchange = () => {
    $('hub-rated-note').textContent = $('hub-rated').checked ?
      'Counts towards your Lichess rating. Turn it off to look for a casual game.' :
      'Casual: your Lichess rating does not change.';
  };
}

export function showHub() {
  const signedIn = lichess.session();
  $('hub-signed').hidden = !signedIn;
  if (signedIn) $('hub-name').textContent = signedIn.username ?? 'your account';
  $('hub-play').textContent = signedIn ? 'Play' : 'Log in with Lichess to play';
  const game = currentLive();
  $('hub-return').hidden = !(game && !game.over);
}
