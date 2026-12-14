// The Review page: pick a game (Lichess, a pasted PGN, or one played here), have
// the engine grade every move, and step through it.
import { Chess } from '/vendor/chess.js';
import { Board } from './board.js';
import * as engine from './engine.js';
import * as lichess from './lichess.js';
import { parsePgn, variantOf, replay, positionAfter, buildPgn } from './pgn.js';
import { annotate, summarize, keyMoments, winPercent, showScore, whiteScores, KINDS, LABELS, SYMBOLS, ICONS } from './analysis.js';
import { moveFacts } from './tactics.js';
import { loadOpenings, theory } from './openings.js';
import { history as savedGames, pending } from './store.js';
import { copyText } from './modes.js';

const $ = id => document.getElementById(id);
const other = color => color === 'w' ? 'b' : 'w';
const ARROW = '#15781b';

let board;
let review = null; // the game being looked at
let sourceId = null; // a Lichess game id, so the address can be shared

export function initReview() {
  board = new Board($('review-board'), () => {});
  $('review-user').value = localStorage.getItem('lichessUser') || '';
  $('review-load-games').onclick = loadGameList;
  $('review-user').onkeydown = event => { if (event.key === 'Enter') loadGameList(); };
  $('review-load-game').onclick = () => loadFromLichess($('review-game-id').value);
  $('review-game-id').onkeydown = event => { if (event.key === 'Enter') loadFromLichess($('review-game-id').value); };
  $('review-load-pgn').onclick = loadFromPgn;
  $('review-back').onclick = () => { stopAnalysis(); review = null; sourceId = null; history_replace('#review'); show(); listSiteGames(); };
  $('review-flip').onclick = () => { review.orientation = other(review.orientation); render(); };
  $('review-again').onclick = analyse;
  $('review-copy').onclick = async () => {
    const text = buildPgn({ headers: review.headers, sans: review.game.moves.map(m => m.san), result: review.result, variant: review.game.variant });
    $('review-copy').textContent = (await copyText(text)) ? 'Copied!' : 'Could not copy';
    setTimeout(() => { $('review-copy').textContent = 'Copy PGN'; }, 1500);
  };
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
    button.textContent = `${game.headers.White} vs ${game.headers.Black} · ${result} · ${game.ucis.length} moves` +
      (game.variant === 'standard' ? '' : ` · ${game.variant}`);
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
      const side = color => `${game.players[color].user?.name ?? (game.players[color].aiLevel ? 'Stockfish' : 'Anonymous')} (${game.players[color].rating ?? '?'})`;
      const result = game.winner === 'white' ? '1–0' : game.winner === 'black' ? '0–1' : game.status === 'started' ? 'playing' : '½–½';
      const kind = lichess.ourVariant(game.variant) ? '' : ' · not supported here';
      button.textContent = `${side('white')} vs ${side('black')} · ${result} · ${game.speed}${game.opening ? ` · ${game.opening.name}` : ''}${kind}`;
      button.disabled = !!kind;
      button.onclick = () => loadFromLichess(game.id);
      return button;
    }));
  } catch (error) {
    message(error.status === 404 ?
      `Lichess would not list games for "${name}". Check the spelling, or paste a game link below instead.` : error.message);
  }
}

async function loadFromLichess(text) {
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

function loadFromPgn() {
  try {
    const parsed = parsePgn($('review-pgn').value);
    if (!parsed.sans.length) return message('No moves found in that text.');
    const variant = variantOf(parsed.headers);
    if (!variant) return message(`The variant "${parsed.headers.Variant}" is not supported here.`);
    open({ variant, startFen: parsed.headers.FEN || null, sans: parsed.sans, headers: parsed.headers, result: parsed.result, source: 'PGN' });
  } catch (error) {
    message(`That game could not be read: ${error.message}`);
  }
}

// record: { variant, startFen?, sans | ucis, headers, result }
function open(record, address) {
  stopAnalysis();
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
    startTurn: record.startFen ? record.startFen.split(' ')[1] : 'w',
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
    render();
  }).catch(() => { current.theory = { flags: [], names: [], opening: null, leftAt: null, missing: true }; });
}

// Everything known about move i that the grading needs
function factsFor(i) {
  const known = review.facts?.[i] ?? {};
  return { ...known, forced: known.legalCount === 1, book: !!review.theory?.flags[i] };
}

// ---------- the engine's view ----------

let task = null;
function stopAnalysis() {
  task?.cancel();
  task = null;
}

function analyse() {
  stopAnalysis();
  const current = review;
  current.items = [];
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
  task.done.then(() => { current.analysing = false; if (review === current) render(); }).catch(error => {
    current.analysing = false;
    if (error.message !== 'cancelled' && review === current) message(error.message);
  });
}

function turnAt(i) {
  const moves = review.game.moves;
  return i < moves.length ? moves[i].color : moves.length ? other(moves.at(-1).color) : review.startTurn;
}

