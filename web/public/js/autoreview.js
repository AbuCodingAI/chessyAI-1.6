// After a sync: grade the player's latest Lichess games in the background and keep them for Insights.
import { Chess } from '/vendor/chess.js';
import * as engine from './engine.js';
import * as lichess from './lichess.js';
import * as chesscom from './chesscom.js';
import { replay, parsePgn } from './pgn.js';
import { ratingFrom, annotate, winPercent } from './analysis.js';
import { moveFacts, moveExtras } from './tactics.js';
import { loadOpenings, theory } from './openings.js';
import { reviews, saveReviews } from './store.js';
import { compactReview } from './insights-data.js';

const HOW_MANY = 3;
const NODES = 150000; // about 0.1 s a move: quick, and good enough for the trends Insights looks for
let running = false;

// Is the engine's best move in position i a sacrifice? (as in the Review page)
function bestIsSacrifice(game, items, cache, i) {
  const view = items[i];
  if (!view?.best || i > game.moves.length) return false;
  if (cache[i] !== undefined) return cache[i];
  try {
    const board = new Chess(game.fens[i]);
    const played = board.move({ from: view.best.slice(0, 2), to: view.best.slice(2, 4), promotion: view.best[4] });
    const facts = moveFacts([game.fens[i], board.fen()], [{ uci: view.best, color: played.color, from: played.from, to: played.to }])[0];
    return (cache[i] = !!facts.sacrifice && !facts.mate);
  } catch { return (cache[i] = false); }
}

async function gradeOne(record) {
  const game = replay({ variant: 'standard', startFen: null, sans: record.sans });
  if (game.moves.length < 10) return null;
  const items = [];
  await engine.analyseGame({ moves: game.moves.map(m => m.uci), nodes: NODES, onItem: item => { items[item.index] = item; } }).done;
  if (items.filter(Boolean).length !== game.moves.length + 1) return null;
  let facts = [];
  try { facts = moveFacts(game.fens, game.moves); } catch { /* grade without them */ }
  let book = null;
  try { book = theory(game.fens, await loadOpenings()); } catch { /* no opening names */ }
  const cache = [];
  const factsFor = i => {
    const known = facts[i] ?? {};
    let sacrifices = {};
    if (winPercent(items[i].score) - winPercent(-items[i + 1].score) >= 10) {
      sacrifices = { missedSacrifice: bestIsSacrifice(game, items, cache, i), allowedSacrifice: bestIsSacrifice(game, items, cache, i + 1) };
    }
    return { ...known, rating: ratingFrom(record.headers, game.moves[i]?.color), forced: known.legalCount === 1, book: !!book?.flags[i], ...sacrifices };
  };
  const notes = annotate(items, game.moves, game.moves.map((_, i) => factsFor(i)));
  const extras = moveExtras(game, items, notes, record.clocks);
  return compactReview({ game, headers: record.headers, result: record.result, notes, items, opening: book?.opening?.name, extras });
}

// Returns how many new games were added. onProgress(text) is optional.
export async function reviewLatest(name, onProgress = () => {}) {
  if (running) return 0;
  running = true;
  let added = 0;
  try {
    const recent = await lichess.recentGames(name, HOW_MANY * 3);
    const wanted = recent.filter(g => g.variant === 'standard' && g.status && !['created', 'started'].includes(g.status)).slice(0, HOW_MANY);
    for (const [n, summary] of wanted.entries()) {
      onProgress(`Grading your recent Lichess games (${n + 1} of ${wanted.length})…`);
      const record = await lichess.exportGame(summary.id);
      if (record.variant !== 'standard' || record.startFen) continue;
      const kept = await gradeOne(record);
      if (!kept || reviews.some(r => r.key === kept.key)) continue;
      reviews.push(kept);
      saveReviews();
      added++;
    }
  } finally { running = false; }
  return added;
}

// The same for a Chess.com player's latest standard games. Returns how many new games were added.
export async function reviewChesscom(name, onProgress = () => {}) {
  if (running) return 0;
  running = true;
  let added = 0;
  try {
    const recent = await chesscom.recentGames(name, HOW_MANY * 3);
    const wanted = recent.filter(g => g.rules === 'chess' && g.supported).slice(0, HOW_MANY);
    for (const [n, summary] of wanted.entries()) {
      onProgress(`Grading your recent Chess.com games (${n + 1} of ${wanted.length})…`);
      const parsed = parsePgn(summary.pgn);
      if (parsed.headers.FEN || !parsed.sans.length) continue;
      const kept = await gradeOne({ sans: parsed.sans, headers: parsed.headers, result: parsed.result, clocks: null });
      if (!kept || reviews.some(r => r.key === kept.key)) continue;
      reviews.push(kept);
      saveReviews();
      added++;
    }
  } finally { running = false; }
  return added;
}
