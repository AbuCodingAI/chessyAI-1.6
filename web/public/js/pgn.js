// Reading and writing games: PGN text, and move lists for the review page.
import { Chess } from '/vendor/chess.js';
import { VariantGame } from './variants/rules.js';

const VARIANT_NAMES = { antichess: 'Antichess', crazyhouse: 'Crazyhouse', threecheck: 'Three-check' };
const NAME_TO_VARIANT = { antichess: 'antichess', crazyhouse: 'crazyhouse', 'three-check': 'threecheck', threecheck: 'threecheck',
  standard: 'standard', chess: 'standard', fromposition: 'standard' };
const quote = text => String(text).replace(/\\/g, '\\\\').replace(/"/g, '\\"');

// headers: { White, Black, ... }; sans: move list in SAN
export function buildPgn({ headers = {}, sans, result = '*', variant = 'standard' }) {
  const tags = { Event: 'Chessy game', Site: 'Chessy', ...headers, Result: result };
  if (variant !== 'standard') tags.Variant = VARIANT_NAMES[variant];
  const text = [];
  sans.forEach((san, i) => text.push(i % 2 ? san : `${i / 2 + 1}. ${san}`));
  return Object.entries(tags).map(([key, value]) => `[${key} "${quote(value)}"]`).join('\n') +
    `\n\n${text.join(' ')} ${result}\n`;
}

// A PGN with the review in it: a symbol (NAG) and a comment after each move that stands out, and the engine's
// evaluation after every move. notes[i]: { kind, loss }; evals[i]: the evaluation after move i for White, as text
// ("0.31", "#3"); bests[i]: the engine's move there, in SAN.
const NAGS = { brilliant: 3, great: 1, interesting: 5, inaccuracy: 6, mistake: 2, missed: 2, blunder: 4, worst: 4 };
const NAMES = { brilliant: 'Brilliant', great: 'Great move', interesting: 'Interesting move', inaccuracy: 'Inaccuracy', mistake: 'Mistake', missed: 'Missed', blunder: 'Blunder', worst: 'Worst move' };
export function buildAnnotatedPgn({ headers = {}, sans, result = '*', variant = 'standard', notes = [], evals = [], bests = [] }) {
  const tags = { Event: 'Chessy game', Site: 'Chessy', ...headers, Result: result, Annotator: 'Chessy engine review' };
  if (variant !== 'standard') tags.Variant = VARIANT_NAMES[variant];
  const text = [];
  let afterComment = false;
  sans.forEach((san, i) => {
    const note = notes[i];
    const parts = [];
    if (evals[i] !== undefined) parts.push(`[%eval ${evals[i]}]`);
    if (note && NAMES[note.kind]) {
      parts.push(`${NAMES[note.kind]}.`);
      if (['inaccuracy', 'mistake', 'missed', 'blunder', 'worst'].includes(note.kind) && bests[i]) parts.push(`Best was ${bests[i]}.`);
    }
    // a move after a comment needs its number again, also for Black
    const number = i % 2 === 0 ? `${i / 2 + 1}. ` : afterComment ? `${(i + 1) / 2}... ` : '';
    const nag = note && NAGS[note.kind] ? ` $${NAGS[note.kind]}` : '';
    text.push(`${number}${san}${nag}${parts.length ? ` {${parts.join(' ').replace(/[{}]/g, '')}}` : ''}`);
    afterComment = parts.length > 0;
  });
  return Object.entries(tags).map(([key, value]) => `[${key} "${quote(value)}"]`).join('\n') + `\n\n${text.join(' ')} ${result}\n`;
}

// First game of a PGN text: { headers, sans, result }
export function parsePgn(text) {
  const headers = {};
  const body = [];
  let started = false;
  for (const line of text.replace(/\r/g, '').split('\n')) {
    const tag = /^\s*\[(\w+)\s+"((?:[^"\\]|\\.)*)"\s*\]\s*$/.exec(line);
    if (tag) {
      if (started) break; // the next game begins
      headers[tag[1]] = tag[2].replace(/\\(["\\])/g, '$1');
    } else if (line.trim()) {
      started = true;
      body.push(line.replace(/;.*$/, ' ')); // a ; comment runs to the end of its line
    }
  }
  let movetext = body.join(' ').replace(/\{[^}]*\}/g, ' ');
  // Variations can nest
  for (let before = ''; before !== movetext;) {
    before = movetext;
    movetext = movetext.replace(/\([^()]*\)/g, ' ');
  }
  const sans = [];
  let result = headers.Result || '*';
  for (const token of movetext.split(/\s+/)) {
    if (!token || /^\$\d+$/.test(token)) continue;
    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(token)) { result = token; continue; }
    const move = token.replace(/^\d+\.+/, '').replace(/[!?]+$/, '');
    if (move && !/^\d+\.*$/.test(move)) sans.push(move);
  }
  return { headers, sans, result };
}