// Grades for the moves whose before-and-after positions have both been scored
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
  render();
}
const step = delta => review && go(review.ply + delta);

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
  const here = moves[ply - 1];

  const item = review.items[ply];
  const arrow = item?.best && game.variant === 'standard' ? [{ from: item.best.slice(0, 2), to: item.best.slice(2, 4), color: ARROW }] : [];
  const badge = here && graded[ply - 1] ? [{ square: here.to, kind: graded[ply - 1].kind, text: ICONS[graded[ply - 1].kind], title: LABELS[graded[ply - 1].kind] }] : [];
  review.graded = graded;
  board.show({
    game: positionAfter(game, ply), orientation, movable: null,
    lastMove: here ? { from: here.from, to: here.to } : null, arrows: arrow, badges: badge,
  });

  const name = color => `${headers[color === 'w' ? 'White' : 'Black'] ?? (color === 'w' ? 'White' : 'Black')}` +
    (headers[color === 'w' ? 'WhiteElo' : 'BlackElo'] && headers[color === 'w' ? 'WhiteElo' : 'BlackElo'] !== '?' ?
      ` (${headers[color === 'w' ? 'WhiteElo' : 'BlackElo']})` : '');
  $('review-bottom-name').textContent = name(orientation);
  $('review-top-name').textContent = name(other(orientation));

  // Evaluation bar and note about the position
  const scored = review.items.filter(Boolean); // analysis proceeds in order
  const scores = whiteScores(scored, scored.map((_, i) => turnAt(i)));
  const white = scores[ply];
  const bar = $('eval-bar');
  bar.classList.toggle('flipped', orientation === 'b');
  bar.classList.toggle('waiting', white === undefined);
  $('eval-fill').style.height = `${white === undefined ? 50 : winPercent(white)}%`;
  $('eval-text').textContent = white === undefined ? '…' : showScore(white);

  const progress = $('review-progress');
  const total = moves.length + 1;
  progress.hidden = game.variant !== 'standard' || !review.analysing;
  progress.value = review.progress / total;

  const note = graded[ply - 1];
  let line = ply ? `${ply}. ${here.san}` : 'Start of the game';
  if (note) line = describe(ply, note);
  if (game.variant !== 'standard') line += ' (Engine grading is for standard chess.)';
  $('review-note').className = `status ${note ? `kind-${note.kind}` : ''}`;
  fitNote($('review-note'), line);

  showReport(graded, name);
  drawGraph(graded, scores);
  const list = [];
  moves.forEach((move, i) => {
    if (i % 2 === 0) list.push(Object.assign(document.createElement('span'), { textContent: `${i / 2 + 1}.` }));
    const button = document.createElement('button');
    const kind = graded[i]?.kind;
    button.className = `ply ${kind ?? ''}${i + 1 === ply ? ' current' : ''}`;
    button.title = kind ? LABELS[kind] : '';
    button.textContent = move.san + (kind ? SYMBOLS[kind] : '');
    button.onclick = () => go(i + 1);
    list.push(button);
  });
  $('review-moves').replaceChildren(...list);
  $('review-moves').querySelector('.current')?.scrollIntoView({ block: 'nearest' });
  for (const id of ['review-first', 'review-prev']) $(id).disabled = ply === 0;
  for (const id of ['review-next', 'review-last']) $(id).disabled = ply === moves.length;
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
  const head = `${Math.ceil(ply / 2)}${move.color === 'w' ? '.' : '…'} ${move.san}${SYMBOLS[note.kind]}`;
  const best = bestSan(ply - 1);
  // The engine's evaluation of its own choice, for White
  const bestEval = showScore(move.color === 'w' ? note.bestScore : -note.bestScore);
  const engine = best ? ` Top engine move: ${best} (${bestEval}).` : '';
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
    case 'missed': return `${head} Missed: there was something really good here, and this move let most of it go.${engine}`;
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
    default: return `${head} ${LABELS[note.kind]}: gives up ${note.loss.toFixed(0)}% winning chance.${engine}`;
  }
}


// The report: opening, how each side's moves rate, and the moments to look at
function showReport(graded, name) {
  const standard = review.game.variant === 'standard';
  $('review-report').hidden = !standard;
  if (!standard) return;
  const moves = review.game.moves;
  const done = graded.length === moves.length && moves.length > 0;
  const summary = graded.length ? summarize(graded, moves) : null;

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
      opening += `. Theory ended with ${Math.floor(known.leftAt / 2) + 1}${moves[known.leftAt].color === 'w' ? '.' : '…'} ${move.san}.${suggestion}`;
    } else opening += `. The whole game is theory.`;
  }
  $('report-opening').textContent = opening;
  $('report-white').textContent = name('w');
  $('report-black').textContent = name('b');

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
    if (kind === 'forced' && !white && !black) continue;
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
  const strongest = moments.filter(m => m.kind === 'mistake' || m.kind === 'blunder').sort((a, b) => b.loss - a.loss).slice(0, 5);
  const shown = [...moments.filter(m => m.kind === 'brilliant' || m.kind === 'great'), ...strongest].sort((a, b) => a.index - b.index);
  $('report-moments').replaceChildren(...shown.map(({ index, kind }) => {
    const move = moves[index];
    const button = document.createElement('button');
    button.className = `moment kind-${kind}`;
    button.append(Object.assign(document.createElement('i'), { className: 'badge', textContent: ICONS[kind] }),
      ` ${Math.floor(index / 2) + 1}${move.color === 'w' ? '.' : '…'} ${move.san}  ${LABELS[kind]}`);
    button.onclick = () => go(index + 1);
    return button;
  }));
  $('report-moments').hidden = !shown.length;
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
    if (['brilliant', 'great', 'mistake', 'missed', 'blunder'].includes(note.kind)) {
      parts.push(make('circle', { cx: x(i + 1), cy: y(i + 1), r: 3.5, class: `dot ${note.kind}` }));
    }
  });
  parts.push(make('line', { x1: x(review.ply), y1: 0, x2: x(review.ply), y2: height, class: 'graph-now' }));
  $('eval-graph').replaceChildren(...parts);
}
