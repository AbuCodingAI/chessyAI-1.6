// The Live page: watch games on Lichess, or sign in and play them here.
// Playing uses Lichess's Board API, which is meant for exactly this kind of
// board. No engine help is offered in games against people.
import { setName, titled } from './titles.js';
import { Chess } from '/vendor/chess.js';
import { Board } from './board.js';
import { fillPocket } from './pockets.js';
import { VariantGame } from './variants/rules.js';
import { gameFromFen } from './fen-game.js';
import { plainCastling } from './pgn.js';
import * as lichess from './lichess.js';
import { notifyTurn } from './modes.js';
import { capturedNotes } from './material.js';
import { pending, sound, settings } from './store.js';
import { celebrate, showResult } from './result.js';

const $ = id => document.getElementById(id);
const other = color => color === 'w' ? 'b' : 'w';
const BOARD_STATUS = {
  mate: 'Checkmate', resign: 'Resignation', stalemate: 'Stalemate', timeout: 'Time out', outoftime: 'Out of time',
  draw: 'Draw agreed', aborted: 'Game aborted', noStart: 'The game never started', variantEnd: 'Variant ending',
  cheat: 'Cheat detected', insufficientMaterialClaim: 'Insufficient material', unknownFinish: 'Game over',
};

let board;
let tab = 'watch';
let watching = null; // { abort, fen, white, black, clocks... }
let playing = null;  // the game being played
let seekAbort = null;
let lastSeek = null; // what the last search asked for, for a rematch
let eventAbort = null;

export function initLive() {
  board = new Board($('live-board'), humanMove, showPockets);
  board.onPremove = move => { if (playing && !playing.over && tab === 'play') { playing.premove = move; drawPlay(); } };
  $('lobby-refresh').onclick = fillLobby;
  $('tv-start').onclick = () => watchTv();
  $('watch-start').onclick = () => watchTarget($('watch-target').value);
  $('watch-target').onkeydown = event => { if (event.key === 'Enter') watchTarget($('watch-target').value); };
  $('watch-flip').onclick = () => { watching.orientation = other(watching.orientation); drawWatch(); };
  $('watch-review').onclick = reviewWatched;
  $('login').onclick = () => lichess.login();
  $('logout').onclick = async () => { await lichess.logout(); stopEvents(); showPlay(); };
  $('seek-go').onclick = () => startSeek();
  $('seek-cancel').onclick = cancelSeek;
  $('play-resign').onclick = resign;
  $('play-draw').onclick = offerDraw;
  $('play-flip').onclick = () => { playing.orientation = other(playing.orientation); drawPlay(); };
  $('draw-yes').onclick = () => answerDraw(true);
  $('draw-no').onclick = () => answerDraw(false);
  $('play-review').onclick = reviewPlayed;
  for (const [id, delta] of [['play-first', -1e6], ['play-prev', -1], ['play-next', 1], ['play-last', 1e6]]) $(id).onclick = () => stepLive(delta);
  $('play-new').onclick = () => { playing = null; showPlay(); };
  $('play-again').onclick = () => { playing = null; showPlay(); if (lichess.session() && !seekAbort) startSeek(); }; // the form still holds the last game's settings
  for (const button of document.querySelectorAll('[data-seek-color]')) {
    button.onclick = () => {
      for (const b of document.querySelectorAll('[data-seek-color]')) b.setAttribute('aria-pressed', b === button);
    };
  }
  document.querySelector('[data-seek-color="random"]').setAttribute('aria-pressed', true);
  setInterval(tickClocks, 200);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && playing && !playing.over) resync(); });
}

let channelsAsked = false;

// Live on Lichess: playing games
export function showLive(param = '') {
  const [kind, id] = param.split('/');
  if (kind === 'watch' && id) { location.replace(`#watch/${id}`); return; } // links from before Watch had a page of its own
  open('play');
  if (kind === 'seek') { // from the Play menu: #live/seek/10+0/rated
    const [, time, how] = param.split('/');
    history.replaceState(null, '', '#live'); // reloading must not search again
    if (!lichess.session() || playing || seekAbort || !/^\d+\+\d+$/.test(time ?? '')) return;
    if ([...$('seek-time').options].some(option => option.value === time)) $('seek-time').value = time;
    $('seek-variant').value = 'standard';
    $('seek-rated').checked = how !== 'casual';
    startSeek();
  }
}

