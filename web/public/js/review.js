// The Review page: pick a game (Lichess, a pasted PGN, or one played here), have
// the engine grade every move, and step through it.
import { nameNodes, setName, titled } from './titles.js';
import { addToStudy } from './study.js';
import { palette } from './palette.js';
import { Chess } from '/vendor/chess.js';
import { Board } from './board.js';
import * as engine from './engine.js';
import * as lichess from './lichess.js';
import * as chesscom from './chesscom.js';
import { parsePgn, splitGames, variantOf, replay, positionAfter, buildPgn, buildAnnotatedPgn } from './pgn.js';
import { shownCp } from './evalmode.js';
import { turningPoint, isMate, ratingFrom, annotate, classify, summarize, keyMoments, winPercent, showScore, whiteScores, KINDS, LABELS, SYMBOLS, ICONS } from './analysis.js';
import { moveFacts, explainMove, moveExtras } from './tactics.js';
import { loadOpenings, theory, bookMoves } from './openings.js';
import { history as savedGames, pending, reviews, saveReviews, markActive, sound, profile, settings, save, applyEvalMode } from './store.js';
import { compactReview, playerNames } from './insights-data.js';
import { buildIndex, movesFrom } from './my-moves.js';
import { copyText } from './modes.js';
import { capturedNotes } from './material.js';
import * as tablebase from './tablebase.js';

const $ = id => document.getElementById(id);
const other = color => color === 'w' ? 'b' : 'w';


let board;
let review = null; // the game being looked at
let sourceId = null; // a Lichess game id, so the address can be shared

export function initReview() {
  board = new Board($('review-board'), branchMove);
  $('branch-back').onclick = () => go(review.branch.from);
  $('branch-best').onclick = playBest;
  $('review-user').value = localStorage.getItem('lichessUser') || '';
  $('review-load-games').onclick = loadGameList;
  $('review-user').onkeydown = event => { if (event.key === 'Enter') loadGameList(); };
  $('review-load-game').onclick = () => loadFromLichess($('review-game-id').value);
  $('review-game-id').onkeydown = event => { if (event.key === 'Enter') loadFromLichess($('review-game-id').value); };
  $('review-load-pgn').onclick = loadFromPgn;
  $('chesscom-user').value = localStorage.getItem('chesscomUser') || '';
  $('chesscom-load').onclick = loadChesscomList;
  $('chesscom-user').onkeydown = event => { if (event.key === 'Enter') loadChesscomList(); };
  $('review-back').onclick = () => { stopAnalysis(); review = null; sourceId = null; history_replace('#review'); show(); listSiteGames(); };
  $('review-flip').onclick = () => { review.orientation = other(review.orientation); render(); };
  $('review-again').onclick = analyse;
  $('review-copy').onclick = async () => {
    const text = buildPgn({ headers: review.headers, sans: review.game.moves.map(m => m.san), result: review.result, variant: review.game.variant });
    $('review-copy').textContent = (await copyText(text)) ? 'Copied!' : 'Could not copy';
    setTimeout(() => { $('review-copy').textContent = 'Copy PGN'; }, 1500);
  };
  $('review-copy-fen').onclick = async () => {
    const fen = review?.game.fens?.[review.ply];
    $('review-copy-fen').textContent = fen && (await copyText(fen)) ? 'Copied!' : 'Could not copy';
    setTimeout(() => { $('review-copy-fen').textContent = 'Copy FEN'; }, 1500);
  };
  $('review-add-study').onclick = () => {
    const fen = review?.game.fens?.[review.ply];
    if (fen) addToStudy({ fen, title: `${review.headers?.White ?? ''} vs ${review.headers?.Black ?? ''}, move ${Math.ceil(review.ply / 2)}`.trim() });
  };
  for (const button of document.querySelectorAll('#eval-switch button')) {
    button.onclick = () => {
      settings.evalMode = button.dataset.eval;
      save();
      applyEvalMode();
      if (review) render();
      markEvalSwitch();
      const select = document.querySelector('[data-setting="evalMode"]');
      if (select) select.value = settings.evalMode;
    };
  }
  markEvalSwitch();
  $('review-copy-annotated').onclick = async () => {
    const graded = notes();
    const moves = review.game.moves;
    const evals = graded.map((_, i) => { // after move i, for White
      const score = review.items[i + 1].score;
      const white = moves[i].color === 'w' ? -score : score;
      return Math.abs(white) > 31000 ? showScore(white) : (white / 100).toFixed(2);
    });
    const text = buildAnnotatedPgn({ headers: review.headers, sans: moves.map(m => m.san), result: review.result, variant: review.game.variant,
      notes: graded, evals, bests: graded.map((_, i) => bestSan(i)) });
    $('review-copy-annotated').textContent = (await copyText(text)) ? 'Copied!' : 'Could not copy';
    setTimeout(() => { $('review-copy-annotated').textContent = 'Copy annotated PGN'; }, 1500);
  };
  $('review-quiz').onclick = startQuiz;
  $('review-share').onclick = saveReportImage;
  $('review-play-here').onclick = () => {
    const fen = review.game.fens?.[review.ply];
    if (!fen) return;
    pending.position = { fen, title: `Play from move ${review.ply} of the review`, note: 'Play on from the position you were looking at. Chessy shows its best move after each of yours.' };
    location.hash = '#learn';
  };
  // A swipe on the board steps through the game
  let touchX = null;
  $('review-board').addEventListener('touchstart', e => { touchX = e.touches.length === 1 && !e.target.closest('.piece') ? e.touches[0].clientX : null; }, { passive: true }); // dragging a piece is not a swipe
  $('review-board').addEventListener('touchend', e => {
    if (touchX === null || !review) return;
    const dx = e.changedTouches[0].clientX - touchX; touchX = null;
    if (Math.abs(dx) > 70) $(dx < 0 ? 'review-next' : 'review-prev').click();
  }, { passive: true });
  for (const [id, delta] of [['review-first', -1e6], ['review-prev', -1], ['review-next', 1], ['review-last', 1e6]]) {
    $(id).onclick = () => step(delta);
  }
  $('eval-graph').onclick = event => {
    if (!review) return;
    const box = event.currentTarget.getBoundingClientRect();
    const total = review.game.moves.length;
    go(Math.round(((event.clientX - box.left) / box.width) * total));
  };
}

const history_replace = hash => history.replaceState?.(null, '', location.pathname + hash);

// Called whenever the page is shown. `param` is the rest of the address,
// such as "lichess/q7ZvsdUF".
export function showReview(param = '') {
  if (pending.review) {
    const record = pending.review;
    pending.review = null;
    open(record);
    return;
  }
  const [kind, id] = param.split('/');
  if (kind === 'lichess' && id && id !== sourceId) {
    loadFromLichess(id);
    return;
  }
  show();
  if (!review) listSiteGames();
}

function show() {
  $('review-load').hidden = !!review;
  $('review').hidden = !review;
}

function message(text, bad = true) {
  $('review-message').textContent = text;
  $('review-message').className = bad ? 'feedback bad' : 'feedback';
}

// ---------- getting a game ----------

