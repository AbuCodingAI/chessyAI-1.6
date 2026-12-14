// Drills about the board itself: finding squares, moving a piece across the board,
// and playing opening lines from memory.
import { Chess } from '/vendor/chess.js';
import { pieceElement } from '../board.js';
import { sound } from '../store.js';

const FILES = 'abcdefgh';
const ALL = [...FILES].flatMap(f => [1, 2, 3, 4, 5, 6, 7, 8].map(r => f + r));
const pick = list => list[Math.floor(Math.random() * list.length)];
const clock = seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

// 64 plain squares. pieces: { e4: element }. marks: { e4: 'css classes' }
function grid(element, { orientation = 'w', pieces = {}, marks = {}, labels = false, onClick }) {
  element.className = 'board';
  const squares = [];
  for (let row = 0; row < 8; row++) {
    for (let column = 0; column < 8; column++) {
      const file = orientation === 'w' ? column : 7 - column;
      const rank = orientation === 'w' ? 7 - row : row;
      const name = FILES[file] + (rank + 1);
      const square = document.createElement('button');
      square.type = 'button';
      square.className = `square ${(file + rank) % 2 ? 'light' : 'dark'} ${marks[name] ?? ''}`;
      square.dataset.square = name;
      if (pieces[name]) square.append(pieces[name]);
      if (labels && column === 0) square.append(Object.assign(document.createElement('i'), { className: 'rank', textContent: rank + 1 }));
      if (labels && row === 7) square.append(Object.assign(document.createElement('i'), { className: 'file', textContent: FILES[file] }));
      square.onclick = () => onClick?.(name);
      squares.push(square);
    }
  }
  element.replaceChildren(...squares);
}

const spotting = {
  id: 'squares', icon: '🎯', title: 'Square spotting', group: 'Vision and speed',
  summary: 'A square is named: click it. Three minutes, five minutes, or until three wrong clicks.',
  best: stats => `Best: ${Math.max(stats['squares-180'] ?? 0, stats['squares-300'] ?? 0, stats['squares-0'] ?? 0)}`,
  start(ui) {
    const element = ui.board(null, true);
    let run = null;
    const selects = ui.selects([
      { id: 'mode', label: 'Mode', options: [[180, '3 minutes'], [300, '5 minutes'], [0, 'Until 3 wrong']], onChange: () => ready() },
      { id: 'side', label: 'Seen from', options: [['w', 'White'], ['b', 'Black']], onChange: () => (run ? draw() : ready()) },
    ]);
    const draw = (marks = {}) => grid(element, { orientation: selects.side.value, marks, onClick: click });
    const stats = () => ui.stats([['Found', run?.found ?? 0], ['Wrong', run ? (run.limit ? run.wrong : `${run.wrong}/3`) : 0],
      [run && !run.limit ? 'Time' : 'Left', run ? clock(run.limit ? run.left : run.used) : '–'],
      ['Each', run?.found ? `${(run.used / run.found).toFixed(1)} s` : '–'], ['Best', ui.best(`squares-${selects.mode.value}`)]]);
    function ready() {
      run = null;
      draw();
      ui.status('');
      ui.say('');
      ui.buttons([{ label: 'Start', primary: true, onClick: begin, id: 'drill-start' }]);
      stats();
    }
    function begin() {
      const limit = Number(selects.mode.value);
      run = { limit, left: limit, used: 0, found: 0, wrong: 0, target: pick(ALL), over: false };
      draw();
      ui.say('');
      ui.status(`Find ${run.target}`);
      ui.buttons([{ label: 'Stop', onClick: () => finish('Stopped.') }]);
      stats();
    }
    function click(name) {
      if (!run || run.over) return;
      if (name === run.target) {
        run.found++;
        sound('move');
        ui.say('');
        run.target = pick(ALL.filter(s => s !== run.target));
        draw({ [name]: 'last' });
        ui.status(`Find ${run.target}`);
      } else {
        run.wrong++;
        sound('wrong');
        ui.say(`That was ${name}.`, true);
        if (!run.limit && run.wrong >= 3) finish('Three wrong clicks.');
      }
      stats();
    }
    function finish(reason) {
      if (!run || run.over) return;
      run.over = true;
      const record = ui.record(`squares-${run.limit}`, run.found);
      ui.status('Finished');
      ui.say(`${reason} You found ${run.found} squares.${record ? ' A new best! 🎉' : ''}`);
      ui.buttons([{ label: 'Again', primary: true, onClick: begin }]);
      stats();
    }
    ui.every(1000, () => {
      if (!run || run.over) return;
      run.used++;
      if (run.limit && --run.left <= 0) finish("Time's up.");
      else stats();
    });
    ready();
  },
};

