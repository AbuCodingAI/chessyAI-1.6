// The Play page: setting up a game, the clocks, the opponent and the result.
import { Chess } from '/vendor/chess.js';
import { Board } from './board.js';
import { fillPocket } from './pockets.js';
import { BOTS, botById, adapt } from './bots.js';
import * as engine from './engine.js';
import { VariantGame, VARIANTS } from './variants/rules.js';
import { enraged, taunt } from './chocker.js';
import { buildPgn } from './pgn.js';
import { copyText, notifyTurn, toggleMode } from './modes.js';
import * as tablebase from './tablebase.js';
import { celebrate, showResult } from './result.js';
import { stats, profile, settings, save, sound, checkAchievements, addHistory, pending, resume, remembered } from './store.js';

const $ = id => document.getElementById(id);
// seconds, increment, rating the game counts towards
const TIMES = {
  bullet1: [60, 0, 'bulletRating'], bullet2: [120, 1, 'bulletRating'],
  blitz3: [180, 0, 'blitzRating'], blitz5: [300, 0, 'blitzRating'],
  rapid10: [600, 0, 'rapidRating'], rapid15: [900, 10, 'rapidRating'],
  classical30: [1800, 0, 'rapidRating'], unlimited: [0, 0, null],
};
const VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const ROASTS = [
  'That was MY plan all along! You must be cheating!', "My mouse slipped. That doesn't count.",
  "I let you take that piece. I'm just testing you.", 'Lag. Definitely lag.',
  "I'm playing 4D chess. You're playing checkers.", 'That was a sacrifice. A BRILLIANT sacrifice!',
  'How did you see that? DEFINITELY using an engine!', 'My cat walked on the keyboard.',
  "I'm actually winning. The evaluation is wrong.", 'This is exactly where I want to be. Trust the process.',
];
const pick = list => list[Math.floor(Math.random() * list.length)];
const other = color => color === 'w' ? 'b' : 'w';

let board;
let match = null;
let timer = null;
const choice = { variant: 'standard', opponent: 'easy', color: 'w', time: 'rapid10', odds: 'none' };

// The usual start with one of Chessy's pieces taken off, for a handicap game. Chessy has the colour you do not play.
const ODDS = { pawn: ['f2', 'f7'], knight: ['b1', 'b8'], bishop: ['f1', 'f8'], rook: ['a1', 'a8'], queen: ['d1', 'd8'] };
export function oddsFen(odds, chessyColor) {
  const game = new Chess();
  const square = ODDS[odds]?.[chessyColor === 'w' ? 0 : 1];
  if (!square) return null;
  game.remove(square);
  // chess.js drops castling rights for a rook that is no longer there
  return game.fen().replace(/ 0 1$/, ' 0 1');
}
const LOCAL = { id: 'local', name: 'Two players', icon: '👥', blurb: 'Share this device.' };
const newGame = (variant, fen) => variant === 'standard' ? (fen ? new Chess(fen) : new Chess()) : new VariantGame(variant);
// The levels on the slider, weakest first; every other opponent has its own button
const LEVELS = [['noob', 'Noob'], ['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard'], ['max', 'Impossible']];
const VARIANT_LEVELS = [['v-easy', 'Easy'], ['v-medium', 'Medium'], ['v-hard', 'Hard']];
const levelsFor = variant => variant === 'standard' ? LEVELS : VARIANT_LEVELS;
const isLevel = id => [...LEVELS, ...VARIANT_LEVELS].some(([level]) => level === id);
// Which opponents each game offers
const offers = (bot, variant) => bot.id === 'local' || bot.id === 'randy' ||
  (variant === 'standard' ? !bot.variant : !!bot.variant);

