// Drills played out against Chessy from a given position. After each of your moves
// Chessy shows what it would have played, and moves can be taken back.
import { palette } from '../palette.js';
import { Chess } from '/vendor/chess.js';
import * as engine from '../engine.js';
import { winPercent, LABELS } from '../analysis.js';
import { sound } from '../store.js';


const parts = uci => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
const HOLD_MOVES = 12; // structure drills are judged after this many of your moves
const DRAW_MOVES = 25;

// Plays one position. options: { fen, color, goal: 'win'|'draw'|'hold', moves }
// buttons: extra buttons shown beside Take back
export function playOut(ui, board, options, buttons = []) {
  const { fen, goal = 'win' } = options;
  const color = options.color ?? new Chess(fen).turn();
  const session = { moves: [...(options.moves ?? [])], busy: false, over: false, hint: null, token: 0, start: null, judged: false, deadline: null };
  let showBest = true;

  const gameNow = () => {
    const game = new Chess(fen);
    for (const m of session.moves) game.move(parts(m));
    return game;
  };
  const myMoves = () => {
    const first = new Chess(fen).turn();
    return session.moves.filter((_, i) => (i % 2 === 0) === (first === color)).length;
  };

  function render() {
    if (!ui.alive()) return;
    const game = gameNow();
    const mine = game.turn() === color && !session.over && !session.busy;
    const last = session.moves.at(-1);
    board.show({
      game, orientation: color, movable: mine ? color : null, lastMove: last ? parts(last) : null,
      arrows: showBest && session.hint ? [{ ...session.hint, color: palette.good }] : [],
    });
    // At a set pace every move of yours has a time limit; the clock starts when it is your turn
    if (options.pace) {
      if (mine && !session.deadline) session.deadline = Date.now() + options.pace * 1000;
      if (!mine) session.deadline = null;
    }
    if (!session.over) ui.status(session.busy ? 'Chessy is thinking…' : mine ? `Your move${options.pace ? ` · ${options.pace} s` : ''}` : "Chessy's move");
    ui.buttons([
      { label: '↶ Take back', onClick: takeback, disabled: session.busy || !session.moves.length, id: 'drill-takeback' },
      { label: showBest ? 'Hide best move' : 'Show best move', onClick: () => { showBest = !showBest; render(); } },
      ...buttons,
    ]);
  }

  // How the time was spent, for the end of a game at a set pace
  function paceSummary() {
    const used = Object.entries(session.times ?? {}).filter(([index]) => +index < session.moves.length).map(([, seconds]) => seconds);
    if (!options.pace || !used.length) return '';
    const average = used.reduce((a, b) => a + b, 0) / used.length;
    return ` Your moves took ${average.toFixed(1)} s on average, the slowest ${Math.max(...used).toFixed(1)} s, of ${options.pace} s allowed.`;
  }

  function end(text, won) {
    text += paceSummary();
    session.over = true;
    ui.status('Finished');
    ui.say(text, !won);
    sound(won ? 'end' : 'wrong');
    render();
  }

  function judgeEnd(game) {
    if (game.isCheckmate()) {
      const won = game.turn() !== color;
      end(won ? 'Checkmate. Well done! 🎉' : 'Chessy checkmated you. Take back and try another way.', won);
    } else if (goal === 'draw') end('Draw. You held it! 🎉', true);
    else end('Draw. That was not enough: take back and try another way.', false);
  }

  async function reply(mine) {
    session.busy = true;
    render();
    const { move } = await engine.botMove({ bot: 'max', moves: session.moves, fen });
    if (mine !== session.token || !ui.alive()) return;
    session.moves.push(move);
    session.busy = false;
    sound('move');
    render();
    const game = gameNow();
    if (game.isGameOver()) judgeEnd(game);
  }

  async function onMove(move) {
    if (session.busy || session.over) return;
    const mine = session.token;
    const before = session.moves.slice();
    const game = gameNow();
    const played = game.move({ from: move.from, to: move.to, promotion: move.promotion });
    if (!played) return;
    const uci = played.from + played.to + (played.promotion || '');
    // At a set pace: how long this move took (its clock started when it became your turn)
    const used = options.pace && session.deadline ? Math.max(0, options.pace - (session.deadline - Date.now()) / 1000) : null;
    session.moves.push(uci);
    if (used !== null) (session.times ??= {})[session.moves.length - 1] = used;
    session.busy = true;
    session.hint = null;
    sound(played.captured ? 'capture' : 'move');
    render();
    ui.status('Checking your move…');
    try {
      const over = game.isGameOver();
      const [best, after] = await Promise.all([
        engine.evaluate({ fen, moves: before }),
        over ? null : engine.evaluate({ fen, moves: session.moves, nodes: 150000 }),
      ]);
      if (mine !== session.token || !ui.alive()) return;
      const score = after ? -after.score : game.isCheckmate() ? 32000 : 0;
      session.start ??= best.score;
      const loss = Math.max(0, winPercent(best.score) - winPercent(score));
      const grade = uci === best.best ? 'best' : loss < 3 ? 'excellent' : loss < 7 ? 'good' : loss < 12 ? 'inaccuracy' : loss < 20 ? 'mistake' : 'blunder';
      let text = `${LABELS[grade]}: that was Chessy's top move.`;
      if (grade !== 'best' && best.best && best.best !== 'none') {
        const board2 = new Chess(fen);
        for (const m of before) board2.move(parts(m));
        text = `${LABELS[grade]}. Chessy would have played ${board2.move(parts(best.best)).san}.`;
        session.hint = parts(best.best);
      }
      if (used !== null) text += ` (${used.toFixed(1)} s of ${options.pace} s)`;
      ui.say(text, ['inaccuracy', 'mistake', 'blunder'].includes(grade));
      if (over) { session.busy = false; judgeEnd(game); return; }

      const done = myMoves();
      if (goal === 'hold' && done >= HOLD_MOVES && !session.judged) {
        session.judged = true;
        const kept = score >= session.start - 100;
        ui.say(kept ? `${HOLD_MOVES} moves played and you kept your position. Well done! You can play on.` :
          `${HOLD_MOVES} moves played, and the position got worse by about ${((session.start - score) / 100).toFixed(1)}. Take back or try again.`, !kept);
        sound(kept ? 'end' : 'wrong');
      }
      if (goal === 'draw' && done >= DRAW_MOVES && score > -150) { session.busy = false; end(`You held for ${DRAW_MOVES} moves. 🎉`, true); return; }
      await reply(mine);
    } catch (error) {
      if (mine !== session.token) return;
      session.busy = false;
      ui.say(error.message, true);
      render();
    }
  }

  // Back to your last turn
  function takeback() {
    if (!session.moves.length) return;
    session.token++; // drop whatever the engine was doing
    session.busy = false;
    session.over = false;
    const undo = gameNow().turn() === color ? 2 : 1;
    session.moves.splice(Math.max(0, session.moves.length - undo));
    session.hint = null;
    ui.say('Move taken back.');
    render();
    if (gameNow().turn() !== color) reply(session.token).catch(e => ui.say(e.message, true));
  }

  if (options.pace) ui.every(250, () => {
    if (session.dead || session.over || !session.deadline) return;
    const left = Math.ceil((session.deadline - Date.now()) / 1000);
    if (left > 0) { ui.status(`Your move · ${left} s`); return; }
    session.deadline = null;
    end(`Out of time: you did not move within ${options.pace} seconds. You made ${myMoves()} moves in time. Take back or restart to try again.`, false);
  });
  board.onMove = onMove;
  render();
  if (gameNow().turn() !== color && !gameNow().isGameOver()) reply(session.token).catch(e => ui.say(e.message, true));
  return { stop: () => { session.token++; session.dead = true; } };
}