function listSiteGames() {
  const rows = savedGames.map(game => {
    const button = document.createElement('button');
    button.className = 'game-row';
    const result = game.result === '1/2-1/2' ? '½–½' : game.result.replace('-', '–');
    button.append(...nameNodes(game.headers.White), ' vs ', ...nameNodes(game.headers.Black), ` · ${result} · ${game.ucis.length} moves` +
      (game.variant === 'standard' ? '' : ` · ${game.variant}`));
    button.onclick = () => open(game);
    return button;
  });
  $('review-history').replaceChildren(...(rows.length ? rows : [Object.assign(document.createElement('p'),
    { className: 'muted', textContent: 'Games you finish here will appear in this list.' })]));
}

async function loadGameList() {
  const name = $('review-user').value.trim();
  if (!name) return;
  localStorage.setItem('lichessUser', name);
  message('Asking Lichess…', false);
  $('review-games').replaceChildren();
  try {
    const games = await lichess.recentGames(name, 15);
    message(games.length ? '' : 'That player has no games yet.', !games.length);
    $('review-games').replaceChildren(...games.map(game => {
      const button = document.createElement('button');
      button.className = 'game-row';
      const side = color => [...nameNodes(titled(game.players[color].user?.title, game.players[color].user?.name ?? (game.players[color].aiLevel ? 'Stockfish' : 'Anonymous'))), ` (${game.players[color].rating ?? '?'})`];
      const result = game.winner === 'white' ? '1–0' : game.winner === 'black' ? '0–1' : game.status === 'started' ? 'playing' : '½–½';
      const kind = lichess.ourVariant(game.variant) ? '' : ' · not supported here';
      button.append(...side('white'), ' vs ', ...side('black'), ` · ${result} · ${game.speed}${game.opening ? ` · ${game.opening.name}` : ''}${kind}`);
      button.disabled = !!kind;
      button.onclick = () => loadFromLichess(game.id);
      return button;
    }));
  } catch (error) {
    message(error.status === 404 ?
      `Lichess would not list games for "${name}". Check the spelling, or paste a game link below instead.` : error.message);
  }
}

// A Lichess study: its chapters are offered one by one (a link to one chapter opens that chapter)
async function loadStudy(study) {
  message('Loading the study…', false);
  try {
    const games = splitGames(await lichess.exportStudy(study.id, study.chapter));
    if (!games.length) return message('That study has no chapters with moves in it.');
    if (games.length === 1) return loadFromText(games[0].text);
    message('', false);
    const list = $('review-chapters');
    list.replaceChildren(...games.map(game => {
      const button = Object.assign(document.createElement('button'), { type: 'button', textContent: game.title });
      button.onclick = () => { list.hidden = true; loadFromText(game.text); };
      const item = document.createElement('li');
      item.append(button);
      return item;
    }));
    list.hidden = false;
  } catch (error) {
    message(/does not know/.test(error.message) ? 'Lichess does not know that study, or it is private.' : error.message);
  }
}

async function loadFromLichess(text) {
  const study = lichess.studyIdFrom(text);
  if (study) return loadStudy(study);
  const id = lichess.gameIdFrom(text);
  if (!id) return message('Paste a Lichess game link or its 8-letter ID.');
  message('Loading the game…', false);
  try {
    const game = await lichess.exportGame(id);
    if (!game.variant) return message(`${game.variantName} games cannot be shown here yet.`);
    sourceId = id;
    open({ ...game, source: 'Lichess' }, `#review/lichess/${id}`);
  } catch (error) {
    message(error.message);
  }
}

function loadFromPgn() { loadFromText($('review-pgn').value); }

async function loadChesscomList() {
  const name = chesscom.usernameFrom($('chesscom-user').value);
  const note = (text, bad = true) => { $('chesscom-message').textContent = text; $('chesscom-message').className = bad ? 'feedback bad' : 'feedback'; };
  if (!name) return;
  localStorage.setItem('chesscomUser', name);
  note('Asking Chess.com…', false);
  $('chesscom-games').replaceChildren();
  try {
    const games = await chesscom.recentGames(name, 15);
    note(games.length ? '' : 'That player has no games yet.', !games.length);
    $('chesscom-games').replaceChildren(...games.map(game => {
      const button = document.createElement('button');
      button.className = 'game-row';
      const side = color => `${game.players[color].name} (${game.players[color].rating ?? '?'})`;
      button.textContent = `${side('white')} vs ${side('black')} · ${game.result} · ${game.speed}${game.supported ? '' : ` · ${game.rules} is not supported here`}`;
      button.disabled = !game.supported;
      button.onclick = () => loadFromText(game.pgn, 'Chess.com');
      return button;
    }));
  } catch (error) {
    note(error.status === 404 ? `Chess.com has no player called "${name}". Check the spelling.` : error.message);
  }
}

function loadFromText(text, source = 'PGN') {
  try {
    const parsed = parsePgn(text);
    if (!parsed.sans.length) return message('No moves found in that text.');
    const variant = variantOf(parsed.headers);
    if (!variant) return message(`The variant "${parsed.headers.Variant}" is not supported here.`);
    open({ variant, startFen: parsed.headers.FEN || null, sans: parsed.sans, headers: parsed.headers, result: parsed.result, source });
  } catch (error) {
    message(`That game could not be read: ${error.message}`);
  }
}

// record: { variant, startFen?, sans | ucis, headers, result }
function open(record, address) {
  stopAnalysis();
  $('review-quiz-result').textContent = '';
  let game;
  try {
    game = replay({ variant: record.variant, startFen: record.startFen, sans: record.sans, ucis: record.ucis });
  } catch (error) {
    review = null;
    show();
    return message(`That game could not be read: ${error.message}`);
  }
  if (address) history_replace(address);
  message('', false);
  review = {
    game, headers: record.headers || {}, result: record.result || '*', ply: 0,
    orientation: 'w', items: [], progress: 0,
    branches: [], branch: null, evals: new Map(),
    startTurn: record.startFen ? record.startFen.split(' ')[1] : 'w',
    clocks: record.clocks ?? null, increment: record.increment ?? 0,
  };
  show();
  location.hash.startsWith('#review') || (location.hash = '#review');
  render();
  if (game.variant === 'standard') {
    analyse();
    prepare(review);
  }
}

// What the engine cannot tell us: which moves are sacrifices or underpromotions,
// and which are opening theory. Worked out beside the analysis.
function prepare(current) {
  if (current.game.startFen) { // theory means nothing from a set position
    current.theory = { flags: [], names: [], opening: null, leftAt: null, setPosition: true };
  }
  setTimeout(() => {
    if (review !== current) return;
    try {
      current.facts = moveFacts(current.game.fens, current.game.moves);
    } catch { current.facts = []; }
    render();
  }, 0);
  if (current.theory) return;
  loadOpenings().then(book => {
    if (review !== current) return;
    current.theory = theory(current.game.fens, book);
    if (current.theory.leftAt !== null) current.theory.alternatives = bookMoves(current.game.fens[current.theory.leftAt], book);
    render();
  }).catch(() => { current.theory = { flags: [], names: [], opening: null, leftAt: null, missing: true }; });
}