export function initPlay() {
  board = new Board($('play-board'), humanMove, showPockets);
  board.onPremove = move => { if (match && !match.over && match.thinking) { match.premove = move; update(); } };
  // Beginner is not on the slider, but stays for Mystery and for games already begun
  for (const bot of [LOCAL, ...BOTS].filter(b => !isLevel(b.id) && b.id !== 'beginner')) {
    const button = document.createElement('button');
    button.className = 'bot';
    button.dataset.bot = bot.id;
    button.innerHTML = '<span></span><strong></strong><small></small>';
    button.children[0].textContent = bot.icon;
    button.children[1].textContent = bot.name;
    button.children[2].textContent = bot.rating ? `≈${bot.rating}` : '';
    button.onclick = () => { choice.opponent = bot.id; showChoice(); };
    $(bot.fun ? 'fun-bots' : 'bots').append(button);
  }
  const slide = () => {
    choice.opponent = levelsFor(choice.variant)[Number($('level').value)][0];
    showChoice();
  };
  $('level').oninput = slide;
  $('level').onclick = slide; // a click on the thumb chooses the level it already shows
  for (const button of document.querySelectorAll('[data-variant]')) {
    button.onclick = () => {
      choice.variant = button.dataset.variant;
      const current = [LOCAL, ...BOTS].find(bot => bot.id === choice.opponent);
      if (!offers(current, choice.variant)) choice.opponent = choice.variant === 'standard' ? 'easy' : 'v-easy';
      showChoice();
      preview();
    };
  }
  for (const button of document.querySelectorAll('[data-color]')) {
    button.onclick = () => { choice.color = button.dataset.color; showChoice(); };
  }
  $('time').onchange = () => { choice.time = $('time').value; showChoice(); };
  $('odds').onchange = () => { choice.odds = $('odds').value; showChoice(); };
  $('start').onclick = () => start();
  $('undo').onclick = undo;
  $('resign').onclick = resign;
  $('flip').onclick = () => { match.orientation = other(match.orientation); update(); };
  $('leave').onclick = leave;
  $('rematch').onclick = () => start();
  $('fullscreen').onclick = () => document.fullscreenElement ?
    document.exitFullscreen() : $('game').requestFullscreen?.();
  $('theatre').onclick = () => toggleMode('theatreMode');
  $('focus').onclick = () => toggleMode('focusMode');
  $('review-game').onclick = reviewGame;
  $('copy-pgn').onclick = async () => {
    $('copy-pgn').textContent = (await copyText(pgn())) ? 'Copied!' : 'Could not copy';
    setTimeout(() => { $('copy-pgn').textContent = 'Copy PGN'; }, 1500);
  };
  $('copy-fen').onclick = async () => {
    const fen = match?.game.fen?.();
    $('copy-fen').textContent = fen && (await copyText(fen)) ? 'Copied!' : 'Could not copy';
    setTimeout(() => { $('copy-fen').textContent = 'Copy FEN'; }, 1500);
  };
  for (const [id, delta] of [['game-first', -1e6], ['game-prev', -1], ['game-next', 1], ['game-last', 1e6]]) $(id).onclick = () => match && step(delta);
  $('resume-go').onclick = resumeGame;
  $('resume-drop').onclick = () => { resume.clear(); $('resume').hidden = true; };

  // Things remembered from last time
  const last = remembered.load();
  if (last.variant === 'standard' || last.variant in VARIANTS) choice.variant = last.variant;
  if (['w', 'b', 'random'].includes(last.color)) choice.color = last.color;
  if (last.time in TIMES) choice.time = last.time;
  const wanted = [LOCAL, ...BOTS].find(bot => bot.id === (last.opponent === 'beginner' ? 'easy' : last.opponent));
  choice.opponent = wanted && offers(wanted, choice.variant) ? wanted.id : choice.variant === 'standard' ? 'easy' : 'v-easy';
  showChoice();
  preview();
  offerResume();
}

// The slider and the names under it; faded while another opponent is chosen
let shownLevels = null;
function showLevels() {
  const levels = levelsFor(choice.variant), slider = $('level'), names = $('level-names');
  if (shownLevels !== levels) {
    shownLevels = levels;
    slider.max = levels.length - 1;
    slider.value = 1;
    names.replaceChildren(...levels.map(([id, name]) => {
      const button = Object.assign(document.createElement('button'), { type: 'button', className: 'level-name', textContent: name });
      button.dataset.level = id;
      button.onclick = () => { choice.opponent = id; showChoice(); };
      return button;
    }));
  }
  const at = levels.findIndex(([id]) => id === choice.opponent);
  if (at >= 0) slider.value = at;
  $('levels').classList.toggle('off', at < 0);
  slider.setAttribute('aria-valuetext', levels[Number(slider.value)][1]);
  for (const button of names.children) button.setAttribute('aria-pressed', String(button.dataset.level === choice.opponent));
}