// Watch: Lichess TV, any game or player, and who is playing now
export function showWatch(param = '') {
  open('watch');
  if (param) watchTarget(param);
}

function open(name) {
  if (!channelsAsked) { channelsAsked = true; fillChannels(); } // only when somebody opens these pages
  if (name === 'watch') fillLobby();
  switchTab(name);
}

export function leaveLive() {
  stopWatching();
  // A game in progress keeps running in the background, so the player can come back to it
}

function switchTab(name) {
  tab = name;
  $('live-watch').hidden = name !== 'watch';
  $('live-play').hidden = name !== 'play';
  if (name === 'play') { stopWatching(); showPlay(); } else drawWatch();
}

function say(id, text, bad = false) {
  $(id).textContent = text;
  $(id).className = bad ? 'feedback bad' : 'feedback';
}

function setPlayer(side, text) { setName($(`live-${side}-name`), text); }

// Captured pieces and the material lead beside each name (not in crazyhouse, which has pockets, nor antichess)
function showCaptured(game, orientation, history) {
  const show = settings.showCaptured && game.board && !['crazyhouse', 'antichess'].includes(game.variant ?? 'standard');
  let notes = { w: '', b: '' };
  if (show) try { notes = capturedNotes(game, { history }); } catch { /* a position this cannot count */ }
  $('live-bottom-note').textContent = notes[orientation];
  $('live-top-note').textContent = notes[orientation === 'w' ? 'b' : 'w'];
}
const describe = player => player ? `${player.title ? `${player.title} ` : ''}${player.name ?? player.user?.name ?? player.id ?? 'Anonymous'}${player.rating ? ` (${player.rating}${player.provisional ? '?' : ''})` : ''}` : '';