// Everything known about move i that the grading needs
function factsFor(i) {
  const known = review.facts?.[i] ?? {};
  return { ...known, rating: ratingFrom(review.headers, review.game.moves[i]?.color), forced: known.legalCount === 1, book: !!review.theory?.flags[i], ...sacrificesAround(i) };
}

// Is the engine's best move in position i (after i moves) a sacrifice? Missing one, or walking into one,
// is the hardest kind of error to avoid, so it is graded more gently. Worked out only when the move
// before or after lost something, and kept.
function bestIsSacrifice(i) {
  const view = review.items[i];
  if (!view?.best || !review.game.fens || i > review.game.moves.length) return false;
  const cache = review.bestSacrifice ??= [];
  if (cache[i] !== undefined) return cache[i];
  try {
    const game = new Chess(review.game.fens[i]);
    const played = game.move({ from: view.best.slice(0, 2), to: view.best.slice(2, 4), promotion: view.best[4] });
    const facts = moveFacts([review.game.fens[i], game.fen()], [{ uci: view.best, color: played.color, from: played.from, to: played.to }])[0];
    return (cache[i] = !!facts.sacrifice && !facts.mate);
  } catch { return (cache[i] = false); }
}

// Facts about the sacrifices around move i: { missedSacrifice, allowedSacrifice }
function sacrificesAround(i) {
  const before = review.items[i], after = review.items[i + 1];
  if (!before || !after || review.game.variant !== 'standard') return {};
  if (winPercent(before.score) - winPercent(-after.score) < 10) return {}; // the move lost nothing worth excusing
  return { missedSacrifice: bestIsSacrifice(i), allowedSacrifice: bestIsSacrifice(i + 1) };
}

// ---------- the engine's view ----------

let task = null;
function stopAnalysis() {
  task?.cancel();
  task = null;
}

// The engine's scores for a game are kept, so opening the same game again does not wait for the engine.
// Keyed by the moves and the effort spent; the last few games only.
const CACHE_KEY = 'chessEngineCache', CACHE_MAX = 12;
function cacheKey(game, nodes) {
  let hash = 2166136261;
  for (const ch of `${game.startFen ?? ''}|${game.moves.map(m => m.uci).join(' ')}|${nodes}`) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619) >>> 0;
  return `${hash.toString(36)}-${game.moves.length}`;
}
const readCache = () => { try { return JSON.parse(localStorage.getItem(CACHE_KEY)) ?? []; } catch { return []; } };
function cached(key, count) {
  const entry = readCache().find(e => e.k === key);
  if (!entry || entry.i.length !== count + 1) return null;
  return entry.i.map(([score, best, second], index) => ({ index, total: count + 1, score, best, second: second ? { score: second[0], move: second[1] } : null }));
}
function remember(key, items) {
  try {
    const compact = items.map(item => [item.score, item.best, item.second ? [item.second.score, item.second.move] : null]);
    const list = readCache().filter(e => e.k !== key);
    list.push({ k: key, i: compact });
    localStorage.setItem(CACHE_KEY, JSON.stringify(list.slice(-CACHE_MAX)));
  } catch { /* storage full: not essential */ }
}

function analyse() {
  stopAnalysis();
  const current = review;
  const key = cacheKey(current.game, Number($('review-speed').value));
  const known = cached(key, current.game.moves.length);
  if (known) { // analysed before with the same effort
    current.items = known;
    current.bestSacrifice = [];
    current.progress = known.length;
    current.analysing = false;
    render();
    keepForInsights(current);
    return;
  }
  current.items = [];
  current.bestSacrifice = [];
  current.progress = 0;
  current.analysing = true;
  task = engine.analyseGame({
    fen: current.game.startFen ?? 'startpos', moves: current.game.moves.map(m => m.uci),
    nodes: Number($('review-speed').value),
    onItem: item => {
      if (review !== current) return;
      current.items[item.index] = item;
      current.progress = item.index + 1;
      render();
    },
  });
  task.done.then(() => { current.analysing = false; if (current.items.filter(Boolean).length === current.game.moves.length + 1) remember(key, current.items); if (review === current) { render(); keepForInsights(current); } }).catch(error => {
    current.analysing = false;
    if (error.message !== 'cancelled' && review === current) message(error.message);
  });
}

// A finished review is kept (in small form) for the Insights page
function keepForInsights(current) {
  try {
    const graded = notes();
    if (current.game.variant !== 'standard' || graded.length < 10 || graded.length !== current.game.moves.length) return;
    const record = compactReview({ game: current.game, headers: current.headers, result: current.result, notes: graded, items: current.items,
      opening: current.theory?.opening?.name, extras: moveExtras(current.game, current.items, graded, current.clocks) });
    const at = reviews.findIndex(r => r.key === record.key);
    if (at >= 0) reviews.splice(at, 1); // analysed again: the new grading replaces the old
    reviews.push(record);
    saveReviews();
    markActive('review');
  } catch (error) { console.error('insights:', error); /* a bonus: never let it break a review */ }
}

function turnAt(i) {
  const moves = review.game.moves;
  return i < moves.length ? moves[i].color : moves.length ? other(moves.at(-1).color) : review.startTurn;
}

// Grades for the moves whose before-and-after positions have both been scored
// The index of the turning point of a decided, fully analysed game (see analysis.js), or null
function turning() {
  const moves = review.game.moves;
  const scored = review.items.filter(Boolean);
  if (review.game.variant !== 'standard' || scored.length < moves.length + 1) return null;
  return turningPoint(whiteScores(scored, scored.map((_, i) => turnAt(i))), moves.map(m => m.color), review.result);
}

function notes() {
  const ready = review.items.filter(Boolean).length; // analysis proceeds in order
  if (ready < 2) return [];
  const covered = review.game.moves.slice(0, ready - 1);
  return annotate(review.items.slice(0, ready), covered, covered.map((_, i) => factsFor(i)));
}

// ---------- showing it ----------

function go(ply) {
  const total = review.game.moves.length;
  review.ply = Math.max(0, Math.min(total, ply));
  review.branch = null; // the game itself again
  render();
}

// Arrows and buttons step through a branch while one is open; stepping back past
// its first move returns to the game
function step(delta) {
  if (!review) return;
  const branch = review.branch;
  if (!branch) return go(review.ply + delta);
  if (Math.abs(delta) > 1) { branch.at = delta < 0 ? 1 : branch.moves.length; return render(); }
  if (branch.at + delta < 1) return go(branch.from);
  branch.at = Math.min(branch.moves.length, branch.at + delta);
  render();
}

// ---------- branches: "what if I had played this instead?" ----------

const uciOf = move => move.from + move.to + (move.promotion || '');

// The moves (UCI) from the start of the game to a point in a branch
function lineTo(branch, count) {
  return [...review.game.moves.slice(0, branch.from).map(m => m.uci), ...branch.moves.slice(0, count).map(m => m.uci)];
}

const boardAt = (branch, count) => {
  const game = positionAfter(review.game, branch.from);
  for (const m of branch.moves.slice(0, count)) game.move({ from: m.from, to: m.to, promotion: m.promotion });
  return game;
};