function showChoice() {
  const standard = choice.variant === 'standard';
  showLevels();
  for (const b of document.querySelectorAll('.bot')) {
    b.setAttribute('aria-pressed', b.dataset.bot === choice.opponent);
    b.hidden = !offers([LOCAL, ...BOTS].find(bot => bot.id === b.dataset.bot), choice.variant);
  }
  for (const b of document.querySelectorAll('[data-variant]')) b.setAttribute('aria-pressed', b.dataset.variant === choice.variant);
  for (const b of document.querySelectorAll('[data-color]')) b.setAttribute('aria-pressed', b.dataset.color === choice.color);
  // A handicap needs an opponent to give it to, and ordinary chess
  $('odds-field').hidden = !(choice.variant === 'standard' && choice.opponent !== LOCAL.id);
  $('odds').value = choice.odds;
  // Randy joins the main list when it is the only extra opponent
  const randy = document.querySelector('[data-bot="randy"]');
  if (standard) $('fun-bots').prepend(randy);
  else $('bots').append(randy);
  $('fun').hidden = !standard;
  if (standard && botById(choice.opponent)?.fun) $('fun').open = true;
  $('variant-rules').textContent = standard ? '' : VARIANTS[choice.variant];
  $('variant-rules').hidden = standard;
  $('time').value = choice.time;
  const adaptive = document.querySelector('[data-bot="adaptive"] small');
  if (adaptive) adaptive.textContent = `≈${botById('adaptive').rating}`;
  const bot = botById(choice.opponent);
  const level = levelsFor(choice.variant).find(([id]) => id === choice.opponent);
  const title = level && bot?.rating ? `${bot.id === 'max' ? 'Chessy 1.6 ' : ''}≈${bot.rating}. ` : '';
  $('bot-blurb').textContent = bot ? title + bot.blurb + (bot.rating ? ' Rated games.' : '') : 'Pass the device between moves.';
  $('color-field').hidden = !bot;
  remembered.save(choice);
}

// An idle board behind the setup panel
function preview() {
  board.show({ game: new Chess(), orientation: 'w', movable: null, lastMove: null });
  $('game').classList.remove('rage', 'pockets');
  for (const side of ['top', 'bottom']) {
    $(`${side}-pocket`).hidden = true;
    $(`${side}-name`).textContent = side === 'top' ? 'Opponent' : profile.username;
    $(`${side}-captured`).textContent = '';
    $(`${side}-clock`).textContent = '';
  }
}

function start() {
  engine.stop();
  clearInterval(timer);
  resume.clear();
  const bot = botById(choice.opponent);
  const { variant } = choice;
  const human = !bot ? 'w' : choice.color === 'random' ? pick(['w', 'b']) : choice.color;
  const [seconds, increment, category] = TIMES[choice.time];
  const startFen = bot && variant === 'standard' && choice.odds !== 'none' ? oddsFen(choice.odds, other(human)) : null;
  begin({
    game: newGame(variant, startFen), variant, bot, human, orientation: human, increment, category, startFen,
    // Mystery picks its real strength once per game
    plays: bot?.id === 'mystery' ? pick(['noob', 'beginner', 'easy', 'medium', 'hard']) : bot?.id,
    clocks: seconds ? { w: seconds, b: seconds } : null,
    tookBack: !!startFen, // a handicap game is not rated
  });
}

// Shows a game that is ready to play (new, or restored)
function begin(fields) {
  match = { tick: performance.now(), over: null, thinking: false, fresh: true, viewPly: null, ...fields };
  $('setup').hidden = true;
  $('match').hidden = false;
  $('result').hidden = true;
  $('resume').hidden = true;
  $('chat').replaceChildren();
  if (match.clocks) timer = setInterval(tick, 200);
  update();
  if (match.bot && match.game.turn() !== match.human && !match.over) botTurn();
}

function leave() {
  if (match && !match.over && match.game.history().length > 1 && !confirm('Abandon this game?')) return;
  engine.stop();
  clearInterval(timer);
  resume.clear();
  match = null;
  $('setup').hidden = false;
  $('match').hidden = true;
  preview();
}

// ---------- a game left unfinished ----------