export function variantOf(headers) {
  const name = (headers.Variant || 'standard').toLowerCase();
  return NAME_TO_VARIANT[name] ?? null;
}

// A king moved onto its own rook (Chess960 style) means castling
function plainCastling(uci, piece, target) {
  if (piece?.type === 'k' && target?.type === 'r' && target.color === piece.color) {
    const file = uci[2] > uci[0] ? 'g' : 'c';
    return uci.slice(0, 2) + file + uci[3];
  }
  return uci;
}

// Moves of one game, with the game object to read positions from.
//   input: { variant, startFen, sans } or { variant, startFen, ucis }
// Returns { variant, startFen, moves: [{ san, uci, color, from, to }], fens } where fens
// (standard chess only) lists the position before the first move and after each move.
export function replay({ variant = 'standard', startFen = null, sans, ucis }) {
  const moves = [];
  const fens = [];
  if (variant === 'standard') {
    const game = startFen ? new Chess(startFen) : new Chess();
    fens.push(game.fen());
    for (const text of sans || ucis) {
      const move = sans ? game.move(text) : game.move(parseUci(game, text));
      moves.push({ san: move.san, uci: move.from + move.to + (move.promotion || ''), color: move.color, from: move.from, to: move.to });
      fens.push(game.fen());
    }
    return { variant, startFen, moves, fens };
  }
  if (startFen) throw new Error(`${VARIANT_NAMES[variant]} from a set position is not supported`);
  const game = new VariantGame(variant);
  for (const text of sans || ucis) {
    const move = sans ? game.moveSan(text) : game.moveUci(plainCastlingVariant(game, text));
    moves.push({ san: move.san, uci: move.lan, color: move.color, from: move.from, to: move.to });
  }
  return { variant, startFen, moves, fens: null };
}

function parseUci(game, text) {
  const uci = plainCastling(text, game.get(text.slice(0, 2)), game.get(text.slice(2, 4)));
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] };
}

function plainCastlingVariant(game, text) {
  if (text[1] === '@') return text;
  return plainCastling(text, game.get(text.slice(0, 2)), game.get(text.slice(2, 4)));
}

// The game object for the position after `ply` moves
export function positionAfter(replayed, ply) {
  if (replayed.fens) return new Chess(replayed.fens[ply]);
  const game = new VariantGame(replayed.variant);
  for (const move of replayed.moves.slice(0, ply)) game.moveUci(move.uci);
  return game;
}

// A game that has ended, as PGN
export function pgnOf(replayed, headers, result) {
  return buildPgn({ headers, sans: replayed.moves.map(m => m.san), result, variant: replayed.variant });
}

export { plainCastling };

// The games in a text with several (a Lichess study has one for each chapter): [{ title, text }]
export function splitGames(text) {
  const games = [];
  let current = [], sawMoves = false;
  for (const line of text.replace(/\r/g, '').split('\n')) {
    if (/^\s*\[Event\s/.test(line) && sawMoves) { games.push(current.join('\n')); current = []; sawMoves = false; }
    if (line.trim() && !/^\s*\[/.test(line)) sawMoves = true;
    current.push(line);
  }
  if (current.join('').trim()) games.push(current.join('\n'));
  return games.map((game, index) => {
    const tag = name => new RegExp(`^\\s*\\[${name}\\s+"([^"]*)"`, 'm').exec(game)?.[1];
    return { title: tag('ChapterName') ?? tag('Event') ?? `Chapter ${index + 1}`, text: game };
  });
}