// A move made on the review board: follow the game or the branch if it is the
// next move there, otherwise start a branch (keeping the one left behind)
// The report as a picture to share: names, accuracy, performance, the counts of each kind of move, and the evaluation graph
function saveReportImage() {
  const graded = notes();
  const moves = review.game.moves;
  const summary = summarize(graded, moves, {});
  const canvas = Object.assign(document.createElement('canvas'), { width: 1200, height: 630 });
  const g = canvas.getContext('2d');
  g.fillStyle = '#1f2a1b'; g.fillRect(0, 0, 1200, 630);
  g.fillStyle = '#ffffff'; g.font = 'bold 44px sans-serif';
  const name = c => review.headers[c === 'w' ? 'White' : 'Black'] ?? (c === 'w' ? 'White' : 'Black');
  g.fillText(`${name('w')} vs ${name('b')}`, 50, 80);
  g.font = '26px sans-serif'; g.fillStyle = '#c9d6bf';
  g.fillText(`${review.result}  ·  ${$('report-opening').textContent.split('. ')[0].slice(0, 70)}`, 50, 122);
  const col = (c, x) => {
    g.fillStyle = '#ffffff'; g.font = 'bold 34px sans-serif'; g.fillText(name(c).slice(0, 18), x, 200);
    g.font = 'bold 84px sans-serif'; g.fillStyle = '#9be36d';
    g.fillText(summary[c].accuracy == null ? '–' : `${summary[c].accuracy.toFixed(0)}%`, x, 290);
    g.font = '24px sans-serif'; g.fillStyle = '#c9d6bf';
    g.fillText(`accuracy${summary[c].performance ? ` · performance ${summary[c].performance}` : ''}`, x, 326);
    g.fillText(['brilliant', 'great', 'interesting', 'inaccuracy', 'mistake', 'blunder'].map(k => `${summary[c].counts[k]} ${k}`).join('  ·  ').slice(0, 60), x, 364);
  };
  col('w', 50); col('b', 640);
  // evaluation graph, from White's side
  const scored = review.items.filter(Boolean);
  const turns = scored.map((_, i) => turnAt(i));
  const series = whiteScores(scored, turns).map(s => winPercent(s));
  g.fillStyle = '#2d3b28'; g.fillRect(50, 400, 1100, 180);
  g.beginPath(); g.moveTo(50, 580);
  series.forEach((v, i) => g.lineTo(50 + 1100 * i / Math.max(1, series.length - 1), 580 - 1.8 * v));
  g.lineTo(1150, 580); g.closePath(); g.fillStyle = '#e8eee2'; g.fill();
  g.fillStyle = '#c9d6bf'; g.font = '20px sans-serif'; g.fillText('Chessy review', 50, 612);
  canvas.toBlob(blob => {
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'chessy-review.png' });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  });
}

// The critical-moment quiz: the position before your worst move, with no hints; you answer, then it shows what the engine wanted
function startQuiz() {
  const graded = notes();
  const side = review.orientation;
  const worst = graded.map((note, i) => ({ note, i })).filter(({ note, i }) => review.game.moves[i].color === side && ['mistake', 'blunder', 'missed', 'worst'].includes(note.kind) && review.items[i]?.best)
    .sort((a, b) => b.note.loss - a.note.loss)[0];
  if (!worst) return;
  review.quiz = { ply: worst.i, done: false };
  $('review-quiz-result').textContent = '';
  $('review-quiz-result').className = 'feedback';
  go(worst.i);
}

function answerQuiz(uci) {
  const quiz = review.quiz, best = review.items[quiz.ply].best, played = review.game.moves[quiz.ply];
  const san = sanAt(quiz.ply, best);
  quiz.done = true;
  const out = $('review-quiz-result');
  if (uci === best) { out.textContent = `Yes! ${san} is the engine's top move. In the game you played ${played.san}.`; out.className = 'feedback'; sound('end'); }
  else if (uci === played.uci) { out.textContent = `That is what you played in the game, and it lost ${Math.round(review.graded?.[quiz.ply]?.loss ?? 0)}% win chance. The engine wanted ${san}.`; out.className = 'feedback bad'; sound('wrong'); }
  else { out.textContent = `Not the engine's choice: it wanted ${san}. (In the game you played ${played.san}.)`; out.className = 'feedback bad'; sound('wrong'); }
}

function branchMove({ from, to, promotion }) {
  if (!review || review.game.variant !== 'standard') return;
  const uci = from + to + (promotion || '');
  if (review.quiz && !review.quiz.done && !review.branch && review.ply === review.quiz.ply) answerQuiz(uci);
  let branch = review.branch;
  if (!branch && review.game.moves[review.ply]?.uci === uci) return go(review.ply + 1);
  if (branch && branch.moves[branch.at]?.uci === uci) { branch.at++; return render(); }

  const position = branch ? boardAt(branch, branch.at) : positionAfter(review.game, review.ply);
  const played = position.move({ from, to, promotion });
  const move = { uci: uciOf(played), from: played.from, to: played.to, promotion: played.promotion, san: played.san, color: played.color };

  if (branch && branch.at === branch.moves.length) {
    branch.moves.push(move);
    branch.at++;
  } else {
    const start = branch ? branch.from : review.ply;
    const moves = [...(branch ? branch.moves.slice(0, branch.at) : []), move];
    const text = moves.map(m => m.uci).join(' ');
    branch = review.branches.find(b => b.from === start && b.moves.map(m => m.uci).join(' ').startsWith(text));
    if (!branch) {
      branch = { from: start, moves, at: moves.length };
      review.branches.push(branch);
    }
    branch.at = moves.length;
    review.branch = branch;
    review.ply = start;
  }
  render();
}

// The engine's view of the position after these moves: what is already known,
// or null while it is being worked out
function viewOf(line) {
  const mainLine = line.every((uci, i) => review.game.moves[i]?.uci === uci);
  if (mainLine && review.items[line.length]) return review.items[line.length];
  const key = line.join(' ');
  const current = review;
  if (current.evals.has(key)) return current.evals.get(key);
  current.evals.set(key, null);
  const game = current.game.startFen ? new Chess(current.game.startFen) : new Chess();
  for (const uci of line) game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  if (game.isGameOver()) {
    const over = { score: game.isCheckmate() ? -32000 : 0, best: null };
    current.evals.set(key, over);
    return over;
  }
  engine.evaluate({ fen: current.game.startFen ?? undefined, moves: line, nodes: Number($('review-speed').value) })
    .then(found => {
      current.evals.set(key, found);
      if (review === current) render();
    })
    .catch(error => { current.evals.delete(key); message(error.message); });
  return null;
}

function gradeOf(branch, index) {
  const before = viewOf(lineTo(branch, index)), after = viewOf(lineTo(branch, index + 1));
  if (!before || !after) return null;
  const start = boardAt(branch, index).fen(), end = boardAt(branch, index + 1).fen();
  const move = branch.moves[index];
  const facts = moveFacts([start, end], [move])[0];
  return classify(move, before, after, { ...facts, rating: ratingFrom(review?.headers, move.color), forced: facts.legalCount === 1 });
}

function playBest() {
  const branch = review?.branch;
  if (!branch) return;
  const best = viewOf(lineTo(branch, branch.at))?.best;
  if (best) branchMove({ from: best.slice(0, 2), to: best.slice(2, 4), promotion: best[4] });
}

