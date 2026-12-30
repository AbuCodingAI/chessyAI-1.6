// Puzzle drills: rush, a clock per move, mate patterns, "is there a tactic at
// all?" and "is this sacrifice any good?"
import { palette } from '../palette.js';
import { Chess } from '/vendor/chess.js';
import * as engine from '../engine.js';
import { winPercent } from '../analysis.js';
import { sound, markActive } from '../store.js';
import { playOut } from './play.js';

const parts = uci => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });

const pick = list => list[Math.floor(Math.random() * list.length)];
const sideName = color => color === 'w' ? 'White' : 'Black';

// Plays one puzzle on the board. onDone(true) when solved, onDone(false) at the
// first wrong move, which is followed by an arrow showing the right one.
export function runPuzzle(ui, board, puzzle, onDone) {
  const game = new Chess(puzzle.fen);
  const solver = game.turn();
  let step = 0, over = false, last = null, arrows = [];
  const show = () => board.show({ game, orientation: solver, lastMove: last, arrows, movable: over || step % 2 ? null : solver });
  const apply = uci => {
    const move = game.move(parts(uci));
    last = { from: move.from, to: move.to };
    step++;
    sound(game.isCheck() ? 'check' : move.captured ? 'capture' : 'move');
  };
  const finish = solved => {
    over = true;
    if (!solved) { arrows = [{ ...parts(puzzle.solution[step]), color: palette.good }]; sound('wrong'); }
    show();
    if (solved) markActive('puzzle');
    onDone(solved);
  };
  board.onMove = ({ from, to, promotion }) => {
    if (over) return;
    const uci = from + to + (promotion || '');
    const trial = new Chess(game.fen());
    trial.move({ from, to, promotion });
    if (uci !== puzzle.solution[step] && !trial.isCheckmate()) return finish(false);
    apply(uci);
    if (game.isCheckmate() || step >= puzzle.solution.length) return finish(true);
    show();
    ui.later(400, () => { if (!over) { apply(puzzle.solution[step]); show(); } });
  };
  show();
  return { solver, stop: () => { over = true; }, giveUp: () => { if (!over) finish(false); } };
}

const clock = seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