function formatClock(ms) {
  if (ms == null) return '';
  const seconds = Math.max(0, ms) / 1000;
  return seconds < 20 ? seconds.toFixed(1) : `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

// ---------- watching ----------

async function fillChannels() {
  try {
    const channels = await lichess.tvChannels();
    const names = { best: 'Top rated', ultraBullet: 'UltraBullet', kingOfTheHill: 'King of the Hill', threeCheck: 'Three-check', racingKings: 'Racing Kings', chess960: 'Chess960' };
    const keys = ['best', ...Object.keys(channels).filter(key => key !== 'best')];
    $('tv-channel').replaceChildren(...keys.map(key => Object.assign(document.createElement('option'),
      { value: key, textContent: names[key] ?? key.charAt(0).toUpperCase() + key.slice(1) })));
  } catch {
    $('tv-channel').replaceChildren(Object.assign(document.createElement('option'), { value: 'best', textContent: 'Top rated' }));
  }
}

function stopWatching() {
  watching?.abort.abort();
  watching = null;
}

function newWatch(extra) {
  stopWatching();
  watching = { abort: new AbortController(), orientation: 'w', fen: null, clocks: null, lastMove: null, white: '', black: '', id: null, ...extra };
  return watching;
}

async function watchTv() {
  const channel = $('tv-channel').value;
  const current = newWatch({ source: 'tv' });
  drawWatch(); // clears the previous game
  say('watch-status', 'Connecting to Lichess TV…');
  try {
    for await (const line of await lichess.tvFeed(channel, current.abort.signal)) {
      if (watching !== current) return;
      if (line.t === 'featured') {
        const { d } = line;
        const players = Object.fromEntries(d.players.map(p => [p.color, p]));
        Object.assign(current, {
          id: d.id, orientation: d.orientation === 'black' ? 'b' : 'w', fen: d.fen, lastMove: null, clocks: null,
          white: describe(players.white?.user ? { ...players.white.user, rating: players.white.rating } : players.white),
          black: describe(players.black?.user ? { ...players.black.user, rating: players.black.rating } : players.black),
        });
        say('watch-status', 'Watching live. The game changes when it ends.');
      } else if (line.t === 'fen') {
        current.fen = line.d.fen;
        current.lastMove = line.d.lm;
        current.clocks = { w: line.d.wc * 1000, b: line.d.bc * 1000, at: performance.now() };
      }
      drawWatch();
    }
    if (watching === current) say('watch-status', 'The feed ended.');
  } catch (error) {
    if (error.name !== 'AbortError' && watching === current) say('watch-status', error.message, true);
  }
}

async function watchTarget(text) {
  const clean = text.trim();
  if (!clean) return;
  const current = newWatch({ source: 'game' });
  drawWatch();
  const { signal } = current.abort;
  say('watch-status', 'Looking for the game…');
  try {
    let id = lichess.gameIdFrom(clean);
    let feed;
    if (id) {
      try {
        feed = await lichess.watchGame(id, signal);
      } catch (error) {
        // Eight letters could also be somebody's name
        if (error.status !== 404 || /lichess\.org|\//.test(clean)) throw error;
        id = null;
      }
    }
    if (!id) {
      const user = await lichess.userStatus(clean);
      const found = /lichess\.org\/([A-Za-z0-9]{8})/.exec(user.playing ?? '');
      if (!found) return say('watch-status', `${user.username} is not playing right now.`, true);
      id = found[1];
      feed = await lichess.watchGame(id, signal);
    }
    current.id = id;
    for await (const line of feed) {
      if (watching !== current) return;
      if (line.players) { // the description of the game
        current.white = describe({ ...line.players.white?.user, rating: line.players.white?.rating });
        current.black = describe({ ...line.players.black?.user, rating: line.players.black?.rating });
        if (line.fen && !line.lm) current.fen = line.fen;
        if (line.status && line.status !== 'started') say('watch-status', `Game over: ${BOARD_STATUS[line.status] ?? line.status}.`);
      }
      if (line.fen) {
        current.fen = line.fen;
        current.lastMove = line.lm ?? current.lastMove;
        if (line.wc !== undefined) current.clocks = { w: line.wc * 1000, b: line.bc * 1000, at: performance.now() };
      }
      if (!line.players) say('watch-status', 'Watching live (Lichess shows ongoing games a few moves late).');
      drawWatch();
    }
    if (watching === current) say('watch-status', 'The game is over.');
  } catch (error) {
    if (error.name !== 'AbortError' && watching === current) say('watch-status', error.message, true);
  }
}

function drawWatch() {
  if (tab !== 'watch') return;
  if (!watching?.fen) {
    board.show({ game: new Chess(), orientation: 'w', movable: null, lastMove: null });
    setPlayer('top', 'Black'); setPlayer('bottom', 'White');
    $('live-top-clock').textContent = $('live-bottom-clock').textContent = '';
    for (const side of ['top', 'bottom']) $(`live-${side}-pocket`).hidden = true;
    $('watch-actions').hidden = true;
    return;
  }
  const { fen, orientation, lastMove } = watching;
  const game = gameFromFen(fen);
  // A drop ("P@e4") marks just the square it landed on
  const marked = !lastMove ? null : lastMove[1] === '@' ? { from: lastMove.slice(2), to: lastMove.slice(2) } :
    { from: lastMove.slice(0, 2), to: lastMove.slice(2, 4) };
  board.show({ game, orientation, movable: null, lastMove: marked });
  setPlayer('bottom', orientation === 'w' ? watching.white : watching.black);
  setPlayer('top', orientation === 'w' ? watching.black : watching.white);
  showCaptured(game, orientation);
  for (const side of ['top', 'bottom']) {
    const color = (side === 'bottom') === (orientation === 'w') ? 'w' : 'b';
    const holder = $(`live-${side}-pocket`);
    const pockets = !!game.pocket && Object.values(game.pocket(color)).some(Boolean);
    holder.hidden = !pockets;
    if (pockets) fillPocket(holder, game, color, { selected: null, usable: false });
    if (game.checks && fen.includes('+')) $(`live-${side}-note`).textContent = `checks ${game.checks(color)}/3`;
  }
  $('watch-actions').hidden = !watching.id;
  $('watch-open').href = `${lichess.host()}/${watching.id}`;
  tickClocks();
}

async function reviewWatched() {
  if (!watching?.id) return;
  const id = watching.id;
  say('watch-status', 'Fetching the moves…');
  try {
    const game = await lichess.exportGame(id);
    if (!game.variant) return say('watch-status', `${game.variantName} games cannot be reviewed here yet.`, true);
    pending.review = { ...game, source: 'Lichess' };
    location.hash = '#review';
  } catch (error) {
    say('watch-status', error.message, true);
  }
}

// The lobby: Lichess does not let other sites see its list of open challenges, so this shows what
// can be seen: the best players of each time control, and the game each of them is playing now.
const LOBBY_PERFS = [['bullet', 'Bullet'], ['blitz', 'Blitz'], ['rapid', 'Rapid'], ['classical', 'Classical']];
let lobbyAsked = 0;

async function fillLobby() {
  const asked = ++lobbyAsked;
  const list = $('lobby-list');
  $('lobby-note').textContent = 'Looking for games…';
  list.replaceChildren();
  try {
    const tops = await Promise.all(LOBBY_PERFS.map(([perf]) => lichess.topPlayers(perf)));
    const byId = new Map();
    tops.forEach((users, index) => users.forEach(user => {
      const entry = byId.get(user.id) ?? { user, perfs: [] };
      entry.perfs.push(`${LOBBY_PERFS[index][1]} ${user.perfs?.[LOBBY_PERFS[index][0]]?.rating ?? ''}`.trim());
      byId.set(user.id, entry);
    }));
    const status = await lichess.playersPlaying([...byId.keys()]);
    if (asked !== lobbyAsked) return;
    const rows = status.filter(entry => entry.playingId).map(entry => ({ ...byId.get(entry.id), game: entry.playingId }));
    $('lobby-note').textContent = rows.length ? 'Top players in a game right now. Click one to watch.' :
      'None of the top players is in a game at the moment. Try again in a minute, or pick a TV channel.';
    list.replaceChildren(...rows.map(({ user, perfs, game }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.innerHTML = '<b></b><small></small>';
      setName(button.children[0], titled(user.title, user.username));
      button.children[1].textContent = perfs.join(' · ');
      button.onclick = () => watchTarget(game);
      return button;
    }));
  } catch (error) {
    if (asked === lobbyAsked) $('lobby-note').textContent = `Could not load the list: ${error.message}`;
  }
}

// ---------- playing ----------

function showPlay() {
  const signedIn = lichess.session();
  $('play-signed-out').hidden = !!signedIn;
  $('play-signed-in').hidden = !signedIn;
  const inGame = playing && !playing.unsupported;
  $('play-idle').hidden = !signedIn || !!playing || !!seekAbort;
  $('play-seeking').hidden = !seekAbort;
  $('play-game').hidden = !playing;
  if (signedIn) {
    $('lichess-name').textContent = signedIn.username ?? 'your account';
    if (!eventAbort) listenForGames();
  }
  if (!playing) {
    board.show({ game: new Chess(), orientation: 'w', movable: null, lastMove: null });
    setPlayer('top', 'Opponent'); setPlayer('bottom', signedIn?.username ?? 'You');
    $('live-top-clock').textContent = $('live-bottom-clock').textContent = '';
    for (const side of ['top', 'bottom']) { $(`live-${side}-pocket`).hidden = true; $(`live-${side}-note`).textContent = ''; }
    $('watch-actions').hidden = true;
  } else if (inGame) {
    $('play-status').textContent = playing.game ? $('play-status').textContent : 'Waiting for the game…';
    drawPlay();
  }
}

function stopEvents() {
  eventAbort?.abort();
  eventAbort = null;
  seekAbort?.abort();
  seekAbort = null;
}

// Lichess tells us when a game starts (also for games already under way)
async function listenForGames() {
  const abort = new AbortController();
  eventAbort = abort;
  try {
    for await (const event of await lichess.events(abort.signal)) {
      // Lichess reports every game you have under way, including ones outside apps may
      // not play (bullet, blitz, correspondence started on lichess.org): leave those be
      if (event.type === 'gameStart' && !playing && event.game.compat?.board !== false && !refused.has(event.game.gameId)) {
        seekAbort?.abort();
        seekAbort = null;
        openGame(event.game.gameId);
      }
    }
  } catch (error) {
    if (error.name !== 'AbortError') say('play-message', error.message, true);
  }
  if (eventAbort === abort) {
    eventAbort = null;
    if (lichess.session() && !abort.signal.aborted) setTimeout(() => { if (!eventAbort && tab === 'play') showPlay(); }, 3000);
  }
}

async function startSeek(again = null) {
  const [time, increment] = again ? [again.time, again.increment] : $('seek-time').value.split('+').map(Number);
  const color = again?.color ?? document.querySelector('[data-seek-color][aria-pressed="true"]')?.dataset.seekColor ?? 'random';
  const abort = new AbortController();
  seekAbort = abort;
  say('play-message', '');
  showPlay();
  try {
    const request = { variant: again?.variant ?? $('seek-variant').value, time, increment, rated: again ? again.rated : $('seek-rated').checked, color };
    lastSeek = request;
    await lichess.seek(request, abort.signal);
  } catch (error) {
    if (error.name !== 'AbortError') say('play-message', error.message, true);
  }
  if (seekAbort === abort) seekAbort = null;
  // When an opponent is found the game usually arrives a moment later
  setTimeout(() => { if (!playing && !seekAbort) showPlay(); }, 800);
}

function cancelSeek() {
  seekAbort?.abort();
  seekAbort = null;
  showPlay();
}

// Builds the local copy of a game from the moves Lichess reports
function makeGame(variant, startFen) {
  if (variant === 'standard') return startFen ? new Chess(startFen) : new Chess();
  return new VariantGame(variant);
}

function applyUci(game, uci) {
  if (uci[1] === '@') return game.move({ from: `@${uci[0].toLowerCase()}`, to: uci.slice(2) });
  const fixed = plainCastling(uci, game.get(uci.slice(0, 2)), game.get(uci.slice(2, 4)));
  return game.move({ from: fixed.slice(0, 2), to: fixed.slice(2, 4), promotion: fixed[4] });
}

const refused = new Set(); // games Lichess would not let us play

// Gives up on a game, saying why, and returns to the lobby
function drop(live, reason) {
  refused.add(live.id);
  if (playing !== live) return;
  playing = null;
  showPlay();
  say('play-message', reason, true);
}

async function openGame(id) {
  const abort = new AbortController();
  const live = { id, abort, over: false, ucis: [], orientation: 'w', clocks: null, started: false };
  playing = live;
  showPlay();
  let retry = 0;
  while (!live.over && playing === live && !abort.signal.aborted) {
    let reason = 'Lichess closed the connection.';
    try {
      for await (const line of await lichess.boardGame(id, abort.signal)) {
        retry = 0;
        if (playing !== live) return;
        if (line.type === 'gameFull') start(live, line);
        else if (line.type === 'gameState') update(live, line);
        else if (line.type === 'opponentGone') say('play-message', line.gone ? 'Your opponent has left the game.' : '');
      }
    } catch (error) {
      if (error.name === 'AbortError') return;
      // a refusal will not change by asking again (429 is only "slow down")
      if (error.status >= 400 && error.status < 500 && error.status !== 429) {
        drop(live, `Lichess would not open this game: ${error.message}`);
        return;
      }
      console.warn('Lichess game stream:', error);
      reason = error.message;
    }
    if (live.over || playing !== live) return;
    say('play-message', `Connection lost (${reason}) Reconnecting…`, true);
    await new Promise(done => setTimeout(done, Math.min(8000, 1000 * ++retry)));
  }
}

function start(live, full) {
  const variant = lichess.ourVariant(full.variant.key);
  const me = lichess.session()?.username?.toLowerCase();
  live.color = full.white.id === me || full.white.name?.toLowerCase() === me ? 'w' : 'b';
  live.orientation = live.color;
  live.white = describe(full.white);
  live.black = describe(full.black);
  live.rated = full.rated;
  live.speed = full.speed;
  live.variantName = full.variant.name;
  if (!variant || (full.initialFen !== 'startpos' && variant !== 'standard')) {
    live.unsupported = true;
    live.over = true;
    say('play-message', `This game uses ${full.variant.name}, which cannot be played here. Continue it on lichess.org.`, true);
    $('play-open').href = `${lichess.host()}/${live.id}`;
    showPlay();
    drawPlay();
    return;
  }
  live.variant = variant;
  live.startFen = full.initialFen === 'startpos' ? null : full.initialFen;
  say('play-message', '');
  update(live, full.state);
  $('play-open').href = `${lichess.host()}/${live.id}`;
}

// A new state from Lichess: adopt its moves, clocks and any offers
function update(live, state) {
  const moves = state.moves.split(' ').filter(Boolean);
  const before = live.ucis.length;
  if (!live.game || moves.slice(0, live.ucis.length).join() !== live.ucis.join()) {
    live.game = makeGame(live.variant, live.startFen);
    live.ucis = [];
  }
  try {
    for (const uci of moves.slice(live.ucis.length)) {
      applyUci(live.game, uci);
      live.ucis.push(uci);
    }
  } catch {
    say('play-message', 'A move from Lichess could not be understood. Please continue on lichess.org.', true);
  }
  live.clocks = { w: state.wtime, b: state.btime, at: performance.now() };
  live.theirDraw = live.color === 'w' ? state.bdraw : state.wdraw;
  live.started = live.ucis.length >= 2;
  live.over = !['created', 'started'].includes(state.status);
  if (live.over) {
    live.result = state;
    sound('end');
    showLiveResult(live);
  } else if (live.ucis.length > before && live.game.turn() === live.color) {
    sound('move');
    notifyTurn('Your move');
  }
  showPlay();
  drawPlay();
}

// The box at the end of a game: result, rating change (Lichess reports it a moment after the game), rematch
async function showLiveResult(live) {
  if (live.boxShown || live.unsupported || !live.started) return; // aborted games have no result to show
  live.boxShown = true;
  const state = live.result;
  const winner = state.winner === 'white' ? 'w' : state.winner === 'black' ? 'b' : null;
  const outcome = winner ? (winner === live.color ? 'win' : 'lose') : 'draw';
  if (outcome === 'win') celebrate();
  let change = null, rating = null;
  if (live.rated) {
    for (let attempt = 0; attempt < 4 && change === null; attempt++) {
      await new Promise(done => setTimeout(done, attempt ? 1500 : 800));
      try {
        const info = await lichess.gameInfo(live.id);
        const me = info.players?.[live.color === 'w' ? 'white' : 'black'];
        if (me?.ratingDiff !== undefined) { change = me.ratingDiff; rating = me.rating + me.ratingDiff; }
      } catch { break; }
    }
  }
  if (playing !== live) return; // the player has moved on
  showResult({
    outcome, detail: BOARD_STATUS[state.status] ?? state.status, change, rating, label: live.speed,
    onRematch: lastSeek ? () => { playing = null; showPlay(); startSeek(lastSeek); } : null,
    onNew: () => { playing = null; location.hash = '#play'; },
  });
}

function drawPlay() {
  if (!playing || tab !== 'play') return;
  const live = playing;
  if (!live.game && !live.unsupported) return; // still waiting for the game itself
  setPlayer('bottom', live.orientation === 'w' ? live.white : live.black);
  setPlayer('top', live.orientation === 'w' ? live.black : live.white);
  if (live.unsupported) {
    board.show({ game: new Chess(), orientation: live.orientation, movable: null, lastMove: null });
    $('play-game').hidden = false;
    $('play-controls').hidden = true;
    $('play-over').hidden = false;
    $('play-review').hidden = true;
    $('play-result').textContent = 'Not supported here';
    $('play-open').hidden = false;
    return;
  }
  const { game } = live;
  const moves = game.history({ verbose: true });
  const last = moves.at(-1);
  const myTurn = !live.over && game.turn() === live.color;
  if (live.premove && (live.over || myTurn)) { // the opponent has moved: play the premove if it still works
    const wanted = live.premove;
    live.premove = null;
    const works = !live.over && game.moves({ verbose: true }).some(m => m.from === wanted.from && m.to === wanted.to && (m.promotion || '') === (wanted.promotion || ''));
    if (works) { humanMove(wanted); return; }
  }
  // Stepping back through the game: you only look, you cannot move from an earlier position
  const total = live.ucis.length;
  const viewing = live.viewPly != null && live.viewPly < total;
  let shown = game, shownMoves = moves;
  if (viewing) {
    shown = makeGame(live.variant, live.startFen);
    for (const uci of live.ucis.slice(0, live.viewPly)) applyUci(shown, uci);
    shownMoves = moves.slice(0, live.viewPly);
  }
  const lastShown = shownMoves.at(-1);
  board.show({
    game: shown, orientation: live.orientation, movable: myTurn && !viewing ? live.color : null,
    lastMove: lastShown ? { from: lastShown.from, to: lastShown.to } : null, alwaysAsk: live.variant === 'antichess',
    premove: !live.over && !viewing && live.variant === 'standard' ? live.color : null, premoveSet: live.premove ?? null,
  });
  showCaptured(shown, live.orientation, shownMoves);
  if (live.variant === 'threecheck') for (const side of ['top', 'bottom']) {
    const color = (side === 'bottom') === (live.orientation === 'w') ? 'w' : 'b';
    $(`live-${side}-note`).textContent = `checks ${shown.checks(color)}/3  ${$(`live-${side}-note`).textContent}`.trim();
  }
  for (const id of ['play-first', 'play-prev']) $(id).disabled = (live.viewPly ?? total) === 0;
  for (const id of ['play-next', 'play-last']) $(id).disabled = !viewing;
  $('play-controls').hidden = live.over;
  $('play-over').hidden = !live.over;
  $('play-open').hidden = false;
  $('draw-offer').hidden = !live.theirDraw || live.over;
  $('play-resign').textContent = live.started ? 'Resign' : 'Abort';
  $('play-draw').disabled = !live.started;
  $('play-status').textContent = live.over ? '' :
    viewing ? `Move ${live.viewPly} of ${total} · press End to return` :
    `${live.rated ? 'Rated' : 'Casual'} ${live.speed} · ${live.variantName} · ` + (myTurn ? 'your move' : "opponent's move");
  if (live.over) {
    const state = live.result;
    const winner = state.winner === 'white' ? 'w' : state.winner === 'black' ? 'b' : null;
    const text = winner ? (winner === live.color ? 'You win' : 'You lose') : 'Draw';
    $('play-result').textContent = `${text} · ${BOARD_STATUS[state.status] ?? state.status}`;
    $('play-review').hidden = moves.length < 2;
  }
  $('play-moves').replaceChildren(...game.history().flatMap((san, i) => {
    const cells = [];
    if (i % 2 === 0) cells.push(Object.assign(document.createElement('span'), { textContent: `${i / 2 + 1}.` }));
    const cell = Object.assign(document.createElement('span'), { textContent: san, className: `ply${i + 1 === (live.viewPly ?? total) ? ' current' : ''}` });
    cell.onclick = () => { live.viewPly = i + 1 === total ? null : i + 1; drawPlay(); };
    cells.push(cell);
    return cells;
  }));
  if (viewing) $('play-moves').querySelector('.current')?.scrollIntoView({ block: 'nearest' });
  else $('play-moves').scrollTop = $('play-moves').scrollHeight;
  showPockets(board.selected);
  tickClocks();
}

// Clocks run down on this side between messages from Lichess
function tickClocks() {
  const set = (clocks, turn, running, orientation) => {
    for (const side of ['top', 'bottom']) {
      const color = (side === 'bottom') === (orientation === 'w') ? 'w' : 'b';
      const element = $(`live-${side}-clock`);
      if (!clocks) { element.textContent = ''; continue; }
      const used = running && turn === color ? performance.now() - clocks.at : 0;
      const left = clocks[color] - used;
      element.textContent = formatClock(left);
      element.classList.toggle('active', running && turn === color);
      element.classList.toggle('low', left < 20000);
    }
  };
  if (tab === 'play' && playing?.clocks && playing.game) {
    set(playing.clocks, playing.game.turn(), !playing.over && playing.started, playing.orientation);
  } else if (tab === 'watch' && watching?.clocks && watching.fen) {
    set(watching.clocks, watching.fen.split(' ')[1], true, watching.orientation);
  }
}

function showPockets(selected) {
  const live = tab === 'play' ? playing : null;
  for (const side of ['top', 'bottom']) {
    const holder = $(`live-${side}-pocket`);
    const drops = live?.variant === 'crazyhouse' && live.game;
    holder.hidden = !drops;
    if (!drops) continue;
    const color = (side === 'bottom') === (live.orientation === 'w') ? 'w' : 'b';
    fillPocket(holder, live.game, color, {
      selected, usable: !live.over && live.color === color && live.game.turn() === color,
      press: (type, piece, event) => board.pressPocket(type, piece, event),
      key: type => board.selectPocket(type),
    });
  }
}

async function humanMove(move) {
  const live = playing;
  if (!live || live.over || tab !== 'play') return;
  let made;
  try {
    made = live.game.move(move);
  } catch {
    return;
  }
  const uci = made.lan;
  live.ucis.push(uci);
  live.started = live.ucis.length >= 2;
  live.clocks = { ...live.clocks, at: performance.now() };
  sound(made.captured ? 'capture' : 'move');
  drawPlay();
  try {
    await lichess.sendMove(live.id, uci);
  } catch (error) {
    say('play-message', `Lichess did not accept that move: ${error.message}`, true);
    resync();
  }
}

// If the local game and Lichess disagree, start again from what Lichess says
function resync() {
  const live = playing;
  if (!live) return;
  live.abort.abort();
  playing = null;
  openGame(live.id);
}

async function resign() {
  const live = playing;
  if (!live || live.over) return;
  if (live.started && settings.confirmResign && !confirm('Resign this game?')) return;
  try {
    await (live.started ? lichess.resign(live.id) : lichess.abort(live.id));
  } catch (error) {
    say('play-message', error.message, true);
  }
}

async function offerDraw() {
  try {
    await lichess.answerDraw(playing.id, true);
    say('play-message', 'Draw offered.');
  } catch (error) {
    say('play-message', error.message, true);
  }
}

async function answerDraw(yes) {
  try {
    await lichess.answerDraw(playing.id, yes);
  } catch (error) {
    say('play-message', error.message, true);
  }
}

function reviewPlayed() {
  const live = playing;
  const state = live?.result;
  if (!state) return; // only a finished game can be reviewed: no engine help during play
  const result = state.winner === 'white' ? '1-0' : state.winner === 'black' ? '0-1' : '1/2-1/2';
  pending.review = {
    variant: live.variant, startFen: live.startFen, ucis: live.ucis, result, source: 'Lichess',
    headers: { White: live.white.replace(/ \(\d+\??\)$/, ''), Black: live.black.replace(/ \(\d+\??\)$/, ''), Event: 'Lichess game', Site: `${lichess.host()}/${live.id}` },
  };
  location.hash = '#review';
}

// Step through the game being played (looking only: moves cannot be made from an earlier position)
function stepLive(delta) {
  const live = playing;
  if (!live?.ucis) return;
  const total = live.ucis.length;
  const now = Math.max(0, Math.min(total, (live.viewPly ?? total) + delta));
  live.viewPly = now === total ? null : now;
  drawPlay();
}

export function liveKey(key) {
  if (tab === 'play' && playing) {
    if (key === 'arrowleft') return stepLive(-1);
    if (key === 'arrowright') return stepLive(1);
    if (key === 'home') return stepLive(-1e6);
    if (key === 'end') return stepLive(1e6);
  }
  if (key === 'f' && (watching || playing)) {
    const current = tab === 'play' ? playing : watching;
    if (current) { current.orientation = other(current.orientation); tab === 'play' ? drawPlay() : drawWatch(); }
  }
}

// For tests: the game being played
export const currentLive = () => playing;