const numbered = (ply, move) => `${Math.floor(ply / 2) + 1}${move.color === 'w' ? '.' : '…'} ${move.san}`;

// What the branch panel, the board and the note show while a branch is open
// The evaluation bar. While the next evaluation is still being worked out the bar stays where it was
// (dimmed) and then moves to the new value, rather than dropping back to equal.
function markEvalSwitch() {
  for (const button of document.querySelectorAll('#eval-switch button')) button.setAttribute('aria-pressed', String(button.dataset.eval === settings.evalMode));
}

function showEval(bar, white) {
  if (white !== undefined) review.lastWhite = white;
  const shown = white ?? review.lastWhite;
  bar.classList.toggle('waiting', white === undefined);
  $('eval-fill').style.height = `${shown === undefined ? 50 : winPercent(shownCp(shown))}%`;
  $('eval-text').textContent = shown === undefined ? '…' : showScore(shown);
}

// Captured pieces and the material lead beside each name, for the position on the board (read from the board,
// since the moves do not say what they took). Not for variants, which count material their own way.
function showCaptured(position) {
  let notes = { w: '', b: '' };
  if (settings.showCaptured && review.game.variant === 'standard') try { notes = capturedNotes(position); } catch { /* a position this cannot count */ }
  const { orientation } = review;
  $('review-bottom-note').textContent = notes[orientation];
  $('review-top-note').textContent = notes[orientation === 'w' ? 'b' : 'w'];
}

function renderBranch() {
  const branch = review.branch;
  const { orientation } = review;
  const position = boardAt(branch, branch.at);
  const view = viewOf(lineTo(branch, branch.at));
  const last = branch.moves[branch.at - 1];
  const note = gradeOf(branch, branch.at - 1);
  const arrows = view?.best && view.best !== 'none' ? [{ from: view.best.slice(0, 2), to: view.best.slice(2, 4), color: palette.good }] : [];
  board.show({
    game: position, orientation, movable: 'both', lastMove: { from: last.from, to: last.to }, arrows,
    badges: note ? [{ square: last.to, kind: note.kind, text: ICONS[note.kind], title: LABELS[note.kind] }] : [],
  });

  showCaptured(position);
  const white = view ? (position.turn() === 'w' ? view.score : -view.score) : undefined;
  showEval($('eval-bar'), white);

  let line = `Branch: ${numbered(branch.from + branch.at - 1, last)}`;
  if (position.isCheckmate()) line += ' Checkmate.';
  else if (!note) line += ' Thinking…';
  else {
    line += `${SYMBOLS[note.kind]} ${LABELS[note.kind]}.`;
    if (note.loss >= 1) line += ` Gives up ${note.loss.toFixed(0)}% winning chance.`;
    let reply = null;
    try { reply = view.best && boardAt(branch, branch.at).move({ from: view.best.slice(0, 2), to: view.best.slice(2, 4), promotion: view.best[4] }); } catch { /* no move */ }
    if (reply) line += ` Best reply: ${reply.san} (${showScore(white)}).`;
  }
  $('review-note').className = `status ${note ? `kind-${note.kind}` : ''}`;
  fitNote($('review-note'), line);
  $('branch-best').disabled = !view?.best || position.isGameOver();
}

// The open branch's moves, and every branch tried in this game
function branchPanel() {
  const panel = $('review-branch');
  const branch = review.branch;
  panel.hidden = review.game.variant !== 'standard';
  $('branch-hint').hidden = review.branches.length > 0;
  $('branch-open').hidden = !branch;
  if (branch) {
    const actual = review.game.moves[branch.from];
    $('branch-title').textContent = actual ?
      `What if ${numbered(branch.from, branch.moves[0])} instead of ${actual.san}?` : `What if the game had gone on with ${branch.moves[0].san}?`;
    $('branch-moves').replaceChildren(...branch.moves.map((move, i) => {
      const button = document.createElement('button');
      const note = gradeOf(branch, i);
      button.className = `ply ${note?.kind ?? ''}${i + 1 === branch.at ? ' current' : ''}`;
      button.textContent = `${i === 0 || move.color === 'w' ? numbered(branch.from + i, move) : move.san}${note ? SYMBOLS[note.kind] : ''}`;
      button.onclick = () => { branch.at = i + 1; render(); };
      return button;
    }));
  }
  $('branch-list').replaceChildren(...review.branches.map(saved => {
    const row = document.createElement('div');
    const open = Object.assign(document.createElement('button'), { type: 'button', className: saved === branch ? 'current' : '' });
    open.textContent = saved.moves.map((m, i) => (i === 0 || m.color === 'w' ? numbered(saved.from + i, m) : m.san)).join(' ');
    open.onclick = () => { review.branch = saved; review.ply = saved.from; saved.at = saved.moves.length; render(); };
    const drop = Object.assign(document.createElement('button'), { type: 'button', textContent: '✕', title: 'Delete this branch' });
    drop.onclick = () => {
      review.branches = review.branches.filter(b => b !== saved);
      if (review.branch === saved) return go(saved.from);
      render();
    };
    row.append(open, drop);
    return row;
  }));
}

export function reviewKey(key) {
  if (!review) return;
  if (key === 'arrowleft') step(-1);
  else if (key === 'arrowright') step(1);
  else if (key === 'home') step(-1e6);
  else if (key === 'end') step(1e6);
  else if (key === 'f') { review.orientation = other(review.orientation); render(); }
}

// A move in UCI, written in SAN for the position after `ply` moves
function sanAt(ply, uci) {
  if (!uci || review.game.variant !== 'standard') return null;
  try {
    return positionAfter(review.game, ply).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san;
  } catch {
    return null;
  }
}
const bestSan = ply => sanAt(ply, review.items[ply]?.best);