const rush = {
  id: 'rush', icon: '🚀', title: 'Puzzle rush', group: 'Tactics',
  summary: 'Solve as many as you can. They get harder; three mistakes end the run.',
  best: stats => `Best: ${Math.max(stats['rush-180'] ?? 0, stats['rush-300'] ?? 0, stats['rush-0'] ?? 0, stats['rush-storm'] ?? 0)}`,
  start(ui, data) {
    const board = ui.board();
    let run = null;
    const selects = ui.selects([{ id: 'mode', label: 'Mode', options: [[180, '3 minutes'], [300, '5 minutes'], [0, 'No clock'], ['storm', 'Storm: 3 minutes, combos add time, a miss costs 10 s']], onChange: () => ready() }]);
    const show = () => ui.stats([['Solved', run?.solved ?? 0], run?.storm ? ['Combo', run.combo] : ['Mistakes', `${run?.misses ?? 0}/3`],
      [run?.limit === 0 ? 'Time' : 'Left', run ? clock(run.limit ? run.left : run.used) : '–'], ['Best', ui.best(`rush-${selects.mode.value}`)]]);
    // Storm: a streak of correct answers earns time: 5 in a row +3 s, 12 +5 s, 20 +7 s, 30 +10 s
    const COMBO_BONUS = { 5: 3, 12: 5, 20: 7, 30: 10 };
    function ready() {
      run?.puzzle?.stop();
      run = null;
      board.show({ game: new Chess(), orientation: 'w', movable: null });
      ui.status('');
      ui.say('');
      ui.buttons([{ label: 'Start', primary: true, onClick: begin, id: 'drill-start' }]);
      show();
    }
    function begin() {
      const storm = selects.mode.value === 'storm';
      const limit = storm ? 180 : Number(selects.mode.value);
      // one puzzle from each step up the ladder, easiest first
      const size = 12;
      const ladder = [];
      for (let i = 0; i + size <= data.tactics.length; i += size) ladder.push(pick(data.tactics.slice(i, i + size)));
      run = { limit, left: limit, used: 0, solved: 0, misses: 0, ladder, at: 0, over: false, storm, combo: 0 };
      ui.buttons([{ label: 'Stop', onClick: () => finish('Run stopped.') }]);
      nextPuzzle();
    }
    function nextPuzzle() {
      if (!run || run.over) return;
      const puzzle = run.ladder[run.at++];
      if (!puzzle) return finish('You reached the top of the ladder! 🎉');
      const now = run;
      now.puzzle = runPuzzle(ui, board, puzzle, solved => {
        if (now !== run || now.over) return;
        if (solved) now.solved++; else now.misses++;
        let note = solved ? 'Solved!' : 'Wrong. The arrow shows the move.';
        if (now.storm) {
          if (solved) {
            now.combo++;
            const bonus = COMBO_BONUS[now.combo];
            if (bonus) { now.left += bonus; note += ` Combo ${now.combo}: +${bonus} s!`; }
          } else { now.combo = 0; now.left -= 10; note += ' -10 s.'; }
        }
        ui.say(note, !solved);
        show();
        if (!now.storm && now.misses >= 3) return finish('Three mistakes.');
        if (now.storm && now.left <= 0) return finish("Time's up.");
        ui.later(solved ? 500 : 1400, () => now === run && nextPuzzle());
      });
      ui.status(`${sideName(now.puzzle.solver)} to move · rating ${puzzle.rating}`);
      show();
    }
    function finish(reason) {
      if (!run || run.over) return;
      run.over = true;
      run.puzzle?.stop();
      const key = run.storm ? 'storm' : run.limit;
      const record = ui.record(`rush-${key}`, run.solved);
      const runs = ui.log(`rush-runs-${key}`, run.solved);
      ui.status('Run over');
      ui.say(`${reason} You solved ${run.solved}.${record ? ' A new best! 🎉' : ''} Your last runs: ${runs.join(', ')}.`);
      ui.buttons([{ label: 'Again', primary: true, onClick: begin }]);
      show();
    }
    ui.every(1000, () => {
      if (!run || run.over) return;
      run.used++;
      if (run.limit && --run.left <= 0) finish("Time's up.");
      else show();
    });
    ready();
  },
};

const timed = {
  id: 'time', icon: '⏱️', title: 'Against the clock', group: 'Vision and speed',
  summary: 'Find the best move in a few seconds. Ten positions, and your times at the end.',
  best: stats => `Best: ${stats.time ?? 0}/10`,
  start(ui, data) {
    const board = ui.board();
    let run = null;
    const selects = ui.selects([{ id: 'seconds', label: 'Seconds per puzzle', options: [[10, '10'], [20, '20'], [30, '30']], value: 20 }]);
    const pool = data.tactics.filter(p => p.rating < 1600);
    function begin() {
      run = { index: 0, solved: 0, times: [], limit: Number(selects.seconds.value), left: 0, puzzle: null };
      ask();
    }
    function ask() {
      if (run.index === 10) {
        run.puzzle = null;
        const average = run.times.reduce((a, b) => a + b, 0) / run.times.length;
        ui.record('time', run.solved);
        ui.status('Finished');
        ui.say(`${run.solved} of 10 solved, ${average.toFixed(1)} seconds on average.`);
        ui.buttons([{ label: 'Again', primary: true, onClick: begin }]);
        return;
      }
      run.index++;
      run.left = run.limit;
      run.started = Date.now();
      const now = run;
      now.waiting = false;
      ui.say('');
      now.puzzle = runPuzzle(ui, board, pick(pool), solved => {
        if (now !== run) return;
        now.waiting = true;
        const took = Math.min(now.limit, (Date.now() - now.started) / 1000);
        now.times.push(took);
        if (solved) now.solved++;
        ui.say(solved ? `Solved in ${took.toFixed(1)} s.` : now.left <= 0 ? 'Too slow. The arrow shows the move.' : 'Wrong. The arrow shows the move.', !solved);
        ui.stats([['Puzzle', `${now.index}/10`], ['Solved', now.solved], ['Last', `${took.toFixed(1)} s`]]);
        ui.later(1500, () => now === run && ask());
      });
      ui.status(`${sideName(now.puzzle.solver)} to move · ${now.left} s`);
      ui.buttons([{ label: 'Restart', onClick: begin }]);
    }
    ui.every(1000, () => {
      if (!run?.puzzle || run.waiting) return;
      run.left--;
      if (run.left <= 0) run.puzzle.giveUp();
      else ui.status(`${sideName(run.puzzle.solver)} to move · ${run.left} s`);
    });
    board.show({ game: new Chess(), orientation: 'w', movable: null });
    ui.buttons([{ label: 'Start', primary: true, onClick: begin, id: 'drill-start' }]);
  },
};