// Positions to play at a set pace: every move of yours has a time limit
const pace = {
  id: 'pace', icon: '⏳', title: 'Play at a set pace', summary: 'Play a position out against Chessy, with a time limit on every move of yours.', group: 'Vision and speed',
  start(ui, data) {
    const board = ui.board();
    const all = Object.entries(data.scenarios).flatMap(([kind, list]) => list.map(p => ({ ...p, kind })));
    let current = null;
    const selects = ui.selects([
      { id: 'pace', label: 'Seconds per move', options: [[5, '5'], [10, '10'], [20, '20'], [30, '30']], value: 10, onChange: () => play() },
      { id: 'position', label: 'Position', options: all.map((p, i) => [i, `${p.name}`]), onChange: () => play() },
    ]);
    function play() {
      current?.stop();
      const position = all[Number(selects.position.value)];
      ui.text(position.note);
      ui.say('');
      current = playOut(ui, board, { fen: position.fen, goal: position.goal ?? 'hold', pace: Number(selects.pace.value) },
        [{ label: 'Restart', onClick: play, primary: true }]);
      ui.stats([['Pace', `${selects.pace.value} s`], ['Goal', { win: 'Win', draw: 'Draw', hold: 'Keep it' }[position.goal ?? 'hold']]]);
    }
    play();
  },
};