function render() {
  if (!review) return;
  const { game, ply, headers, orientation } = review;
  const moves = game.moves;
  const graded = notes();
  $('review-copy-annotated').disabled = !(game.variant === 'standard' && graded.length === moves.length && moves.length > 0 && !review.analysing);
  const here = moves[ply - 1];
  $('review-share').disabled = game.variant !== 'standard' || graded.length < 2;
  $('review-quiz').disabled = game.variant !== 'standard' || review.analysing || !graded.some((n, i) => moves[i].color === orientation && ['mistake', 'blunder', 'missed', 'worst'].includes(n.kind));
  $('review-play-here').disabled = game.variant !== 'standard' || !!review.branch || !game.fens?.[ply] || new Chess(game.fens[ply]).isGameOver();

  const item = review.items[ply];
  const quizzing = review.quiz && !review.quiz.done && !review.branch && ply === review.quiz.ply;
  const arrow = item?.best && game.variant === 'standard' && !quizzing ? [{ from: item.best.slice(0, 2), to: item.best.slice(2, 4), color: palette.good }] : [];
  const badge = here && graded[ply - 1] && !quizzing ? [{ square: here.to, kind: graded[ply - 1].kind, text: ICONS[graded[ply - 1].kind], title: LABELS[graded[ply - 1].kind] }] : [];
  review.graded = graded;
  if (!review.branch) board.show({
    game: positionAfter(game, ply), orientation, movable: game.variant === 'standard' ? 'both' : null,
    lastMove: here ? { from: here.from, to: here.to } : null, arrows: arrow, badges: badge,
  });

  // a PGN keeps the title in its own tag (WhiteTitle), games from this site keep it in front of the name
  const name = color => `${titled(headers[color === 'w' ? 'WhiteTitle' : 'BlackTitle'], headers[color === 'w' ? 'White' : 'Black'] ?? (color === 'w' ? 'White' : 'Black'))}` +
    (headers[color === 'w' ? 'WhiteElo' : 'BlackElo'] && headers[color === 'w' ? 'WhiteElo' : 'BlackElo'] !== '?' ?
      ` (${headers[color === 'w' ? 'WhiteElo' : 'BlackElo']})` : '');
  setName($('review-bottom-name'), name(orientation));
  setName($('review-top-name'), name(other(orientation)));

  if (!review.branch) showCaptured(positionAfter(game, ply));

  // Evaluation bar and note about the position
  const scored = review.items.filter(Boolean); // analysis proceeds in order
  const scores = whiteScores(scored, scored.map((_, i) => turnAt(i)));
  const white = scores[ply];
  const bar = $('eval-bar');
  bar.classList.toggle('flipped', orientation === 'b');
  showEval(bar, white);

  const progress = $('review-progress');
  const total = moves.length + 1;
  progress.hidden = game.variant !== 'standard' || !review.analysing;
  progress.value = review.progress / total;

  const note = graded[ply - 1];
  let line = ply ? `${ply}. ${here.san}` : 'Start of the game';
  if (note) line = describe(ply, note);
  if (game.variant !== 'standard') line += ' (Engine grading is for standard chess.)';
  if (quizzing) line = `What would you play here? Make your move on the board.`;
  $('review-note').className = `status ${note ? `kind-${note.kind}` : ''}`;
  fitNote($('review-note'), line);

  review.turn = turning();
  showReport(graded, name);
  showTime(graded);
  drawGraph(graded, scores);
  const list = [];
  moves.forEach((move, i) => {
    if (i % 2 === 0) list.push(Object.assign(document.createElement('span'), { textContent: `${i / 2 + 1}.` }));
    const button = document.createElement('button');
    const kind = graded[i]?.kind;
    button.className = `ply ${kind ?? ''}${i + 1 === ply ? ' current' : ''}`;
    button.title = kind ? LABELS[kind] : '';
    button.textContent = move.san + (kind ? SYMBOLS[kind] : '') + (i === review.turn ? ' ↻' : '');
    if (i === review.turn) button.title = `${kind ? LABELS[kind] + ' · ' : ''}Turning point`;
    button.onclick = () => go(i + 1);
    list.push(button);
  });
  $('review-moves').replaceChildren(...list);
  $('review-moves').querySelector('.current')?.scrollIntoView({ block: 'nearest' });
  lookup();
  const branch = review.branch;
  branchPanel();
  if (branch) renderBranch();
  for (const id of ['review-first', 'review-prev']) $(id).disabled = branch ? id === 'review-first' && branch.at === 1 : ply === 0;
  for (const id of ['review-next', 'review-last']) $(id).disabled = branch ? branch.at === branch.moves.length : ply === moves.length;
}

// What the position on the board is known for: the endgame tablebase (7 pieces or fewer), what the masters played
// (the opening), and the engine's best few moves on request
let lookupToken = 0;
const lines = { fen: null, items: null, busy: false };
const STANDARD_START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
function lookup() {
  const box = $('review-lookup');
  const standard = review.game.variant === 'standard' && !review.branch;
  box.hidden = !standard;
  if (!standard) return;
  const ply = review.ply, fen = review.game.fens?.[ply];
  if (!fen) { box.hidden = true; return; }
  const token = ++lookupToken;
  const button = $('lookup-lines'), out = $('lookup-lines-out');
  // the engine's lines belong to a position, not to a render: keep them while it stays on the board
  if (lines.fen !== fen) { lines.fen = fen; lines.items = null; lines.busy = false; }
  button.disabled = lines.busy || new Chess(fen).isGameOver();
  button.textContent = lines.busy ? 'Looking…' : 'Show the top 3 moves';
  out.hidden = !lines.items;
  if (lines.items) out.replaceChildren(...lines.items.map(text => Object.assign(document.createElement('li'), { textContent: text })));
  button.onclick = async () => {
    const asked = fen;
    lines.busy = true; button.disabled = true; button.textContent = 'Looking…';
    try {
      const found = await engine.topLines({ fen: review.game.fens[0] === STANDARD_START ? 'startpos' : review.game.fens[0], moves: review.game.moves.slice(0, ply).map(m => m.uci), count: 3 });
      const game = new Chess(asked);
      const items = found.map(({ move, score }) => {
        const san = game.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] })?.san; game.undo();
        return `${san} (${showScore(game.turn() === 'w' ? score : -score)})`;
      });
      if (lines.fen === asked) lines.items = items;
    } catch { /* cancelled or not available */ }
    lines.busy = false;
    if (review && lines.fen === fen) lookup(); // draw it (or the button again)
  };
  showMine(fen);
  const tbLine = $('lookup-tb'), masters = $('lookup-masters');
  tbLine.hidden = masters.hidden = true;
  if (tablebase.inTablebase(fen)) {
    tablebase.probe(fen).then(answer => {
      if (token !== lookupToken || !answer) return;
      const best = answer.moves?.[0];
      tbLine.textContent = `Tablebase: ${tablebase.describeResult(answer, new Chess(fen).turn())}.${best ? ` Best move: ${best.san}.` : ''}`;
      tbLine.hidden = false;
    });
  }
  if (ply <= 24 && review.game.fens[0] === STANDARD_START) {
    lichess.mastersPosition(review.game.moves.slice(0, ply).map(m => m.uci)).then(data => {
      if (token !== lookupToken || !data?.moves?.length) return;
      const rows = data.moves.slice(0, 5).map(move => {
        const total = move.white + move.draws + move.black || 1;
        const pct = n => Math.round(100 * n / total);
        return Object.assign(document.createElement('li'), { textContent: `${move.san}: ${total.toLocaleString()} games, ${pct(move.white)}% / ${pct(move.draws)}% / ${pct(move.black)}% (White / draw / Black)` });
      });
      masters.replaceChildren(Object.assign(document.createElement('strong'), { textContent: 'Masters played here' }), Object.assign(document.createElement('ul'), { className: 'lookup-moves' }));
      masters.querySelector('ul').append(...rows);
      masters.hidden = false;
    }).catch(() => {});
  }
}