// ---------- moving a piece across the board ----------

const STEPS = {
  n: [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]],
  b: [[1, 1], [1, -1], [-1, -1], [-1, 1]],
  r: [[1, 0], [0, -1], [-1, 0], [0, 1]],
};
STEPS.q = [...STEPS.b, ...STEPS.r];
const NAMES = { n: 'knight', b: 'bishop', r: 'rook', q: 'queen' };

export function reachable(piece, from, blocked) {
  const out = [];
  const file = FILES.indexOf(from[0]), rank = Number(from[1]) - 1;
  for (const [df, dr] of STEPS[piece]) {
    for (let n = 1; n < 8; n++) {
      const f = file + df * n, r = rank + dr * n;
      if (f < 0 || f > 7 || r < 0 || r > 7) break;
      const name = FILES[f] + (r + 1);
      if (blocked.has(name)) break;
      out.push(name);
      if (piece === 'n') break;
    }
  }
  return out;
}

// Breadth first: the shortest way from one square to another, as a list of squares
export function route(piece, from, to, blocked) {
  const before = new Map([[from, null]]);
  const queue = [from];
  while (queue.length) {
    const at = queue.shift();
    if (at === to) {
      const path = [];
      for (let s = to; s; s = before.get(s)) path.unshift(s);
      return path;
    }
    for (const next of reachable(piece, at, blocked)) {
      if (!before.has(next)) { before.set(next, at); queue.push(next); }
    }
  }
  return null;
}

const apart = (a, b) => Math.max(Math.abs(FILES.indexOf(a[0]) - FILES.indexOf(b[0])), Math.abs(a[1] - b[1]));

export function visionPuzzle(level) {
  for (;;) {
    const piece = pick(level === 1 ? ['q', 'r', 'b'] : ['q', 'r', 'b', 'n']);
    const from = pick(ALL), to = pick(ALL);
    if (apart(from, to) < 5) continue;
    const blocked = new Set();
    const count = level === 1 ? 4 : level === 2 ? 8 : 14;
    while (blocked.size < count) {
      const s = pick(ALL);
      if (s !== from && s !== to) blocked.add(s);
    }
    const path = route(piece, from, to, blocked);
    const moves = path ? path.length - 1 : 0;
    if (level === 1 ? moves === 1 : level === 2 ? moves === 2 || moves === 3 : moves >= 3) return { piece, from, to, blocked, moves, path };
  }
}