function saveResume() {
  if (!match || match.over || !match.game.history().length) return;
  resume.save({
    variant: match.variant, bot: match.bot?.id ?? null, plays: match.plays, human: match.human,
    orientation: match.orientation, increment: match.increment, category: match.category,
    clocks: match.clocks, tookBack: match.tookBack, startFen: match.startFen ?? null, moves: match.game.history({ verbose: true }).map(m => m.lan),
  });
}

function offerResume() {
  const saved = resume.load();
  if (!saved?.moves?.length) return;
  const bot = botById(saved.bot);
  $('resume-text').textContent = `${bot ? `Game against ${bot.name}` : 'Two-player game'} · ${saved.moves.length} moves played`;
  $('resume').hidden = false;
}

function resumeGame() {
  const saved = resume.load();
  const bot = botById(saved?.bot);
  if (!saved || (saved.bot && !bot)) { resume.clear(); $('resume').hidden = true; return; }
  try {
    const game = newGame(saved.variant, saved.startFen);
    for (const uci of saved.moves) playUci(game, uci);
    choice.variant = saved.variant;
    begin({
      game, variant: saved.variant, bot, human: saved.human, orientation: saved.orientation, increment: saved.increment,
      category: saved.category, plays: saved.plays, clocks: saved.clocks, tookBack: saved.tookBack, startFen: saved.startFen ?? null,
    });
  } catch {
    resume.clear();
    $('resume').hidden = true;
  }
}

function playUci(game, uci) {
  if (uci[1] === '@') return game.move({ from: `@${uci[0].toLowerCase()}`, to: uci.slice(2) });
  return game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
}

// ---------- playing ----------

function humanMove(move) {
  if (!match || match.over) return;
  play(move);
  if (!match.over && match.bot) botTurn();
}

function play(move) {
  const { game } = match;
  settleClock();
  const mover = game.turn();
  const calm = isChocker() && !enraged(game, other(match.human));
  const made = game.move(move);
  match.viewPly = null;
  if (match.clocks && game.history().length > 1) match.clocks[mover] += match.increment;
  sound(game.isCheck() ? 'check' : made.captured ? 'capture' : 'move');
  if (calm && mover === match.human && enraged(game, other(match.human))) say(taunt('rage'));
  if (settings.autoFlip && !match.bot) match.orientation = game.turn();
  const end = outcome(game);
  if (end) finish(end.winner, end.reason);
  else if (match.clocks && match.clocks[game.turn()] <= 0) finish(mover, 'time');
  else saveResume();
  update();
  return made;
}

const isChocker = () => match.bot?.id === 'chocker';

// null while the game goes on, otherwise { winner: 'w' | 'b' | null, reason }
function outcome(game) {
  if (game.outcome) return game.outcome(); // the variants
  if (game.isCheckmate()) return { winner: other(game.turn()), reason: 'checkmate' };
  if (game.isStalemate()) return { winner: null, reason: 'stalemate' };
  if (game.isInsufficientMaterial()) return { winner: null, reason: 'not enough material' };
  if (game.isThreefoldRepetition()) return { winner: null, reason: 'threefold repetition' };
  if (game.isDraw()) return { winner: null, reason: 'the fifty-move rule' };
  return null;
}

// The player moved ahead of the reply: make that move now, if it still works
function runPremove(current) {
  const wanted = current.premove;
  current.premove = null;
  if (!wanted || current.over || match !== current) return;
  const works = current.game.moves({ verbose: true }).some(m => m.from === wanted.from && m.to === wanted.to && (m.promotion || '') === (wanted.promotion || ''));
  if (works) humanMove(wanted); else update();
}