// "Your games from here": the moves you played from this position in the games you have reviewed
let mineIndex = null, mineFor = -1;
function showMine(fen) {
  const box = $('lookup-mine');
  if (mineFor !== reviews.length) { // rebuilt only when a game has been added
    const names = playerNames(reviews);
    const player = localStorage.getItem('chessInsightsPlayer') ?? [profile.lichess?.name, profile.username].find(n => names.includes(n));
    mineIndex = player ? buildIndex(reviews, player) : null;
    mineFor = reviews.length;
  }
  const moves = mineIndex ? movesFrom(mineIndex, fen) : [];
  box.hidden = !moves.length;
  if (!moves.length) return;
  const rows = moves.slice(0, 5).map(m => Object.assign(document.createElement('li'),
    { textContent: `${m.san}: ${m.n} game${m.n === 1 ? '' : 's'}, ${m.win} won, ${m.draw} drawn, ${m.loss} lost` }));
  box.replaceChildren(Object.assign(document.createElement('strong'), { textContent: 'You played here' }), Object.assign(document.createElement('ul'), { className: 'lookup-moves' }));
  box.querySelector('ul').append(...rows);
}

const pawns = cp => (cp / 100).toFixed(1);

// Goes to the next move of a kind after the one shown, for either side or one colour;
// after the last, back to the first
function jumpToKind(kind, color) {
  const moves = review.game.moves;
  const plies = (review.graded ?? []).map((note, i) => (note.kind === kind && (!color || moves[i].color === color) ? i + 1 : 0)).filter(Boolean);
  if (!plies.length) return;
  const next = plies.find(ply => ply > review.ply) ?? plies[0];
  go(next);
  $('report-jump').textContent = `${LABELS[kind]}${color ? ` by ${color === 'w' ? 'White' : 'Black'}` : ''}: ${plies.indexOf(next) + 1} of ${plies.length}`;
}

// The note is always three lines tall. If the text is longer, whole sentences are
// dropped from the end until it fits (the first one always stays).
function fitNote(element, text) {
  const sentences = text.split(/(?<=[.!?)])\s+/);
  element.textContent = text;
  while (sentences.length > 1 && element.scrollHeight > element.clientHeight + 1) {
    sentences.pop();
    element.textContent = sentences.join(' ');
  }
}

// A sentence about the move shown, in the voice of a game report
function describe(ply, note) {
  const move = review.game.moves[ply - 1];
  const facts = factsFor(ply - 1);
  const head = `${Math.ceil(ply / 2)}${move.color === 'w' ? '.' : '…'} ${move.san}${SYMBOLS[note.kind]}${ply - 1 === review.turn ? ' ↻ Turning point of the game.' : ''}`;
  const best = bestSan(ply - 1);
  // The engine's evaluation of its own choice, for White
  const bestEval = showScore(move.color === 'w' ? note.bestScore : -note.bestScore);
  const why = best && ['inaccuracy', 'mistake', 'blunder', 'missed', 'worst'].includes(note.kind)
    ? explainMove(review.game.fens[ply - 1], move.uci, review.items[ply - 1]?.best, note.bestScore) : '';
  const engine = best ? ` Top engine move: ${best} (${bestEval}).${why ? ` ${why}.` : ''}` : '';
  // How the next best move compares, for the must-play moves
  const alternative = () => {
    const san = sanAt(ply - 1, note.second?.move);
    return san ? ` The next best move, ${san}, is only ${showScore(move.color === 'w' ? note.second.score : -note.second.score)}.` : '';
  };
  switch (note.kind) {
    case 'brilliant': {
      const what = facts.underpromotion ? 'An underpromotion' : 'A sacrifice';
      if (note.onlyMove) return `${head} Brilliant! ${what} that was the only way to keep the position.${alternative()}`;
      return `${head} Brilliant! ${what} that keeps the advantage: the top engine move.${note.bestScore >= 31700 ? ` Mate in ${showScore(note.bestScore).slice(1)}.` : ''}`;
    }
    case 'missed': return `${head} Missed: ${facts.missedSacrifice ? 'the best move was a sacrifice, which is hard to find' : 'there was something really good here, and this move let most of it go'}.${engine}`;
    case 'interesting':
      return `${head} Interesting! ${facts.underpromotion ? 'An underpromotion' : 'A sacrifice'} that keeps a clear advantage, but it was not the best move.${engine}`;
    case 'great':
      return `${head} Great move: the only good move here.${alternative()}`;
    case 'best': return `${head} Best: the top engine move.`;
    case 'excellent': return `${head} Excellent: gives up just ${pawns(note.cp)} of a pawn.${engine}`;
    case 'good': return `${head} Good: gives up ${pawns(note.cp)} of a pawn.${engine}`;
    case 'book': {
      const named = review.theory?.names[ply - 1];
      return `${head} Book: ${named ? `${named.name} (${named.eco}).` : 'opening theory.'}`;
    }
    case 'forced': return `${head} Forced: the only legal move.`;
    case 'worst': return `${head} The worst move: ${isMate(note.played) && note.played < 0 ? 'a winning position became one that is mated' : 'it hangs a queen in a level position'}.${engine}`;
    default: return `${head} ${LABELS[note.kind]}: gives up ${note.loss.toFixed(0)}% winning chance.${facts.allowedSacrifice ? ' A sacrifice punished it, so it is graded gently.' : ''}${engine}`;
  }
}


// Clock times (Lichess games): when each side ran short, and moves played too fast or too slowly
function spentOn(i) { // seconds spent on move i (null for the first move of each side: the starting time is not known)
  const clocks = review.clocks;
  if (!clocks || clocks[i] == null || clocks[i - 2] == null) return null;
  return Math.max(0, (clocks[i - 2] - clocks[i]) / 100 + (review.increment ?? 0));
}
function showTime(graded) {
  const box = $('review-time');
  box.hidden = !review.clocks;
  if (!review.clocks) return;
  const moves = review.game.moves, lines = [];
  const label = i => `${Math.floor(i / 2) + 1}${moves[i].color === 'w' ? '.' : '…'} ${moves[i].san}`;
  const fmt = s => s >= 60 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : `${s.toFixed(0)} s`;
  for (const color of ['w', 'b']) {
    const who = review.headers[color === 'w' ? 'White' : 'Black'] ?? (color === 'w' ? 'White' : 'Black');
    const mine = moves.map((m, i) => i).filter(i => moves[i].color === color && review.clocks[i] != null);
    const low = mine.find(i => review.clocks[i] < 3000);
    if (low !== undefined) lines.push(`${who} was under 30 s from move ${Math.floor(low / 2) + 1}.`);
    const slow = mine.map(i => ({ i, s: spentOn(i) })).filter(x => x.s !== null).sort((a, b) => b.s - a.s)[0];
    if (slow && slow.s >= 20) lines.push(`${who}'s longest think: ${label(slow.i)} (${fmt(slow.s)}).`);
    const rushed = mine.filter(i => graded[i] && ['mistake', 'blunder', 'missed', 'worst'].includes(graded[i].kind) && (spentOn(i) ?? 99) <= 2);
    if (rushed.length) lines.push(`${who} went wrong in a hurry (2 s or less): ${rushed.slice(0, 4).map(label).join(', ')}.`);
  }
  box.replaceChildren(Object.assign(document.createElement('strong'), { textContent: 'Time' }),
    ...(lines.length ? lines : ['Nothing stands out on the clock.']).map(t => Object.assign(document.createElement('p'), { textContent: t })));
}