// A drill that picks from a list of named positions
function positions(id, icon, title, summary, key, { goal = 'hold', chooseColor = false } = {}) {
  return {
    id, icon, title, summary, group: 'Play it out',
    start(ui, data) {
      const list = data.scenarios[key];
      const board = ui.board();
      let current = null;
      const selects = ui.selects([
        { id: 'position', label: 'Position', options: list.map((p, i) => [i, p.name]), onChange: () => play() },
        ...(chooseColor ? [{ id: 'color', label: 'You play', options: [['', 'Side to move'], ['w', 'White'], ['b', 'Black']], onChange: () => play() }] : []),
      ]);
      function play() {
        current?.stop();
        const position = list[Number(selects.position.value)];
        ui.text(position.note);
        ui.say('');
        const aim = position.goal ?? goal;
        current = playOut(ui, board, { fen: position.fen, goal: aim, color: selects.color?.value || undefined },
          [{ label: 'Restart', onClick: play, primary: true }]);
        ui.stats([['Goal', { win: 'Win', draw: 'Draw', hold: 'Keep it' }[aim]]]);
      }
      play();
    },
  };
}

// A position found by letting weak players play until one side is clearly ahead
function generated(id, icon, title, summary, losing) {
  return {
    id, icon, title, summary, group: 'Play it out',
    start(ui) {
      const board = ui.board();
      let current = null;
      let request = 0;
      const selects = ui.selects([
        { id: 'target', label: losing ? 'Deficit' : 'Advantage', options: [[2, losing ? '-2' : '+2'], [3, losing ? '-3' : '+3'], [4, losing ? '-4' : '+4']], value: losing ? 2 : 3 },
        { id: 'color', label: 'You play', options: [['', 'Either'], ['w', 'White'], ['b', 'Black']] },
      ]);
      async function fresh() {
        const mine = ++request;
        current?.stop();
        board.show({ game: new Chess(), orientation: 'w', movable: null });
        ui.status('Finding a position…');
        ui.say('');
        ui.buttons([{ label: 'New position', disabled: true, onClick: () => {} }]);
        const wanted = selects.color.value;
        // when defending, you take the side that is behind
        const winner = wanted && losing ? (wanted === 'w' ? 'b' : 'w') : wanted || undefined;
        try {
          const found = await engine.generatePosition({ target: Number(selects.target.value), color: winner });
          if (mine !== request || !ui.alive()) return;
          const color = losing ? (found.winner === 'w' ? 'b' : 'w') : found.winner;
          const amount = (found.advantage / 100).toFixed(1);
          ui.say(`You are ${color === 'w' ? 'White' : 'Black'}, about ${losing ? '-' : '+'}${amount}. ${losing ? 'Hold on: a draw is a success.' : 'Convert it!'}`);
          current = playOut(ui, board, { fen: found.fen, color, goal: losing ? 'draw' : 'win' },
            [{ label: 'New position', onClick: fresh, primary: true }]);
        } catch (error) {
          if (mine !== request) return;
          ui.say(error.message, true);
          ui.buttons([{ label: 'Try again', onClick: fresh, primary: true }]);
        }
      }
      fresh();
    },
  };
}

export const playDrills = [
  pace,
  generated('conversion', '🏁', 'Conversion', 'Start a winning position against Chessy and finish the job.', false),
  generated('defence', '🛡️', 'Defend a lost position', 'You are behind. Hold on for a draw, or better.', true),
  positions('endgame', '♔', 'Endgames', 'King and pawn endings, rook endings and the basic mates.', 'endgame', { goal: 'win' }),
  positions('closed', '🧱', 'Closed positions', 'Locked pawn structures: find the breaks and the good squares.', 'closed', { chooseColor: true }),
  positions('open', '🌪️', 'Open positions', 'Open lines and active pieces: every move counts.', 'open', { chooseColor: true }),
  positions('middlegame', '⚙️', 'Middlegames', 'Typical middlegames with a plan to carry out.', 'middlegame', { chooseColor: true }),
];