const mates = {
  id: 'mates', icon: '☠️', title: 'Checkmate patterns', group: 'Tactics',
  summary: 'Back rank, smothered, Arabian and other mating patterns.',
  start(ui, data) {
    const board = ui.board();
    const names = Object.keys(data.mates);
    let index = 0, current = null;
    const selects = ui.selects([{ id: 'pattern', label: 'Pattern', options: names.map(n => [n, n]), onChange: () => { index = 0; show(); } }]);
    function show() {
      current?.stop();
      const list = data.mates[selects.pattern.value];
      const puzzle = list[index % list.length];
      ui.say('');
      ui.stats([['Puzzle', `${index % list.length + 1}/${list.length}`], ['Rating', puzzle.rating]]);
      current = runPuzzle(ui, board, puzzle, solved => {
        ui.say(solved ? 'Checkmate!' : 'Not that one. The arrow shows the move: press Retry.', !solved);
      });
      ui.status(`${sideName(current.solver)} to move and mate`);
      ui.buttons([{ label: 'Retry', onClick: show }, { label: 'Next', primary: true, onClick: () => { index++; show(); }, id: 'drill-next' }]);
    }
    show();
  },
};

// The engine's verdict on a move: points of winning chance it gives up
async function cost(fen, uci) {
  const [best, after] = await Promise.all([
    engine.evaluate({ fen, moves: [] }), engine.evaluate({ fen, moves: [uci], nodes: 150000 }),
  ]);
  return { loss: Math.max(0, winPercent(best.score) - winPercent(-after.score)), best: best.best };
}

const QUIET_LOSS = 12; // points of winning chance a quiet move may give up and still count as keeping the position
const sanOf = (fen, uci) => new Chess(fen).move(parts(uci)).san;

const bluffs = {
  id: 'bluff', icon: '🎭', title: 'Tactic or bluff?', group: 'Tactics',
  summary: 'Some positions have a winning tactic and some have none. If there is none, say so and improve your position.',
  start(ui, data) {
    const board = ui.board();
    let score = 0, asked = 0, round = 0;
    const stats = () => ui.stats([['Right', score], ['Asked', asked]]);
    const next = () => {
      const mine = ++round;
      const tactic = Math.random() < 0.5;
      const item = pick(tactic ? data.tactics.filter(p => p.rating < 1900) : data.quiet);
      const game = new Chess(item.fen);
      const side = game.turn();
      let answered = false, improving = false;
      ui.say('');
      ui.status(`${sideName(side)} to move: play the tactic, or say there is none`);
      const done = (right, text) => {
        if (mine !== round) return;
        answered = true;
        asked++;
        if (right) score++;
        stats();
        ui.say(text, !right);
        sound(right ? 'end' : 'wrong');
        ui.buttons([{ label: 'Next position', primary: true, onClick: next, id: 'drill-next' }]);
      };
      const noTactic = () => {
        if (answered || improving) return;
        if (tactic) {
          board.show({ game, orientation: side, movable: null, arrows: [{ ...parts(item.solution[0]), color: palette.good }] });
          done(false, `There was a tactic: ${sanOf(item.fen, item.solution[0])}.`);
          return;
        }
        improving = true;
        ui.status('Right, no tactic. Now improve your position.');
        ui.buttons([]);
      };
      if (tactic) {
        const puzzle = runPuzzle(ui, board, item, solved => done(solved, solved ? 'You found the tactic!' : 'Not that. The arrow shows the tactic.'));
        void puzzle;
      } else {
        board.onMove = async move => {
          if (answered) return;
          answered = true; // no second move while the engine looks
          const uci = move.from + move.to + (move.promotion || '');
          const after = new Chess(item.fen);
          after.move(parts(uci));
          board.show({ game: after, orientation: side, movable: null, lastMove: parts(uci) });
          ui.status('Checking…');
          const { loss, best } = await cost(item.fen, uci);
          if (mine !== round || !ui.alive()) return;
          // The position is level: a move that keeps it level is fine. Only a move that gives a good part of it away is not.
          const kept = loss <= QUIET_LOSS;
          const better = loss > 3 && best !== uci ? ` ${sanOf(item.fen, best)} was better.` : '';
          if (improving) done(kept, kept ? `A good quiet move.${better}` : `That loses ground.${better}`);
          else done(kept, kept ? `There was no tactic here, and you kept the position sound.${better}` : `There was no tactic here, and that move gives ground away.${better}`);
        };
        board.show({ game, orientation: side, movable: side });
      }
      ui.buttons([{ label: 'No tactic', onClick: noTactic, primary: true, id: 'drill-none' }]);
    };
    stats();
    next();
  },
};