// The report: opening, how each side's moves rate, and the moments to look at
function showReport(graded, name) {
  const standard = review.game.variant === 'standard';
  $('review-report').hidden = !standard;
  if (!standard) return;
  const moves = review.game.moves;
  const done = graded.length === moves.length && moves.length > 0;
  const elo = tag => Number(review.headers[tag]) || null;
  const summary = graded.length ? summarize(graded, moves, { w: elo('WhiteElo'), b: elo('BlackElo') }) : null;

  const known = review.theory;
  let opening = known?.missing ? 'Opening data could not be loaded.' : 'Looking up the opening…';
  if (known?.setPosition) opening = 'This game starts from a set position.';
  else if (known && !known.missing) {
    opening = known.opening ? `${known.opening.name} (${known.opening.eco})` : 'No named opening';
    if (known.leftAt !== null) {
      const move = moves[known.leftAt];
      const alternative = review.items[known.leftAt]?.best;
      const better = alternative && alternative !== move.uci ? positionAfter(review.game, known.leftAt) : null;
      let suggestion = '';
      if (better) {
        try { suggestion = ` The engine preferred ${better.move({ from: alternative.slice(0, 2), to: alternative.slice(2, 4), promotion: alternative[4] }).san}.`; } catch { /* ignore */ }
      }
      const options = (known.alternatives ?? []).filter(a => a.san !== move.san).slice(0, 4);
      opening += `. Theory ended with ${Math.floor(known.leftAt / 2) + 1}${moves[known.leftAt].color === 'w' ? '.' : '…'} ${move.san}.${suggestion}${options.length ? ` Book moves there: ${options.map(a => a.san + (a.name ? ` (${a.name})` : '')).join(', ')}.` : ''}`;
    } else opening += `. The whole game is theory.`;
  }
  $('report-opening').textContent = opening;
  setName($('report-white'), name('w'));
  setName($('report-black'), name('b'));

  const cell = text => Object.assign(document.createElement('td'), { textContent: text });
  // A count you can click: it jumps to the next move of that kind
  const counted = (kind, color, n) => {
    const td = document.createElement('td');
    if (!n) { td.textContent = '0'; return td; }
    const button = Object.assign(document.createElement('button'), { className: 'count', textContent: n, type: 'button' });
    button.title = `Next ${LABELS[kind].toLowerCase()} by ${color === 'w' ? 'White' : 'Black'}`;
    button.onclick = () => jumpToKind(kind, color);
    td.append(button);
    return td;
  };
  const rows = [];
  const accuracy = document.createElement('tr');
  accuracy.className = 'accuracy';
  accuracy.append(Object.assign(document.createElement('td'), { textContent: done ? 'Accuracy' : 'Accuracy (so far)' }),
    cell(summary?.w.accuracy == null ? '…' : `${summary.w.accuracy.toFixed(0)}%`),
    cell(summary?.b.accuracy == null ? '…' : `${summary.b.accuracy.toFixed(0)}%`));
  rows.push(accuracy);
  const performance = document.createElement('tr');
  performance.className = 'accuracy';
  const rating = value => cell(value == null ? '—' : String(value));
  performance.append(Object.assign(document.createElement('td'), { textContent: 'Performance', title: 'The rating these moves play at, from their accuracy (needs 8 moves)' }),
    rating(summary?.w.performance), rating(summary?.b.performance));
  rows.push(performance);
  for (const kind of KINDS) {
    const white = summary?.w.counts[kind] ?? 0, black = summary?.b.counts[kind] ?? 0;
    if ((kind === 'forced' || kind === 'worst') && !white && !black) continue; // these only show up when they happen
    const row = document.createElement('tr');
    row.className = `kind-${kind}${white + black ? '' : ' none'}`;
    const label = document.createElement('td');
    const badge = Object.assign(document.createElement('i'), { className: 'badge', textContent: ICONS[kind] });
    if (white + black) {
      const jump = Object.assign(document.createElement('button'), { className: 'count label', type: 'button', title: `Next ${LABELS[kind].toLowerCase()}` });
      jump.append(badge, ` ${LABELS[kind]}`);
      jump.onclick = () => jumpToKind(kind);
      label.append(jump);
    } else label.append(badge, ` ${LABELS[kind]}`);
    row.append(label, counted(kind, 'w', white), counted(kind, 'b', black));
    rows.push(row);
  }
  $('report-table').querySelector('tbody').replaceChildren(...rows);

  const moments = keyMoments(graded);
  const strongest = moments.filter(m => m.kind === 'mistake' || m.kind === 'blunder' || m.kind === 'worst').sort((a, b) => b.loss - a.loss).slice(0, 5);
  const shown = [...moments.filter(m => m.kind === 'brilliant' || m.kind === 'great' || m.kind === 'interesting'), ...strongest].sort((a, b) => a.index - b.index);
  const moment = ({ index, kind, turning = false }) => {
    const move = moves[index];
    const button = document.createElement('button');
    button.className = `moment kind-${kind}`;
    button.append(Object.assign(document.createElement('i'), { className: 'badge', textContent: turning ? '↻' : ICONS[kind] }),
      ` ${Math.floor(index / 2) + 1}${move.color === 'w' ? '.' : '…'} ${move.san}  ${turning ? 'Turning point' : LABELS[kind]}`);
    button.onclick = () => go(index + 1);
    return button;
  };
  const buttons = shown.map(moment);
  if (review.turn !== null && review.turn !== undefined) { // only shows up when it happened
    const at = review.turn;
    const place = shown.findIndex(m => m.index > at);
    buttons.splice(place < 0 ? buttons.length : place, 0, moment({ index: at, kind: 'turning', turning: true }));
  }
  $('report-moments').replaceChildren(...buttons);
  $('report-moments').hidden = !buttons.length;
}

// Winning chance for White through the game; mistakes are marked
function drawGraph(graded, scores) {
  const total = review.game.moves.length;
  const width = 400, height = 100;
  const x = i => (total ? (i / total) * width : 0);
  const y = i => height - winPercent(scores[i]) * height / 100;
  const SVG = 'http://www.w3.org/2000/svg';
  const make = (tag, attributes) => {
    const element = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    return element;
  };
  const parts = [make('rect', { x: 0, y: 0, width, height, class: 'graph-back' })];
  const known = scores.map((_, i) => i);
  if (known.length > 1) {
    const line = known.map(i => `${x(i).toFixed(1)},${y(i).toFixed(1)}`).join(' ');
    parts.push(make('polygon', { points: `0,${height} ${line} ${x(known.at(-1)).toFixed(1)},${height}`, class: 'graph-area' }));
    parts.push(make('polyline', { points: line, class: 'graph-line' }));
  }
  parts.push(make('line', { x1: 0, y1: height / 2, x2: width, y2: height / 2, class: 'graph-mid' }));
  graded.forEach((note, i) => {
    if (['brilliant', 'great', 'interesting', 'mistake', 'missed', 'blunder', 'worst'].includes(note.kind)) {
      parts.push(make('circle', { cx: x(i + 1), cy: y(i + 1), r: 3.5, class: `dot ${note.kind}` }));
    }
  });
  parts.push(make('line', { x1: x(review.ply), y1: 0, x2: x(review.ply), y2: height, class: 'graph-now' }));
  $('eval-graph').replaceChildren(...parts);
}