async function botTurn() {
  const current = match;
  current.thinking = true;
  update();
  const moves = current.game.history({ verbose: true }).map(m => m.lan);
  const started = performance.now();
  let reply;
  try {
    // The full-strength bot plays endgames of 7 pieces or fewer perfectly, from the tablebase
    if (current.plays === 'max' && current.variant === 'standard' && !current.fenStart) {
      const fen = current.game.fen();
      // 8 pieces: a capture into a won ending of 7 beats anything the search can see
      const best = tablebase.pieceCount(fen) === 8 ? await tablebase.winningCapture(fen, { timeout: 2500 }) : await tablebase.bestMove(fen, { timeout: 2500 });
      if (best && current.game.moves({ verbose: true }).some(m => m.from + m.to + (m.promotion || '') === best)) reply = { move: best };
    }
    reply ??= await engine.botMove({
      bot: current.plays, moves, newGame: current.fresh, rating: botById(current.plays)?.rating,
      variant: current.variant === 'standard' ? null : current.variant, fen: current.startFen ?? undefined,
      timeLeft: current.clocks?.[current.game.turn()],
    });
  } catch (error) {
    if (match === current && error.message !== 'cancelled') {
      current.thinking = false;
      say(`⚠️ ${error.message}`);
      update();
    }
    return;
  }
  current.fresh = false;
  // A reply that arrives instantly feels abrupt
  await new Promise(done => setTimeout(done, Math.max(0, 400 - (performance.now() - started))));
  if (match !== current || current.over || !current.thinking) return;
  current.thinking = false;
  const uci = reply.move;
  const made = play(uci[1] === '@' ?
    { from: `@${uci[0].toLowerCase()}`, to: uci.slice(2) } :
    { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  notifyTurn('Your move');
  runPremove(current);
  if (reply.taunt) {
    say(`${made.san}  (${reply.evaluation})  ${reply.taunt}`);
    update();
  }
  if (current.bot.id === 'trashtalker' && !current.over && current.game.history().length % 4 < 2) {
    say(`💬 ${pick(ROASTS)}`);
  }
}

function undo() {
  if (!match || match.over || !match.game.history().length) return;
  const current = match;
  if (current.thinking) engine.stop();
  current.thinking = false;
  current.premove = null;
  current.fresh = true;
  current.viewPly = null;
  settleClock();
  if (!current.bot) current.game.undo();
  else {
    // back to your own turn, taking back at least one move of yours
    const mine = current.game.history({ verbose: true }).some(m => m.color === current.human);
    if (!mine) return;
    do current.game.undo(); while (current.game.turn() !== current.human);
    current.tookBack = true;
  }
  saveResume();
  update();
}

function resign() {
  if (!match || match.over) return;
  if (settings.confirmResign && !confirm('Resign this game?')) return;
  const loser = match.bot ? match.human : match.game.turn();
  engine.stop();
  match.thinking = false;
  finish(other(loser), 'resignation');
  update();
}

function settleClock() {
  const now = performance.now();
  if (match.clocks && !match.over && match.game.history().length) {
    match.clocks[match.game.turn()] -= (now - match.tick) / 1000;
  }
  match.tick = now;
}

function tick() {
  if (!match || match.over) return;
  settleClock();
  const side = match.game.turn();
  if (match.clocks[side] <= 0) {
    match.clocks[side] = 0;
    // A bare king cannot win on time (in standard chess)
    const lone = match.variant === 'standard' &&
      match.game.board().flat().filter(p => p?.color === other(side)).length === 1;
    engine.stop();
    match.thinking = false;
    finish(lone ? null : other(side), 'time');
    update();
  } else showClocks();
}

// ---------- the end ----------

const RESULT = { w: '1-0', b: '0-1' };

function headers() {
  const { bot } = match;
  const names = {
    w: bot ? (match.human === 'w' ? profile.username : bot.name) : 'White',
    b: bot ? (match.human === 'b' ? profile.username : bot.name) : 'Black',
  };
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '.');
  const tags = { White: names.w, Black: names.b, Date: date, Event: `Game against ${bot ? bot.name : 'a friend'}${match.startFen ? ` (handicap: ${choice.odds})` : ''}` };
  if (match.startFen) Object.assign(tags, { SetUp: '1', FEN: match.startFen });
  return tags;
}

function pgn() {
  const winner = match.over?.winner;
  const result = match.over ? (winner ? RESULT[winner] : '1/2-1/2') : '*';
  return buildPgn({ headers: headers(), sans: match.game.history(), result, variant: match.variant });
}

function gameRecord() {
  const winner = match.over.winner;
  return {
    variant: match.variant, headers: headers(), result: winner ? RESULT[winner] : '1/2-1/2',
    ucis: match.game.history({ verbose: true }).map(m => m.lan), source: 'This site', startFen: match.startFen ?? null,
  };
}

function reviewGame() {
  pending.review = gameRecord();
  location.hash = '#review';
}

// winner: 'w', 'b' or null for a draw
function finish(winner, reason) {
  match.over = { winner, reason };
  clearInterval(timer);
  resume.clear();
  sound('end');
  const { bot, human } = match;
  let title = winner ? `${winner === 'w' ? 'White' : 'Black'} wins` : 'Draw';
  let detail = `by ${reason}`;
  let outcome = null, shownChange = null, shownRating = null;
  if (bot) {
    const score = winner === null ? 0.5 : winner === human ? 1 : 0;
    title = score === 1 ? 'You win!' : score === 0 ? `${bot.name} wins` : 'Draw';
    outcome = score === 1 ? 'win' : score === 0 ? 'lose' : 'draw';
    const played = match.game.history({ verbose: true }).filter(m => m.color === human).length;
    if (played) {
      stats.gamesPlayed++;
      stats.totalMoves += played;
      stats[score === 1 ? 'wins' : score === 0 ? 'losses' : 'draws']++;
      stats.streak = score === 1 ? stats.streak + 1 : 0;
      if (bot.rating && match.category && !match.tookBack) {
        const expected = 1 / (1 + 10 ** ((bot.rating - profile[match.category]) / 400));
        const change = Math.round(32 * (score - expected));
        profile[match.category] = Math.max(100, profile[match.category] + change);
        detail += ` · rating ${profile[match.category]} (${change >= 0 ? '+' : ''}${change})`;
        shownChange = change;
        if (bot.id === 'adaptive') adapt(score);
        shownRating = profile[match.category];
      }
      save();
      checkAchievements({ won: score === 1 ? bot.id : null });
    }
    if (bot.id === 'mystery') detail += ` · Mystery was ${botById(match.plays).name}`;
    if (bot.id === 'trashtalker') say(score === 1 ? '💬 I DEMAND A REMATCH!' : '💬 Too easy. As expected of 3400 Elo.');
    if (score === 1) celebrate();
  }
  if (match.game.history().length >= 2) addHistory({ id: Date.now(), ...gameRecord() });
  $('result-title').textContent = title;
  $('result-detail').textContent = detail;
  $('result').hidden = false;
  if (outcome && match.game.history().length >= 2) {
    const current = match;
    const category = { rapidRating: 'Rapid', blitzRating: 'Blitz', bulletRating: 'Bullet' }[current.category] ?? '';
    setTimeout(() => {
      if (match !== current) return;
      showResult({ outcome, detail: `by ${reason}`, change: shownChange, rating: shownRating, label: category, onRematch: () => start(), onNew: leave });
    }, 700);
  }
}

function say(text) {
  const line = Object.assign(document.createElement('p'), { textContent: text });
  $('chat').prepend(line);
  while ($('chat').children.length > 4) $('chat').lastChild.remove();
}

// ---------- what is on screen ----------

function showClocks() {
  for (const [side, color] of [['bottom', match.orientation], ['top', other(match.orientation)]]) {
    const clock = $(`${side}-clock`);
    if (!match.clocks) { clock.textContent = ''; continue; }
    const left = Math.max(0, match.clocks[color]);
    clock.textContent = left < 20 ? left.toFixed(1) :
      `${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')}`;
    clock.classList.toggle('active', !match.over && match.game.turn() === color);
    clock.classList.toggle('low', left < 20);
  }
}

// The position at an earlier move, for looking back while the game goes on
function positionAt(ply) {
  const moves = match.game.history({ verbose: true });
  if (match.variant === 'standard') return new Chess(ply ? moves[ply - 1].after : undefined);
  const earlier = new VariantGame(match.variant);
  for (const move of moves.slice(0, ply)) earlier.moveUci(move.lan);
  return earlier;
}

function step(delta) {
  const total = match.game.history().length;
  const now = Math.max(0, Math.min(total, (match.viewPly ?? total) + delta));
  match.viewPly = now === total ? null : now;
  update();
}

export function update() {
  if (!match) { preview(); return; }
  const { bot, human, over, thinking, variant, game } = match;
  const history = game.history({ verbose: true });
  const viewing = match.viewPly !== null;
  const shown = viewing ? positionAt(match.viewPly) : game;
  match.shown = shown;
  const last = history[(match.viewPly ?? history.length) - 1];
  $('game').classList.toggle('pockets', variant === 'crazyhouse');
  $('game').classList.toggle('rage', isChocker() && enraged(game, other(human)));
  board.show({
    game: shown, orientation: match.orientation,
    lastMove: last && settings.highlightLast ? { from: last.from, to: last.to } : null,
    movable: over || thinking || viewing ? null : bot ? human : 'both',
    alwaysAsk: variant === 'antichess', // a queen is rarely the best choice there
    premove: bot && thinking && !over && !viewing && variant === 'standard' ? human : null, premoveSet: match.premove ?? null,
  });

  const lost = { w: [], b: [] }; // pieces each colour has lost
  for (const move of history.slice(0, match.viewPly ?? history.length)) if (move.captured) lost[other(move.color)].push(move.captured);
  const material = color => shown.board().flat().reduce((sum, p) => sum + (p?.color === color ? VALUES[p.type] : 0), 0);
  for (const [side, color] of [['bottom', match.orientation], ['top', other(match.orientation)]]) {
    $(`${side}-name`).textContent = bot ? (color === human ? profile.username : `${bot.icon} ${bot.name}`) :
      color === 'w' ? 'White' : 'Black';
    // Crazyhouse shows pockets instead; piece values mean nothing in antichess
    const ahead = variant === 'antichess' ? 0 : material(color) - material(other(color));
    const symbols = lost[other(color)].sort((a, b) => VALUES[b] - VALUES[a])
      .map(type => ({ p: '♟︎', n: '♞', b: '♝', r: '♜', q: '♛', k: '♚' })[type]).join('');
    let note = variant === 'crazyhouse' || !settings.showCaptured ? '' : symbols + (ahead > 0 ? ` +${ahead}` : '');
    if (variant === 'threecheck') note = `checks ${shown.checks(color)}/3  ${note}`;
    $(`${side}-captured`).textContent = note;
  }
  showClocks();

  const forced = variant === 'antichess' && !over && !viewing && game.moves({ verbose: true }).every(m => m.captured);
  $('status').textContent = over ? $('result-title').textContent :
    viewing ? `Move ${match.viewPly} of ${history.length} · press End to return` :
    thinking ? `${bot.name} is thinking…` :
    `${bot ? 'Your' : game.turn() === 'w' ? "White's" : "Black's"} move` +
    `${game.isCheck() ? ' · check!' : ''}${forced ? ' · you must capture' : ''}`;
  const rows = [];
  game.history().forEach((san, i) => {
    if (i % 2 === 0) rows.push(`${i / 2 + 1}.`);
    rows.push(san);
  });
  $('moves').replaceChildren(...rows.map((text, i) => {
    const cell = Object.assign(document.createElement('span'), { textContent: text });
    if (i % 3) { // a move rather than a move number
      const ply = 2 * Math.floor(i / 3) + (i % 3);
      cell.className = 'ply';
      cell.classList.toggle('current', ply === (match.viewPly ?? history.length));
      cell.onclick = () => { match.viewPly = ply === history.length ? null : ply; update(); };
    }
    return cell;
  }));
  $('moves').querySelector('.current')?.scrollIntoView({ block: 'nearest' });
  $('undo').disabled = !!over || !history.some(m => !bot || m.color === human);
  $('resign').disabled = !!over;
  $('leave').textContent = over ? 'New opponent' : 'Quit';
}

// Crazyhouse: the pieces each side holds, ready to be dropped
function showPockets(selected) {
  const drops = match?.variant === 'crazyhouse';
  for (const side of ['top', 'bottom']) {
    const holder = $(`${side}-pocket`);
    holder.hidden = !drops;
    if (!drops) continue;
    const color = (side === 'bottom') === (match.orientation === 'w') ? 'w' : 'b';
    const game = match.shown || match.game;
    fillPocket(holder, game, color, {
      selected, usable: board.canMove('@p') && game.turn() === color,
      press: (type, piece, event) => board.pressPocket(type, piece, event),
      key: type => board.selectPocket(type),
    });
  }
}

export function playKey(key) {
  if (!match) return;
  if (key === 'u') undo();
  else if (key === 'f') $('fullscreen').click();
  else if (key === 'arrowleft') step(-1);
  else if (key === 'arrowright') step(1);
  else if (key === 'home') step(-1e6);
  else if (key === 'end') step(1e6);
}

// For tests and the curious: the current position
export const currentGame = () => match;