const sacrifices = {
  id: 'sacrifice', icon: '💥', title: 'Sacrifice trainer', group: 'Tactics',
  summary: 'Is the sacrifice sound, a bluff, or simply not needed? If it is sound, play it out.',
  start(ui, data) {
    const board = ui.board();
    let score = 0, asked = 0, current = null, last = null;
    const stats = () => ui.stats([['Right', score], ['Asked', asked]]);
    const verdicts = ['sound', 'bluff', 'unneeded'].filter(v => data.sacrifices.some(s => s.verdict === v));
    const next = () => {
      current?.stop();
      current = null;
      const wanted = pick(verdicts);
      const item = pick(data.sacrifices.filter(s => s.verdict === wanted && s !== last));
      last = item;
      const side = new Chess(item.fen).turn();
      const san = sanOf(item.fen, item.sac);
      board.onMove = () => {};
      board.show({ game: new Chess(item.fen), orientation: side, movable: null, arrows: [{ ...parts(item.sac), color: palette.bad }] });
      ui.status(`${sideName(side)} to move. What about ${san}?`);
      ui.say('');
      const answer = verdict => {
        const right = verdict === item.verdict;
        asked++;
        if (right) score++;
        stats();
        const truth = {
          sound: `${san} is a real sacrifice.`,
          bluff: `${san} is a bluff: it simply loses material. ${sanOf(item.fen, item.best)} was the move.`,
          unneeded: `${san} is not needed: ${sanOf(item.fen, item.best)} is clearly better.`,
        }[item.verdict];
        ui.say(`${right ? 'Correct.' : 'Not quite.'} ${truth}`, !right);
        sound(right ? 'end' : 'wrong');
        const onward = { label: 'Next position', primary: true, onClick: next, id: 'drill-next' };
        if (item.verdict === 'sound') {
          ui.buttons([{ label: 'Play it out', onClick: () => { current = playOut(ui, board, { fen: item.fen, color: side, moves: [item.sac], goal: 'hold' }, [onward]); } }, onward]);
        } else {
          board.show({ game: new Chess(item.fen), orientation: side, movable: null, arrows: [{ ...parts(item.best), color: palette.good }] });
          ui.buttons([onward]);
        }
      };
      ui.buttons([
        { label: 'Sound', onClick: () => answer('sound'), id: 'drill-sound' },
        { label: 'Bluff', onClick: () => answer('bluff'), id: 'drill-bluff' },
        { label: 'Not needed', onClick: () => answer('unneeded'), id: 'drill-unneeded' },
      ]);
    };
    stats();
    next();
  },
};