const vision = {
  id: 'vision', icon: '👁️', title: 'Chess vision', group: 'Vision and speed',
  summary: 'Take one piece right across the board, in as few moves as it can be done.',
  best: stats => `Best streak: ${stats.vision ?? 0}`,
  start(ui) {
    const element = ui.board(null, true);
    let puzzle, at, used, over, streak = 0, extra = {};
    const selects = ui.selects([{ id: 'level', label: 'Level', options: [[1, 'One move'], [2, 'Two or three moves'], [3, 'Long routes']], onChange: () => next() }]);
    const draw = () => {
      const pieces = Object.fromEntries([...puzzle.blocked].map(s => [s, pieceElement({ type: 'p', color: 'b' })]));
      pieces[at] = pieceElement({ type: puzzle.piece, color: 'w' });
      grid(element, { pieces, marks: { ...extra, [puzzle.to]: `${extra[puzzle.to] ?? ''} hint` }, labels: true, onClick: click });
      ui.stats([['Moves', `${used}/${puzzle.moves}`], ['Streak', streak], ['Best', ui.best('vision')]]);
    };
    function reset() { at = puzzle.from; used = 0; over = false; extra = {}; ui.say(''); draw(); }
    function next() {
      puzzle = visionPuzzle(Number(selects.level.value));
      ui.status(`Take the ${NAMES[puzzle.piece]} from ${puzzle.from} to ${puzzle.to} in ${puzzle.moves} move${puzzle.moves > 1 ? 's' : ''}`);
      ui.buttons([{ label: 'Start over', onClick: reset }, { label: 'Skip', primary: true, onClick: () => { streak = 0; next(); }, id: 'drill-next' }]);
      reset();
    }
    function click(name) {
      if (over || !reachable(puzzle.piece, at, puzzle.blocked).includes(name)) return;
      at = name;
      used++;
      sound('move');
      if (at === puzzle.to && used === puzzle.moves) {
        over = true;
        streak++;
        ui.record('vision', streak);
        ui.say('Well seen!');
        draw();
        ui.later(800, next);
        return;
      }
      // still possible in the moves that are left?
      const rest = route(puzzle.piece, at, puzzle.to, puzzle.blocked);
      if (!rest || used + rest.length - 1 > puzzle.moves) {
        over = true;
        streak = 0;
        sound('wrong');
        extra = Object.fromEntries(puzzle.path.map(s => [s, 'selected']));
        ui.say(`Too long a way. The shortest route: ${puzzle.path.join(' → ')}.`, true);
      }
      draw();
    }
    next();
  },
};

// ---------- opening lines ----------

const openings = {
  id: 'openings', icon: '📖', title: 'Opening trainer', group: 'Openings',
  summary: 'Play a main line from memory. You are told the moment you leave it.',
  start(ui, data) {
    const board = ui.board();
    let game, line, color, mistakes, token = 0;
    const selects = ui.selects([
      { id: 'line', label: 'Opening', options: Object.keys(data.openings).map(n => [n, n]), onChange: () => begin() },
      { id: 'color', label: 'You play', options: [['w', 'White'], ['b', 'Black']], onChange: () => begin() },
    ]);
    const show = (arrows = []) => {
      const last = game.history({ verbose: true }).at(-1);
      board.show({ game, orientation: color, movable: game.turn() === color ? color : null, lastMove: last ?? null, arrows });
      ui.stats([['Move', `${game.history().length}/${line.length}`], ['Mistakes', mistakes]]);
    };
    const advance = () => {
      if (game.history().length >= line.length) {
        ui.status('Line complete');
        ui.say(mistakes ? `Finished with ${mistakes} mistake${mistakes > 1 ? 's' : ''}. Try it again.` : 'Perfect, the whole line from memory! 🎉', !!mistakes);
        show();
        return;
      }
      ui.status(game.turn() === color ? 'Your move' : 'Replying…');
      show();
      if (game.turn() !== color) {
        const mine = token;
        ui.later(450, () => {
          if (mine !== token) return;
          game.move(line[game.history().length]);
          sound('move');
          advance();
        });
      }
    };
    function begin() {
      token++;
      game = new Chess();
      line = data.openings[selects.line.value].split(' ');
      color = selects.color.value;
      mistakes = 0;
      ui.say('');
      board.onMove = move => {
        const expected = line[game.history().length];
        const played = game.move({ from: move.from, to: move.to, promotion: move.promotion });
        if (played.san === expected) {
          ui.say('');
          sound('move');
          advance();
          return;
        }
        game.undo();
        mistakes++;
        sound('wrong');
        const right = new Chess(game.fen()).move(expected);
        ui.say(`The line goes ${expected} here.`, true);
        show([{ from: right.from, to: right.to }]);
      };
      ui.buttons([{ label: 'Restart', onClick: begin, primary: true }]);
      advance();
    }
    begin();
  },
};

export const boardDrills = [spotting, vision, openings];