// The Woodpecker method: the same 50 puzzles, again and again, each cycle faster than the last. A puzzle
// you miss goes back to the end of the line, so a cycle only ends when all 50 are solved.
export const WOODPECKER_SIZE = 50;
// 50 puzzles spread evenly from the easiest to the hardest, the same ones for everybody
export function woodpeckerSet(tactics) {
  const sorted = [...tactics].sort((a, b) => a.rating - b.rating || (a.fen < b.fen ? -1 : 1));
  return Array.from({ length: Math.min(WOODPECKER_SIZE, sorted.length) }, (_, i) => sorted[Math.floor((i + 0.5) * sorted.length / WOODPECKER_SIZE)]);
}

const woodpecker = {
  id: 'woodpecker', icon: '🐦', title: 'Woodpecker', group: 'Tactics',
  summary: '50 puzzles, over and over. Each cycle should take less time than the last.',
  best: stats => stats.woodpecker?.length ? `Best cycle: ${clock(Math.min(...stats.woodpecker.map(c => c.seconds)))} · ${stats.woodpecker.length} done` : 'Practise',
  start(ui, data) {
    const board = ui.board();
    const set = woodpeckerSet(data.tactics);
    let run = null;
    const cycles = () => ui.best('woodpecker') || [];
    const show = () => {
      const done = cycles();
      ui.stats([['Solved', `${run ? run.solved : 0}/${set.length}`], ['Misses', run?.misses ?? 0], ['Time', run ? clock(run.seconds) : '–'],
        ['Cycle', done.length + (run ? 1 : 0)], ['Best', done.length ? clock(Math.min(...done.map(c => c.seconds))) : '–']]);
    };
    function ready() {
      run?.puzzle?.stop();
      run = null;
      board.show({ game: new Chess(), orientation: 'w', movable: null });
      ui.status('');
      const done = cycles();
      ui.say(done.length ? `Last cycle: ${clock(done[0].seconds)} with ${done[0].misses} miss${done[0].misses === 1 ? '' : 'es'}.` : 'Your first cycle sets the time to beat.');
      ui.buttons([{ label: 'Start a cycle', primary: true, onClick: begin, id: 'drill-start' }]);
      show();
    }
    function begin() {
      run = { queue: [...set], solved: 0, misses: 0, seconds: 0, puzzle: null, failed: false };
      ui.every(1000, () => { if (run && !run.over) { run.seconds++; show(); } });
      next();
    }
    function next() {
      run.puzzle?.stop();
      if (!run.queue.length) return finish();
      const puzzle = run.queue.shift();
      run.failed = false;
      ui.say('');
      ui.buttons([{ label: 'Skip (counts as a miss)', onClick: () => run.puzzle.giveUp() }]);
      run.puzzle = runPuzzle(ui, board, puzzle, solved => {
        if (solved) run.solved++;
        else { run.misses++; run.failed = true; run.queue.push(puzzle); } // back to the end of the line
        show();
        if (solved) ui.later(500, next);
        else {
          ui.say('Not that one. The arrow shows the move; this puzzle comes round again at the end.', true);
          ui.buttons([{ label: 'Next', primary: true, onClick: next, id: 'drill-next' }]);
        }
      });
      ui.status(`${sideName(run.puzzle.solver)} to move`);
      show();
    }
    function finish() {
      run.over = true;
      const result = { seconds: run.seconds, misses: run.misses };
      const before = cycles();
      const faster = !before.length || result.seconds < Math.min(...before.map(c => c.seconds));
      ui.log('woodpecker', result);
      ui.status('Cycle complete');
      ui.say(`${clock(result.seconds)} with ${result.misses} miss${result.misses === 1 ? '' : 'es'}${before.length ? (faster ? ': your fastest cycle yet.' : `. Your best is ${clock(Math.min(...before.map(c => c.seconds)))}.`) : '. That is the time to beat.'}`, false);
      ui.buttons([{ label: 'Another cycle', primary: true, onClick: begin, id: 'drill-start' }]);
      show();
    }
    ready();
  },
};

export const puzzleDrills = [rush, woodpecker, sacrifices, bluffs, mates, timed];
