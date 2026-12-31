// Checks the site's data against the chess rules, and that the browser engine runs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Chess } from 'chess.js';
import { VariantGame } from '../public/js/variants/rules.js';
import { chooseVariantMove } from '../public/js/variants/ai.js';
import { loadSite } from './load-site.mjs';

const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url));
const parts = uci => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });

// Lessons: every accepted answer is a legal move; mates really are mate
const source = read('public/js/lesson-data.js').toString().replace('export const', 'const');
const LESSONS = new Function(`${source}; return LESSONS;`)();
for (const lesson of LESSONS) {
  for (const [number, step] of lesson.steps.entries()) {
    for (const answer of step.answers) {
      const game = new Chess(step.fen);
      assert.doesNotThrow(() => game.move(parts(answer)), `${lesson.id} step ${number + 1}: ${answer}`);
      if (lesson.id === 'mates') assert.ok(game.isCheckmate(), `${lesson.id} step ${number + 1} is not mate`);
    }
  }
}
console.log(`lessons ok (${LESSONS.length})`);

// Puzzles: legal lines that end on the solver's move; mate puzzles end in mate
const puzzles = JSON.parse(read('public/data/puzzles.json'));
assert.ok(puzzles.length >= 40, 'too few puzzles');
assert.equal(new Set(puzzles.map(p => p.id)).size, puzzles.length, 'duplicate ids');
for (const puzzle of puzzles) {
  const game = new Chess(puzzle.fen);
  assert.equal(puzzle.solution.length % 2, 1, `puzzle ${puzzle.id} ends on the wrong side`);
  for (const move of puzzle.solution.filter((_, i) => i % 2 === 0)) {
    assert.ok(!move[4] || move[4] === 'q', `puzzle ${puzzle.id} needs an underpromotion`);
  }
  for (const move of puzzle.solution) assert.doesNotThrow(() => game.move(parts(move)), `puzzle ${puzzle.id}: ${move}`);
  const mate = puzzle.theme.match(/^Mate in (\d)/);
  if (mate) {
    assert.ok(game.isCheckmate(), `puzzle ${puzzle.id} does not end in mate`);
    assert.equal(puzzle.solution.length, 2 * mate[1] - 1, `puzzle ${puzzle.id} length`);
  }
}
console.log(`puzzles ok (${puzzles.length})`);

// Variants: replay games recorded with python-chess; legal moves and results
// must match in every position
const fingerprint = moves => {
  let value = 2166136261;
  for (const c of moves.sort().join(',')) value = Math.imul(value ^ c.charCodeAt(0), 16777619) >>> 0;
  return value;
};
const games = JSON.parse(read('test/variant-games.json'));
for (const [number, record] of games.entries()) {
  const game = new VariantGame(record.variant);
  for (const [i, move] of record.moves.entries()) {
    const where = `${record.variant} game ${number}, move ${i + 1}`;
    assert.equal(game.outcome(), null, `${where}: ended early`);
    assert.equal(fingerprint(game.moves().map(m => m.lan)), record.legal[i], `${where}: legal moves differ`);
    game.moveUci(move);
  }
  const end = game.outcome();
  assert.equal(end ? end.winner ?? 'draw' : null, record.result, `${record.variant} game ${number}: result`);
  while (game.undo());
  assert.equal(game.position.key(), new VariantGame(record.variant).position.key(), 'take back');
}
console.log(`variant rules ok (${games.length} games)`);

// Variant bots only ever answer with legal moves, and leave the game untouched
for (const variant of ['antichess', 'crazyhouse', 'threecheck']) {
  const game = new VariantGame(variant);
  for (let ply = 0; ply < 40 && !game.outcome(); ply++) {
    const key = game.position.key();
    const level = ply % 2 ? { depth: 2, spread: 120 } : { milliseconds: 30 };
    const move = chooseVariantMove(game, level);
    assert.equal(game.position.key(), key, `${variant}: search changed the position`);
    game.moveUci(move);
  }
}
console.log('variant bots ok');

// Grading a game
const analysis = await loadSite('analysis.js');
const { winPercent, annotate, summarize, showScore, moveAccuracy, classify, keyMoments, MATE, KINDS, performanceRating } = analysis;
assert.ok(Math.abs(winPercent(0) - 50) < 1e-9 && winPercent(300) > 75 && winPercent(300) < 80 && winPercent(-300) < 25);
assert.ok(winPercent(MATE - 3) > 99.9 && winPercent(-(MATE - 3)) < 0.1);
assert.equal(showScore(31), '+0.3');
assert.equal(showScore(-3), '+0.0'); // never "-0.0"
assert.equal(showScore(-120), '-1.2');
assert.equal(showScore(MATE - 5), '#3');
assert.equal(showScore(-(MATE - 1)), '-#1');
assert.deepEqual([MATE - 1, MATE - 2, MATE - 3, MATE - 4].map(showScore), ['#1', '#1', '#2', '#2']); // plies to mate -> moves
assert.ok(moveAccuracy(0) > 99.9 && moveAccuracy(30) < 30 && moveAccuracy(100) === 0);
{
  // Each case: the engine's view before the move, the move, the score of the move for the player, facts about it
  const view = (score, best, second) => ({ score, best, second: second === undefined ? null : { score: second, move: 'a2a3' } });
  const kind = (before, played, afterScore, facts = {}) => classify({ uci: played, color: 'w' }, before, { score: -afterScore }, facts).kind;
  const only = view(0, 'h5h7', -300); // the best move; every alternative loses a lot
  assert.equal(kind(only, 'h5h7', 0, { sacrifice: true }), 'brilliant');
  assert.equal(kind(only, 'h5h7', 0, { underpromotion: true }), 'brilliant');
  assert.equal(kind(only, 'h5h7', 0, {}), 'great');
  assert.equal(kind(only, 'h5h7', 0, { sacrifice: true, recapture: true }), 'brilliant'); // a recapture that gives up material still counts
  assert.equal(kind(only, 'h5h7', 0, { recapture: true }), 'best'); // a plain recapture is not great
  assert.equal(kind(only, 'h5h7', 0, { mate: true }), 'best'); // nor is giving mate
  // saving a lost game: a rook given up for stalemate is brilliant, but only if nothing else holds the draw
  assert.equal(kind(view(0, 'g5c5', -430), 'g5c5', 0, { sacrifice: true }), 'brilliant');
  assert.equal(kind(view(0, 'g5c5', -5), 'g5c5', 0, { sacrifice: true }), 'best');
  // a sacrifice that wins by force is brilliant even when other moves win as well
  const mating = view(MATE - 3, 'd5g8', 900);
  assert.equal(kind(mating, 'd5g8', MATE - 3, { sacrifice: true, lost: 9 }), 'brilliant');
  assert.equal(kind(view(MATE - 3, 'a1a2'), 'd5g8', MATE - 7, { sacrifice: true }), 'interesting'); // mate in 2 became mate in 4: not the top move, but a sacrifice that still mates
  assert.equal(kind(mating, 'd5g8', MATE - 3, { lost: 0 }), 'best');                    // no sacrifice
  assert.equal(kind(mating, 'd5g8', MATE - 3, { sacrifice: true, lost: 9, mate: true }), 'best');
  assert.equal(kind(view(900, 'd5g8', 850), 'd5g8', 900, { sacrifice: true }), 'brilliant'); // the top move keeps the advantage
  // brilliant moves get exponentially harder with the player's rating
  const edge = view(800, 'a1a2', 300);
  const brilliantAt = (rating, lost = 3) => kind(edge, 'a1a2', 800, { sacrifice: true, lost, rating });
  assert.equal(brilliantAt(600), 'brilliant');
  assert.equal(brilliantAt(1500), 'brilliant');
  assert.equal(brilliantAt(2800), 'great');          // the same sacrifice is not enough for a master
  assert.equal(brilliantAt(2800, 6), 'great');       // the lead over the next move is what is missing, not material
  assert.equal(kind(view(0, 'a1a2', -430), 'a1a2', 0, { sacrifice: true, lost: 2, rating: 2800 }), 'great'); // too little given up for a master: only a great move
  assert.equal(kind(view(0, 'a1a2', -900), 'a1a2', 0, { sacrifice: true, lost: 5, rating: 2800 }), 'brilliant'); // a huge lead and a piece and a pawn
  const strictAt = analysis.strictness;
  assert.ok(strictAt(600) === 0 && strictAt(3000) === 1);
  assert.ok(strictAt(2500) - strictAt(2000) > 2 * (strictAt(2000) - strictAt(1500))); // exponential: the steps get bigger
  assert.equal(kind(view(0, 'h5h7', -60), 'h5h7', 0, { sacrifice: true }), 'brilliant'); // the top move: other moves need not be bad
  assert.equal(kind(view(0, 'h5h7', -60), 'h5h7', 0, {}), 'best'); // without the sacrifice it is just best
  assert.equal(kind(view(0, 'h5h7', -60), 'a1a2', -15, { sacrifice: true }), 'brilliant'); // within 0.2 of the top move
  assert.equal(kind(view(0, 'h5h7', -60), 'a1a2', -35, { sacrifice: true }), 'good');      // further off: not brilliant
  assert.equal(kind(view(0, 'h5h7', -60), 'a1a2', -15, {}), 'excellent');                  // no sacrifice
  assert.equal(kind(view(0, 'h5h7', -300), 'h5h7', 0, { sacrifice: true, forced: true }), 'forced');
  assert.equal(kind(view(0, 'h5h7', -300), 'a1a2', -10, { book: true }), 'book');
  assert.equal(kind(view(-1200, 'h5h7', -1500), 'h5h7', -1200, { sacrifice: true }), 'best'); // already lost: nothing is "great"
  assert.equal(kind(view(MATE - 1, 'h6f7'), 'd6f7', MATE - 1), 'best'); // a different move that mates as fast
  assert.equal(kind(view(MATE - 1, 'h6f7'), 'd6f7', MATE), 'best');      // (the mating move leaves the opponent mated)
  assert.equal(kind(view(30, 'e2e4'), 'e2e4', 30), 'best');
  // a sacrifice that keeps the edge but was not the best move is interesting (!?)
  assert.equal(kind(view(MATE - 3, 'a1a2'), 'h5h7', 800, { sacrifice: true }), 'interesting'); // +8 instead of mate
  assert.equal(kind(view(MATE - 3, 'a1a2'), 'h5h7', MATE - 7, { sacrifice: true }), 'interesting'); // mate in 4 instead of mate in 2
  assert.equal(kind(view(3100, 'a1a2'), 'h5h7', 800, { sacrifice: true }), 'interesting');
  assert.equal(kind(view(800, 'a1a2'), 'h5h7', 100, { sacrifice: true }), 'missed'); // the edge is mostly gone: not interesting
  assert.equal(kind(view(3100, 'a1a2'), 'h5h7', 800, {}), 'good'); // not a sacrifice
  // up tons of material, giving back an exchange risks nothing: neither interesting nor brilliant
  assert.notEqual(kind(view(3100, 'a1a2'), 'h5h7', 800, { sacrifice: true, lost: 2, lead: 7 }), 'interesting');
  assert.notEqual(kind(only, 'h5h7', 0, { sacrifice: true, lost: 2, lead: 7 }), 'brilliant');
  assert.equal(kind(only, 'h5h7', 0, { sacrifice: true, lost: 5, lead: 2 }), 'brilliant'); // up 2, giving a rook leaves it behind: a real risk
  assert.equal(kind(only, 'h5h7', 0, { sacrifice: true, lost: 9, lead: 3 }), 'brilliant'); // up a knight, a queen sacrificed for mate: left at -6, a real risk
  // the worst move: a win thrown away for a mate against, or a queen hung in a level position
  assert.equal(kind(view(MATE - 1, 'a1a2'), 'h5h7', -(MATE - 2)), 'worst'); // +M1 to -M1
  assert.equal(kind(view(300, 'a1a2'), 'h5h7', -(MATE - 8)), 'worst');       // +3 to -M4
  assert.equal(kind(view(0, 'a1a2'), 'h5h7', -900, { lost: 9, lead: 0 }), 'worst'); // a queen hung in a level position
  assert.equal(kind(view(0, 'a1a2'), 'h5h7', -300, { lost: 3, lead: 0 }), 'blunder'); // a knight is a blunder, not the worst
  assert.notEqual(kind(view(-1500, 'a1a2'), 'h5h7', -(MATE - 8)), 'worst'); // already lost: nothing was thrown away
  // in check, with the other replies plainly bad: a rescue, great at most
  assert.equal(kind(only, 'h5h7', 0, { sacrifice: true, lost: 3, lead: 0, inCheck: true }), 'great');
  assert.equal(kind(view(0, 'h5h7', -20), 'h5h7', 0, { sacrifice: true, lost: 3, lead: 0, inCheck: true }), 'best'); // the others are not plainly bad: not even great
  assert.equal(kind(only, 'h5h7', 0, { sacrifice: true, lost: 3, lead: 0 }), 'brilliant'); // the same move out of check
  assert.equal(kind(view(620, 'a1a2'), 'h5h7', 400, { sacrifice: true, lost: 5, lead: -2 }), 'interesting'); // behind, sacrificing a rook, still winning
  // already crushing (about +11): giving back a queen only removes counterplay, so it is not interesting or brilliant
  assert.notEqual(kind(view(1100, 'a1a2'), 'h5h7', 700, { sacrifice: true, lost: 6, lead: 8 }), 'interesting');
  assert.notEqual(kind(view(1100, 'a1a2'), 'h5h7', 1100, { sacrifice: true, lost: 6, lead: 2 }), 'brilliant');
  assert.equal(kind(view(MATE - 3, 'a1a2'), 'd5g8', MATE - 7, { sacrifice: true, lost: 9, lead: 3 }), 'interesting'); // a sacrifice for mate still counts
  assert.equal(kind(view(620, 'a1a2'), 'h5h7', 250, { sacrifice: true, lost: 5, lead: -2 }), 'interesting'); // rook sac, +2.5 instead of +6.2: still winning, another move won more
  assert.equal(kind(view(620, 'a1a2'), 'h5h7', 120, { sacrifice: true, lost: 5, lead: -2 }), 'missed'); // but only +1.2: the win is mostly gone
  assert.equal(kind(view(3100, 'a1a2'), 'h5h7', 800, { sacrifice: true, lost: 1, lead: 0 }), 'good'); // a pawn offered is not enough for !?
  assert.equal(kind(view(30, 'e2e4'), 'd2d4', 15), 'excellent'); // gives up 0.15
  assert.equal(kind(view(30, 'e2e4'), 'd2d4', -5), 'good');      // gives up 0.35
  assert.equal(kind(view(0, 'e2e4'), 'd2d4', -60), 'inaccuracy'); // 0.6 from an equal position
  assert.equal(kind(view(600, 'e2e4'), 'd2d4', 540), 'good');     // 0.6, but the position stays won
  assert.equal(kind(view(0, 'e2e4'), 'd2d4', -120), 'mistake');
  assert.equal(kind(view(0, 'e2e4'), 'd2d4', -300), 'blunder');
  assert.equal(kind(view(MATE - 3, 'e2e4'), 'd2d4', 500), 'missed'); // a mate in 2 went unseen, but the game is still good
  assert.equal(kind(view(900, 'e2e4'), 'd2d4', 300), 'missed');       // +9 became +3
  assert.equal(kind(view(900, 'e2e4'), 'd2d4', -300), 'blunder');     // +9 became -3: the game is gone
  assert.equal(kind(view(250, 'e2e4'), 'd2d4', 100), 'mistake');      // not enough was on offer to be a miss
  assert.equal(kind(view(0, 'e2e4'), 'd2d4', -(MATE - 2)), 'blunder'); // allowing mate
  // not finding a sacrifice is only a miss, and costs half
  assert.equal(kind(view(0, 'e2e4'), 'd2d4', -300, { missedSacrifice: true }), 'missed');
  assert.equal(kind(view(0, 'e2e4'), 'd2d4', -120, { missedSacrifice: true }), 'missed');
  assert.equal(kind(view(0, 'e2e4'), 'd2d4', -60, { missedSacrifice: true }), 'inaccuracy'); // small slips stay as they are
  assert.equal(kind(view(0, 'e2e4'), 'd2d4', -300, { allowedSacrifice: true }), 'mistake'); // the punishment was a sacrifice
  assert.equal(kind(view(0, 'e2e4'), 'd2d4', -120, { allowedSacrifice: true }), 'mistake');
  {
    const graded = facts => classify({ uci: 'd2d4', color: 'w' }, view(0, 'e2e4'), { score: 300 }, facts);
    assert.ok(graded({ missedSacrifice: true }).accuracy > graded({}).accuracy + 10);
  }
  assert.ok(KINDS.includes('brilliant') && KINDS.includes('book') && KINDS.includes('missed'));

  // a whole game: White blunders on move 3, Black's reply is not best but still wins
  const items = [
    { score: 20, best: 'e2e4' }, { score: -20, best: 'e7e5' }, { score: 30, best: 'g1f3' },
    { score: 900, best: 'd8h4' }, { score: -900, best: 'a1a2' },
  ];
  const moves = [{ uci: 'e2e4', color: 'w' }, { uci: 'e7e5', color: 'b' }, { uci: 'f1a6', color: 'w' }, { uci: 'g8f6', color: 'b' }];
  const notes = annotate(items, moves, [{ book: true }, { book: true }]);
  assert.deepEqual(notes.map(n => n.kind), ['book', 'book', 'blunder', 'excellent']);
  assert.ok(notes[2].loss > 15 && notes[2].cp > 800);
  const summary = summarize(notes, moves);
  assert.equal(summary.w.counts.blunder, 1);
  assert.equal(summary.w.counts.book, 1);
  assert.equal(summary.b.counts.excellent, 1);
  assert.ok(summary.w.accuracy > 0 && summary.w.accuracy < 60 && summary.b.accuracy > 99);
  assert.deepEqual(keyMoments(notes), [{ index: 2, kind: 'blunder', loss: notes[2].loss }]);
  assert.deepEqual(keyMoments([{ kind: 'interesting', loss: 2 }, { kind: 'good', loss: 0 }]), [{ index: 0, kind: 'interesting', loss: 2 }]); // !? is a key moment
}
{
  const row = (kind, accuracy, n) => Array.from({ length: n }, () => ({ kind, accuracy }));
  assert.equal(performanceRating(row('best', 100, 20)), 3200);
  assert.ok(performanceRating(row('good', 85, 20)) > performanceRating(row('mistake', 60, 20)));
  assert.equal(performanceRating(row('best', 100, 5)), null); // too few moves to say
  assert.equal(performanceRating(row('book', 100, 30)), null); // book moves say nothing
  // a strong player's one slip in a short game does not erase what is known about them
  {
    const game = [...row('best', 98, 9), ...row('blunder', 28, 1)];
    const alone = performanceRating(game), anchored = performanceRating(game, 2800);
    assert.ok(alone < 1900 && anchored > alone + 500 && anchored < 2800, `${alone} ${anchored}`);
    const long = [...row('best', 98, 80), ...row('blunder', 28, 1)];
    assert.ok(performanceRating(long, 2800) > 2400);
    assert.equal(performanceRating(row('best', 100, 5), 2800), null);
  }
  // two blunders among nine decent moves is a bad game, not a beginner's one
  const short = [...row('best', 95, 9), ...row('blunder', 3, 2)];
  assert.ok(analysis.gameAccuracy(short) > 50 && analysis.gameAccuracy(short) < 65);
  assert.ok(performanceRating(short) >= 600 && performanceRating(short) <= 1100);
  // while one in a long game still costs something
  assert.ok(analysis.gameAccuracy([...row('best', 95, 29), ...row('blunder', 0, 1)]) < 85);
}
console.log('grading ok');

// Export and import of your data
{
  const { buildExport, parseImport } = await loadSite('data.js');
  const fake = { chessProfile: '{"username":"Me"}', chessReviews: '[1,2]', lichessAuth: '{"token":"SECRET"}', chessBackgroundImage: 'data:xxx' };
  const storage = { getItem: key => fake[key] ?? null };
  const text = buildExport(storage, new Date('2026-01-02T03:04:05Z'));
  assert.ok(!text.includes('SECRET') && !text.includes('data:xxx'), 'the login and the picture stay out');
  const { entries, count } = parseImport(text);
  assert.equal(count, 2);
  assert.deepEqual(JSON.parse(entries.chessProfile), { username: 'Me' });
  assert.throws(() => parseImport('not json'), /not a Chessy data file/);
  assert.throws(() => parseImport('{"format":"other","data":{}}'), /not a Chessy data file/);
  assert.throws(() => parseImport(JSON.stringify({ format: 'chessy-data', version: 9, data: { chessProfile: {} } })), /newer/);
  assert.throws(() => parseImport(JSON.stringify({ format: 'chessy-data', version: 1, data: { somethingElse: 1 } })), /nothing in it/);
  assert.equal(Object.keys(parseImport(JSON.stringify({ format: 'chessy-data', version: 1, data: { chessProfile: {}, lichessAuth: { token: 'x' } } })).entries).join(), 'chessProfile'); // unknown keys are ignored
  // an annotated PGN keeps the moves and adds the review
  const { buildAnnotatedPgn, parsePgn } = await loadSite('pgn.js');
  const pgn = buildAnnotatedPgn({ headers: { White: 'A', Black: 'B' }, sans: ['e4', 'e5', 'Nf3', 'Nc6'], result: '1-0',
    notes: [{ kind: 'best' }, { kind: 'blunder' }, { kind: 'brilliant' }, { kind: 'good' }], evals: ['0.30', '2.10', '2.20', '2.00'], bests: ['e4', 'd5', 'Nf3', 'Nc6'] });
  assert.match(pgn, /1\. e4 \{\[%eval 0\.30\]\} 1\.\.\. e5 \$4 \{\[%eval 2\.10\] Blunder\. Best was d5\.\}/);
  assert.deepEqual(parsePgn(pgn).sans, ['e4', 'e5', 'Nf3', 'Nc6']); // and it can still be read back
  // the backup reminder: quiet for little data, loud for a lot that was never saved or has grown since
  const { backupReminder, dataSize } = await loadSite('data.js');
  const mem = values => ({ getItem: key => values[key] ?? null });
  const day = n => new Date(Date.UTC(2026, 0, 1 + n));
  const big = 'x'.repeat(40000);
  assert.equal(backupReminder(mem({ chessReviews: 'xx' }), day(0)), null);
  assert.match(backupReminder(mem({ chessReviews: big }), day(0)), /not saved a backup/);
  const saved = { chessReviews: big, chessBackup: JSON.stringify({ at: day(0).toISOString(), size: dataSize(mem({ chessReviews: big })) }) };
  assert.equal(backupReminder(mem(saved), day(30)), null); // nothing new since
  const grown = { ...saved, chessHistory: 'y'.repeat(25000) };
  assert.equal(backupReminder(mem(grown), day(3)), null);  // too soon
  assert.match(backupReminder(mem(grown), day(10)), /10 days ago/);
  assert.equal(backupReminder(mem({ ...grown, chessBackup: JSON.stringify({ ...JSON.parse(grown.chessBackup), snoozed: day(15).toISOString() }) }), day(10)), null); // snoozed
  console.log('data ok');
}

// Insights: what reviewed games add up to
{
  const { phaseOf, metrics, takeaways, playerNames, compactReview, nextBox, dueIn, streak, weeklySummary } = await loadSite('insights-data.js');
  // streaks: days in a row, counted back from today, or from yesterday when today is still empty
  assert.equal(streak(['2026-03-08', '2026-03-09', '2026-03-10'], new Date(2026, 2, 10)), 3);
  assert.equal(streak(['2026-03-08', '2026-03-09'], new Date(2026, 2, 10)), 2);
  assert.equal(streak(['2026-03-07', '2026-03-09'], new Date(2026, 2, 10)), 1);
  assert.equal(streak([], new Date(2026, 2, 10)), 0);
  assert.equal(weeklySummary([], 'Me').todo.length, 1);
  assert.equal(phaseOf('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 0), 'o');
  assert.equal(phaseOf('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 30), 'm');
  assert.equal(phaseOf('8/5k2/8/8/3K4/8/R7/8 w - - 0 60', 10), 'e');
  // a move: [side, kind, loss, accuracy, hopeless, phase, white eval in tens of centipawns]
  const game = (name, at, result, moves, opening = 'Italian Game: Giuoco Piano') => ({ key: `${name}${at}`, at, white: name, black: 'Rival', date: '', result, opening, moves, mistakes: [] });
  const good = Array.from({ length: 12 }, (_, i) => [i % 2, 'best', 0, 100, 0, i < 4 ? 'o' : 'm', 0]);
  const wonThenLost = [...good.slice(0, 6), ...Array.from({ length: 6 }, (_, i) => [i % 2, 'good', 1, 95, 0, 'm', 60])]; // white is +6.0 and then...
  const records = [game('Me', 1, '1-0', wonThenLost), game('Me', 2, '0-1', wonThenLost, 'Sicilian Defense'), game('Me', 3, '1-0', wonThenLost), game('Other', 4, '1/2-1/2', good)];
  assert.deepEqual(playerNames(records).slice(0, 2), ['Rival', 'Me']); // Rival is in all four games
  const m = metrics(records, 'Me');
  assert.equal(m.games, 3);
  assert.equal(m.wonCount, 3);
  assert.ok(Math.abs(m.conversion - 66.67) < 0.1, 'won two of three winning positions');
  assert.equal(m.openings[0].name, 'Italian Game');
  assert.equal(m.openings[0].games, 2);
  assert.ok(takeaways(m).some(line => /winning positions/.test(line)));
  assert.equal(metrics(records, 'Nobody').games, 0);
  assert.deepEqual(m.daring, { brilliant: 0, interesting: 0 });
  const dared = [game('Me', 5, '1-0', [[0, 'brilliant', 0, 100, 0, 'm', 50], [1, 'good', 0, 99, 0, 'm', 50], [0, 'interesting', 4, 80, 0, 'm', 50], ...good.slice(3)])];
  assert.deepEqual(metrics(dared, 'Me').daring, { brilliant: 1, interesting: 1 });
  assert.ok(takeaways(metrics(dared, 'Me')).some(line => /1 brilliant and 1 interesting/.test(line)));
  // black sees the evaluation from its own side
  const asBlack = metrics([{ ...records[0], white: 'Rival', black: 'Me', result: '0-1' }], 'Me');
  assert.equal(asBlack.lostCount, 1); // +6.0 for white is -6.0 for black
  assert.equal(asBlack.wonCount, 0);
  assert.equal(asBlack.resilience, null);
  assert.equal(nextBox(0, true), 1);
  assert.equal(nextBox(3, true), 4);
  assert.equal(nextBox(3, false), 0);
  assert.equal(dueIn(0), 86400000);
  // a whole game shrinks to its essentials
  const { replay } = await loadSite('pgn.js');
  const played = replay({ sans: 'e4 e5 Nf3 Nc6'.split(' ') });
  const notes = played.moves.map(() => ({ kind: 'best', loss: 0, accuracy: 100, hopeless: false, best: 'e2e4' }));
  notes[3] = { kind: 'blunder', loss: 20, accuracy: 10, hopeless: false, best: 'f1c4' };
  const items = Array.from({ length: 5 }, () => ({ score: 30 }));
  const record = compactReview({ game: played, headers: { White: 'A', Black: 'B' }, result: '1-0', notes, items });
  assert.equal(record.moves.length, 4);
  assert.deepEqual(record.moves[0], [0, 'best', 0, 100, 0, 'o', -3, '', '', null]);
  // with extras: the piece, what was missed and the clock
  const withExtras = compactReview({ game: played, headers: { White: 'A', Black: 'B' }, result: '1-0', notes, items, extras: [{ piece: 'n', theme: 'mate', left: 41.5 }] });
  assert.deepEqual(withExtras.moves[0].slice(7), ['n', 'mate', 41.5]);
  assert.deepEqual(record.mistakes.map(x => [x.ply, x.best, x.side]), [[3, 'f1c4', 1]]);
  console.log('insights ok');
}

// Facts about moves: sacrifices, underpromotions, recaptures
{
  const { moveFacts } = await loadSite('tactics.js');
  const { replay: play } = await loadSite('pgn.js');
  const fried = play({ sans: 'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Nxd5 Nxf7'.split(' ') });
  const facts = moveFacts(fried.fens, fried.moves);
  assert.deepEqual(facts.map(f => f.sacrifice), [false, false, false, false, false, false, false, false, false, false, true]); // Nxf7 gives a knight for a pawn
  assert.equal(facts[9].recapture, true);  // ...Nxd5 takes back on d5
  assert.equal(facts[8].recapture, false); // exd5 starts the exchange
  assert.equal(facts[0].legalCount, 20);
  const opera = play({ sans: 'e4 e5 Nf3 d6 d4 Bg4 dxe5 Bxf3 Qxf3 dxe5 Bc4 Nf6 Qb3 Qe7 Nc3 c6 Bg5 b5 Nxb5 cxb5 Bxb5+ Nbd7 O-O-O Rd8 Rxd7 Rxd7 Rd1 Qe6 Bxd7+ Nxd7 Qb8+ Nxb8 Rd8#'.split(' ') });
  const operaFacts = moveFacts(opera.fens, opera.moves);
  assert.equal(operaFacts[30].sacrifice, true, "Morphy's queen sacrifice 16.Qb8+");
  assert.equal(operaFacts[10].sacrifice, false); // 6.Bc4 is an ordinary move
  assert.equal(operaFacts[11].underpromotion, false);
  assert.equal(operaFacts[32].mate, true); // 17.Rd8#
  assert.equal(operaFacts[30].mate, false);
  // Qg8+ Rxg8 Nf7#: a queen sacrificed for smothered mate
  const smothered = play({ startFen: 'r4r1k/2qn2pp/p2N3N/3Q4/8/4B3/1P3PPP/R4RK1 w - - 0 22', ucis: ['d5g8', 'f8g8', 'h6f7'] });
  const smotheredFacts = moveFacts(smothered.fens, smothered.moves);
  assert.ok(smotheredFacts[0].sacrifice && smotheredFacts[0].lost >= 3 && !smotheredFacts[0].mate);
  assert.equal(smotheredFacts[1].legalCount, 1); // Black has only the capture
  assert.ok(smotheredFacts[2].mate);
  // a rook given up so that taking it is stalemate (Black to move, otherwise lost)
  for (const [fen, uci] of [['k7/2Q5/2K5/6r1/8/8/8/8 b - - 0 1', 'g5c5'], ['8/1K6/8/8/1Q6/r7/8/k7 b - - 0 1', 'a3b3'], ['k7/6r1/8/8/2Q5/8/8/2K5 b - - 0 1', 'g7c7']]) {
    const trap = play({ startFen: fen, ucis: [uci] });
    const [fact] = moveFacts(trap.fens, trap.moves);
    assert.ok(fact.sacrifice && fact.lost === 5, `stalemate trap ${uci}`);
  }
  const under = play({ startFen: '8/P7/8/8/8/8/k7/7K w - - 0 1', ucis: ['a7a8n'] });
  assert.equal(moveFacts(under.fens, under.moves)[0].underpromotion, true);
  const queen = play({ startFen: '8/P7/8/8/8/8/k7/7K w - - 0 1', ucis: ['a7a8q'] });
  assert.equal(moveFacts(queen.fens, queen.moves)[0].underpromotion, false);
}
console.log('move facts ok');

// Opening theory
{
  const { makeBook, theory, positionKey, bookMoves } = await loadSite('openings.js');
  const book = makeBook(JSON.parse(read('public/data/openings.json')));
  const afterE4 = bookMoves('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', book).map(m => m.san);
  assert.ok(afterE4.slice(0, 4).includes('e5') && afterE4.slice(0, 4).includes('c5'), `book replies to 1.e4: ${afterE4}`);
  const { replay: play } = await loadSite('pgn.js');
  const of = text => { const r = play({ sans: text.split(' ') }); return theory(r.fens, book); };
  const ruy = of('e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O');
  assert.ok(ruy.flags.every(Boolean) && ruy.leftAt === null && /^Ruy Lopez/.test(ruy.opening.name) && ruy.opening.eco.startsWith('C9'));
  assert.equal(ruy.names[0].name, "King's Pawn Game"); // each named position along the way
  assert.ok(ruy.names.some(n => n && /Ruy Lopez/.test(n.name)));
  const najdorf = of('e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6');
  assert.ok(/Najdorf/.test(najdorf.opening.name), najdorf.opening.name);
  // it leaves theory at the first unusual move, and stays out of it
  const odd = of('e4 e5 Qh5 Nc6 Bc4 Nf6 Qxf7');
  assert.deepEqual(odd.flags, [true, true, true, true, true, false, false]);
  assert.equal(odd.leftAt, 5);
  assert.ok(/Wayward Queen/.test(odd.opening.name));
  // the same position reached by another move order is still recognised
  const a = of('d4 Nf6 c4 e6 Nc3 Bb4'), b = of('c4 e6 d4 Nf6 Nc3 Bb4');
  assert.ok(a.flags.every(Boolean) && /Nimzo-Indian/.test(a.opening.name) && /Nimzo-Indian/.test(b.opening.name));
  assert.equal(positionKey('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'), positionKey('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 5 9'));
}
console.log('opening theory ok');

// PGN in and out, replayed with each variant's rules
const { buildPgn, parsePgn, replay, positionAfter, variantOf, plainCastling } = await loadSite('pgn.js');
{
  const text = `[Event "Test"]\n[White "Anna"]\n[Black "Bo \\"B\\""]\n[Result "1-0"]\n\n1. e4 {[%clk 0:03:00]} e5 $1 2. Nf3 (2. Bc4 Nc6) 2... Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 ; comment\n6. Re1 b5 7. Bb3 d6 8. c3 O-O 1-0\n`;
  const parsed = parsePgn(text);
  assert.equal(parsed.headers.White, 'Anna');
  assert.equal(parsed.headers.Black, 'Bo "B"');
  assert.equal(parsed.result, '1-0');
  assert.equal(parsed.sans.length, 16);
  assert.equal(parsed.sans[8], 'O-O');
  const played = replay({ sans: parsed.sans });
  assert.equal(played.moves[8].uci, 'e1g1');
  assert.equal(positionAfter(played, 4).fen().split(' ')[0], 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R');
  const again = parsePgn(buildPgn({ headers: parsed.headers, sans: played.moves.map(m => m.san), result: '1-0' }));
  assert.deepEqual(again.sans, parsed.sans);
  assert.equal(again.headers.Black, 'Bo "B"');
  assert.equal(replay({ ucis: played.moves.map(m => m.uci) }).moves.map(m => m.san).join(), parsed.sans.join());
  // Chess960-style castling (king onto rook) means ordinary castling
  assert.equal(plainCastling('e1h1', { type: 'k', color: 'w' }, { type: 'r', color: 'w' }), 'e1g1');
  assert.equal(plainCastling('e8a8', { type: 'k', color: 'b' }, { type: 'r', color: 'b' }), 'e8c8');
  assert.equal(plainCastling('e1e2', { type: 'k', color: 'w' }, undefined), 'e1e2');
  assert.throws(() => replay({ sans: ['e4', 'e4'] }));
}
for (const record of games.filter((_, i) => i % 9 === 0)) {
  // every recorded variant game survives a trip through SAN and back
  const first = replay({ variant: record.variant, ucis: record.moves });
  const second = replay({ variant: record.variant, sans: first.moves.map(m => m.san) });
  assert.equal(second.moves.map(m => m.uci).join(), record.moves.join(), `${record.variant}: SAN round trip`);
  const pgn = parsePgn(buildPgn({ sans: first.moves.map(m => m.san), variant: record.variant }));
  assert.equal(variantOf(pgn.headers), record.variant);
  assert.deepEqual(pgn.sans, first.moves.map(m => m.san));
}
console.log('pgn ok');

// Positions from FENs: crazyhouse pockets, three-check counts, ordinary positions
const { gameFromFen } = await loadSite('fen-game.js');
{
  const zh = gameFromFen('r1bqkb1r/pppp1ppp/2n2n2/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR[Pn] b KQkq - 0 3');
  assert.deepEqual([zh.pocket('w').p, zh.pocket('b').n, zh.turn(), zh.get('e4').type], [1, 1, 'b', 'p']);
  const promoted = gameFromFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKB~NR[] w KQkq - 0 1');
  assert.deepEqual([promoted.get('f1').type, promoted.get('g1').type, promoted.get('h1').type], ['b', 'n', 'r']);
  const tc = gameFromFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 3+2 0 1');
  assert.deepEqual([tc.checks('w'), tc.checks('b')], [1, 0]);
  // The bottom rank is not a pocket (horde has no white king, so chess.js refuses it)
  const horde = gameFromFen('rnbqkbnr/pppppppp/8/1PP2PP1/PPPPPPPP/PPPPPPPP/PPPPPPPP/PPPPPPPP w kq - 0 1');
  assert.deepEqual([horde.pocket('w').p, horde.pocket('b').p, horde.get('a1').type], [0, 0, 'p']);
  const slashed = gameFromFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR/Pp w KQkq - 0 1');
  assert.deepEqual([slashed.pocket('w').p, slashed.pocket('b').p, slashed.get('h1').type], [1, 1, 'r']);
  const plain = gameFromFen('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2');
  assert.equal(plain.moves().length, 29);
}
console.log('positions ok');

// Lichess helpers: the sign-in challenge, game links, streaming lines
const { challengeFor, gameIdFrom, ndjson, ourVariant, lichessVariant } = await loadSite('lichess.js');
assert.equal(await challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'); // RFC 7636
assert.equal(gameIdFrom('https://lichess.org/q7ZvsdUF/black#12'), 'q7ZvsdUF');
assert.equal(gameIdFrom('lichess.org/q7ZvsdUFabcd'), 'q7ZvsdUF');
assert.equal(gameIdFrom(' q7ZvsdUF '), 'q7ZvsdUF');
assert.equal(gameIdFrom('Magnus'), null);
assert.deepEqual([ourVariant('threeCheck'), ourVariant('horde'), ourVariant('fromPosition'), lichessVariant('threecheck')], ['threecheck', null, 'standard', 'threeCheck']);
{
  const chunks = ['{"a":1}\n\n{"b"', ':2}\n{"c":3}', '\n'];
  const body = new ReadableStream({ start(c) { for (const x of chunks) c.enqueue(new TextEncoder().encode(x)); c.close(); } });
  const seen = [];
  for await (const line of ndjson(body)) seen.push(line);
  assert.deepEqual(seen, [{ a: 1 }, { b: 2 }, { c: 3 }]);
}
console.log('lichess helpers ok');

// Engine: loads its network and finds a mate in one
let wasm;
const view = () => new DataView(wasm.memory.buffer);
const system = new Proxy({
  clock_time_get: (c, p, at) => { view().setBigUint64(at, BigInt(Date.now()) * 1000000n, true); return 0; },
  environ_sizes_get: (count, size) => { view().setUint32(count, 0, true); view().setUint32(size, 0, true); return 0; },
}, { get: (known, name) => known[name] || (() => 0) });
({ instance: { exports: wasm } } = await WebAssembly.instantiate(read('public/engine/chessy.wasm'), { wasi_snapshot_preview1: system }));
wasm._initialize?.();
const buffer = () => new Uint8Array(wasm.memory.buffer, wasm.buffer_address(), 1 << 20);
const network = read('public/engine/chessy.nnue');
buffer().set(network);
assert.equal(wasm.load_network(network.length), 1, 'network did not load');
const request = new TextEncoder().encode('6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1\n');
buffer().set(request);
const length = wasm.search_position(request.length, 4, 0, 0);
assert.match(new TextDecoder().decode(buffer().slice(0, length)), /^e1e8 /);
console.log('engine ok');

// Trainers: the vision puzzles and the data the drills use
globalThis.localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };
globalThis.window ??= {};
{
  const { reachable, route, visionPuzzle } = await loadSite('drills/board.js');
  assert.equal(route('r', 'a1', 'h8', new Set()).length, 3);       // a rook needs two moves
  assert.equal(route('b', 'a1', 'h8', new Set()).length, 2);       // a bishop needs one
  assert.equal(route('b', 'a1', 'h8', new Set(['d4'])).length > 2, true);
  assert.equal(route('b', 'a1', 'a2', new Set()), null);           // wrong colour
  assert.deepEqual(reachable('n', 'a1', new Set(['b3'])), ['c2']);
  for (const level of [1, 2, 3]) {
    const puzzle = visionPuzzle(level);
    assert.equal(puzzle.path.length - 1, puzzle.moves);
    assert.ok(level === 1 ? puzzle.moves === 1 : puzzle.moves >= 2);
  }

  const data = JSON.parse(read('public/data/drills.json'));
  const move = (game, uci) => game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  assert.ok(data.tactics.length >= 500 && data.quiet.length >= 10);
  for (const puzzle of [...data.tactics, ...Object.values(data.mates).flat()]) {
    const game = new Chess(puzzle.fen);
    for (const uci of puzzle.solution) move(game, uci);
  }
  for (const list of Object.values(data.mates)) {
    for (const puzzle of list) {
      const game = new Chess(puzzle.fen);
      for (const uci of puzzle.solution) move(game, uci);
      assert.ok(game.isCheckmate(), `mate puzzle ${puzzle.fen}`);
    }
  }
  for (const item of data.sacrifices) {
    assert.ok(['sound', 'bluff', 'unneeded'].includes(item.verdict));
    move(new Chess(item.fen), item.sac);
    move(new Chess(item.fen), item.best);
    assert.equal(item.verdict === 'sound', item.sac === item.best);
  }
  for (const position of Object.values(data.scenarios).flat()) assert.ok(!new Chess(position.fen).isGameOver(), position.name);
  for (const line of Object.values(data.openings)) {
    const game = new Chess();
    for (const san of line.split(' ')) assert.equal(game.move(san).san, san);
  }
}
console.log('trainers ok');

// Every time control offered for a Lichess seek must be rapid or slower
{
  const html = String(read('public/index.html'));
  const select = html.slice(html.indexOf('id="seek-time"'), html.indexOf('</select>', html.indexOf('id="seek-time"')));
  const controls = [...select.matchAll(/value="(\d+)\+(\d+)"/g)];
  assert.ok(controls.length >= 5);
  for (const [, minutes, increment] of controls) assert.ok(minutes * 60 + 40 * increment >= 480, `${minutes}+${increment}`);
}
console.log('seek times ok');

// captured pieces beside the names in live games
{
  const { capturedNotes } = await loadSite('material.js');
  const g = new Chess();
  for (const m of ['e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qxg2']) g.move(m);
  const fromMoves = capturedNotes(g, { history: g.history({ verbose: true }) });
  assert.equal(fromMoves.w, '♟︎');        // White took one pawn: no lead
  assert.equal(fromMoves.b, '♟︎♟︎ +1');    // Black took two
  assert.deepEqual(capturedNotes(new Chess()), { w: '', b: '' });
  const winning = new Chess('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKB1R w KQkq - 0 1'); // White has no knight on g1
  assert.equal(capturedNotes(winning).b, '♞ +3');
  console.log('captured ok');
}

// the book of the strongest bots: every line is legal, and Black does not answer 1.d4, 1.c4 or 1.Nf3 with ...Nf6
{
  const { REPERTOIRE } = await loadSite('bots.js');
  for (const line of REPERTOIRE) {
    const g = new Chess();
    for (const san of line) assert.ok(g.move(san), `${line.join(' ')}: ${san} is illegal`);
    if (line[0] !== 'e4') assert.notEqual(line[1], 'Nf6', `${line.join(' ')} answers with Nf6 at once`);
  }
  assert.ok(REPERTOIRE.length >= 15);
  console.log('repertoire ok');
}

// the variants have a FEN too (the board uses it to know when a position changed)
{
  const { VariantGame } = await loadSite('variants/rules.js');
  assert.equal(new VariantGame('antichess').fen(), 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1');
  const zh = new VariantGame('crazyhouse');
  assert.equal(zh.fen(), 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR[] w KQkq - 0 1');
  for (const san of ['e4', 'd5', 'exd5']) zh.moveSan(san);
  assert.match(zh.fen(), /\[P\] b KQkq - 0 2$/); // White holds the captured pawn
  assert.equal(new VariantGame('threecheck').fen(), 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 3+3 0 1');
  console.log('variant fen ok');
}

// Explaining the better move
{
  const { explainMove } = await loadSite('tactics.js');
  // White to play: Qxf7# is mate in one; Nc3 is not
  const fen = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
  assert.match(explainMove(fen, 'b1c3', 'h5f7', 31999), /checkmate in one/);
  // a free knight on d5: taking it wins material that a quiet move does not
  const free = 'rnbqkb1r/pppppppp/8/3n4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 3';
  assert.match(explainMove(free, 'a2a3', 'e4d5', 250), /wins a knight or bishop/);
  assert.equal(explainMove(free, 'e4d5', 'e4d5', 250), '');
}

// Insights extras: pieces, themes, time trouble, mistake types, the plan
{
  const { metrics, mistakeTypes, trainingPlan, takeaways } = await loadSite('insights-data.js');
  const { typicalAccuracy } = await loadSite('analysis.js');
  assert.ok(typicalAccuracy(1300) > 79 && typicalAccuracy(1300) < 81);
  const move = (kind, piece, left, theme = '') => [0, kind, kind === 'blunder' ? 25 : 0, kind === 'blunder' ? 20 : 95, 0, 'm', 0, piece, theme, left];
  const moves = [...Array.from({ length: 12 }, () => move('good', 'n', 100)), ...Array.from({ length: 10 }, () => move('good', 'q', 20)),
    move('blunder', 'q', 15, 'mate'), move('blunder', 'q', 12, 'material'), move('blunder', 'q', 10, 'mate'), move('blunder', 'n', 90)];
  const record = { key: 'k', at: 100, white: 'Me', black: 'R', date: '', result: '0-1', opening: '', moves, mistakes: [] };
  const m = metrics([record, { ...record, key: 'k2', at: 200 }], 'Me');
  assert.equal(m.pieces.find(p => p.type === 'q').bad, 6);
  assert.deepEqual([m.themes.mate, m.themes.material], [4, 2]);
  assert.ok(m.time.troubleRate > m.time.calmRate);
  assert.ok(takeaways(m).some(line => /queen/.test(line)));
  const types = mistakeTypes([record, { ...record, key: 'k2', at: 200 }], 'Me', {});
  assert.equal(types[0].id, 'q-m');
  assert.equal(types[0].count, 6);
  assert.equal(mistakeTypes([record], 'Me', { 'q-m': 150 }).find(t => t.id === 'q-m').since, 0); // fixed after that game: none since
  assert.equal(mistakeTypes([record, { ...record, key: 'k2', at: 200 }], 'Me', { 'q-m': 150 }).find(t => t.id === 'q-m').since, 3); // and it came back
  assert.ok(trainingPlan(m, types).some(item => item.drill === 'mates'));
}

// Studies: positions with notes, shared as a link
{
  const study = await loadSite('study-data.js');
  const db = { list: [], last: null };
  const first = study.addEntry(db, { fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', title: 'Start', note: 'Hello ☺' });
  assert.equal(first.name, 'My study');                 // the first position makes a study
  study.addEntry(db, { fen: '8/8/8/4k3/8/8/2Q5/4K3 w - - 0 1', title: 'Queen ending', note: '' });
  assert.equal(db.list.length, 1);                      // and the next one goes in the same study
  assert.equal(db.list[0].entries.length, 2);
  assert.throws(() => study.addEntry(db, { fen: 'not a fen' }), /not a position/);
  const link = study.encode(db.list[0]);
  assert.match(link, /^[A-Za-z0-9_-]+$/);               // safe in an address
  const back = study.decode(link);
  assert.equal(back.name, 'My study');
  assert.equal(back.entries[0].note, 'Hello ☺');        // notes with other alphabets survive
  assert.equal(back.entries.length, 2);
  assert.throws(() => study.decode('###'), /not a study/);
  assert.throws(() => study.decode(study.encode({ name: 'x', entries: [{ fen: 'bad', title: '', note: '' }] })), /no positions/);
  const shared = study.addShared(db, back);
  assert.equal(db.list.length, 2);                      // a shared study is added, never merged or replaced
  assert.notEqual(shared.id, db.list[0].id);
  console.log('study ok');
}

// "You played here": your moves from a position, across the games you reviewed
{
  const { buildIndex, movesFrom } = await loadSite('my-moves.js');
  const game = (white, black, result, sans) => ({ white, black, result, sans });
  const records = [
    game('Me', 'A', '1-0', 'e4 e5 Nf3 Nc6 Bb5'),
    game('Me', 'B', '1-0', 'e4 c5 Nf3 d6 d4'),
    game('Me', 'C', '0-1', 'e4 e5 Nf3 Nc6 Bc4'),
    game('D', 'Me', '1-0', 'd4 d5 c4 e6'),
    game('Me', 'E', '1/2-1/2', 'd4 Nf6'),
    { white: 'Me', black: 'F', result: '1-0' },     // reviewed before the moves were kept: skipped
    game('G', 'H', '1-0', 'e4 e5'),                 // not my game
  ];
  const index = buildIndex(records, 'Me');
  const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  assert.deepEqual(movesFrom(index, start), [
    { san: 'e4', n: 3, win: 2, draw: 0, loss: 1 },
    { san: 'd4', n: 1, win: 0, draw: 1, loss: 0 },
  ]);
  // only my own moves count, not what the opponent replied
  assert.equal(movesFrom(index, 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1').length, 0);
  // the same position reached by another move order is the same position
  const after = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
  assert.deepEqual(movesFrom(index, after).map(m => [m.san, m.n]), [['Bb5', 1], ['Bc4', 1]]);
  // as Black: the moves after White's
  assert.equal(movesFrom(index, 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1')[0].san, 'd5');
  console.log('my moves ok');
}

// Lichess studies and arenas: links, chapters
{
  const lichessApi = await loadSite('lichess.js');
  assert.deepEqual(lichessApi.studyIdFrom('https://lichess.org/study/AbCdEfGh'), { id: 'AbCdEfGh', chapter: null });
  assert.deepEqual(lichessApi.studyIdFrom('lichess.org/study/AbCdEfGh/12345678?x=1'), { id: 'AbCdEfGh', chapter: '12345678' });
  assert.equal(lichessApi.studyIdFrom('https://lichess.org/q7ZvsdUF'), null);   // a game, not a study
  const { splitGames, parsePgn } = await loadSite('pgn.js');
  const two = '[Event "Study: One"]\n[ChapterName "Lucena"]\n\n1. e4 e5 *\n\n[Event "Study: Two"]\n\n1. d4 d5 2. c4 *\n';
  const chapters = splitGames(two);
  assert.deepEqual(chapters.map(c => c.title), ['Lucena', 'Study: Two']);
  assert.deepEqual(parsePgn(chapters[1].text).sans, ['d4', 'd5', 'c4']);         // each chapter reads as its own game
  assert.equal(splitGames('[Event "Only"]\n\n1. e4 *').length, 1);
  console.log('study links ok');
}

// Titles: GM purple, IM blue, FM red, CM green, shown as a badge in front of the name
{
  const { splitTitle, titleKind, titled } = await loadSite('titles.js');
  assert.deepEqual(splitTitle('GM Hikaru (3200)'), ['GM', 'Hikaru (3200)']);
  assert.deepEqual(splitTitle('WFM someone'), ['WFM', 'someone']);
  assert.deepEqual(splitTitle('GMoney (1500)'), [null, 'GMoney (1500)']);   // a name that only starts with the letters
  assert.deepEqual(['GM', 'IM', 'FM', 'CM', 'WGM', 'BOT'].map(titleKind), ['gm', 'im', 'fm', 'cm', 'gm', 'bot']);
  assert.equal(titled('IM', 'x'), 'IM x');
  assert.equal(titled(undefined, 'x'), 'x');
  console.log('titles ok');
}

// Quantum Chess
{
  const q = await loadSite('quantum/rules.js');
  const { chooseMove } = await loadSite('quantum/ai.js');
  const at = q.squareIndex;
  const move = (from, to) => ({ kind: 'move', from: at(from), to: at(to) });
  const put = pieces => {
    const state = q.newGame();
    state.board.fill(null);
    for (const [name, code] of Object.entries(pieces)) state.board[at(name)] = { c: code[0], t: code.slice(1), group: null, p: 1, real: true, moved: true };
    return state;
  };
  const names = (state, from) => q.targets(state, at(from)).map(q.squareName).sort();

  // pawns teleport through pawns, and nothing else
  assert.deepEqual(names(put({ e2: 'wp', e3: 'bp' }), 'e2'), ['e4', 'e5']);
  assert.deepEqual(names(put({ e4: 'wp', e5: 'wp', e6: 'bp' }), 'e4'), ['e7']);
  assert.deepEqual(names(put({ e2: 'wp', e3: 'bn' }), 'e2'), []);

  // quark movement, forward being towards the other side
  assert.deepEqual(names(put({ d6: 'wup' }), 'd6'), ['a6', 'b6', 'c6', 'd7', 'd8', 'e6', 'f6', 'g6', 'h6']);
  assert.deepEqual(names(put({ d3: 'bup' }), 'd3'), ['a3', 'b3', 'c3', 'd1', 'd2', 'e3', 'f3', 'g3', 'h3']);
  assert.deepEqual(names(put({ d3: 'wdown' }), 'd3'), ['a3', 'b3', 'c3', 'd1', 'd2', 'e3', 'f3', 'g3', 'h3']);
  assert.deepEqual(names(put({ d7: 'wtop' }), 'd7'), ['c8', 'd8', 'e8']);
  assert.deepEqual(names(put({ d2: 'wbottom' }), 'd2'), ['c1', 'd1', 'e1']);
  assert.deepEqual(names(put({ a1: 'wcharm', b5: 'bn' }), 'a1'), ['b4', 'g5']);
  assert.equal(names(put({ d4: 'wstrange' }), 'd4').length, 8);

  // split: the owner picks the real square; missing gives nothing, finding it takes the piece
  let state = q.play(q.newGame(), { kind: 'split', from: at('g1'), to: [at('f3'), at('h3')], real: at('f3') }).state;
  assert.equal(state.board[at('h3')].p, 0.5);
  assert.equal(q.members(state, state.board[at('f3')].group).length, 2);
  const attack = put({ d1: 'wr', a8: 'bk', h1: 'wk' });
  Object.assign(attack, { turn: 'b' });
  attack.board[at('h8')] = { c: 'b', t: 'n', group: null, p: 1, real: true, moved: true };
  const split = q.play(attack, { kind: 'split', from: at('h8'), to: [at('g6'), at('f7')], real: at('f7') }).state;
  split.board[at('g1')] = { ...split.board[at('d1')] };
  split.board[at('d1')] = null;
  const miss = q.play(split, move('g1', 'g6')).state;
  assert.equal(miss.board[at('g6')].t, 'r', 'the attacker still moves');
  assert.equal(miss.board[at('f7')].group, null, 'and the knight is now certain');
  split.board[at('f1')] = { ...split.board[at('g1')] };
  split.board[at('g1')] = null;
  const hit = q.play(split, move('f1', 'f7')).state;
  assert.equal(hit.board.filter(p => p?.t === 'n').length, 0);

  // up to four places
  state = q.play(state, move('a7', 'a6')).state;
  state = q.play(state, { kind: 'split', from: at('f3'), to: [at('e5'), at('g5')], real: at('e5') }).state;
  state = q.play(state, move('a6', 'a5')).state;
  state = q.play(state, { kind: 'split', from: at('h3'), to: [at('f4'), at('g1')] }).state;
  assert.equal(q.members(state, state.board[at('e5')].group).length, 4);
  assert.equal(q.splitTargets(state, at('e5')).length, 0);

  // a split piece that is not there cannot capture
  const bluff = put({ a1: 'wk', h8: 'bk', d5: 'br' });
  bluff.board[at('d1')] = { c: 'w', t: 'q', group: 9, p: 0.5, real: false, moved: true };
  bluff.board[at('e2')] = { c: 'w', t: 'q', group: 9, p: 0.5, real: true, moved: true };
  const gone = q.play(bluff, move('d1', 'd5')).state;
  assert.equal(gone.board[at('d5')].t, 'r');
  assert.equal(gone.board[at('d1')], null);

  // quarking: three pieces, never a king or a pawn
  assert.equal(q.canQuark(q.newGame(), at('e1')), false);
  assert.equal(q.canQuark(q.newGame(), at('e2')), false);
  const quarked = q.play(put({ a1: 'wk', d4: 'wn', h8: 'bk' }), { kind: 'quark', from: at('d4'), flavours: ['up', 'top', 'strange'] }).state;
  assert.deepEqual(['c4', 'd4', 'e4'].map(s => quarked.board[at(s)].t), ['up', 'top', 'strange']);
  assert.equal(q.canQuark(quarked, at('c4')), false);
  assert.equal(q.canQuark(put({ a1: 'wk', d4: 'wn', e4: 'wp', h8: 'bk' }), at('d4')), false, 'both sides must be empty');
  assert.equal(q.canQuark(put({ a1: 'wk', a4: 'wn', h8: 'bk' }), at('a4')), false, 'no square to the left');

  // three different types, and no charm while 16 or more pieces are on the board
  const lone = put({ a1: 'wk', d4: 'wn', h8: 'bk' });
  const quark = flavours => ({ kind: 'quark', from: at('d4'), flavours });
  assert.throws(() => q.play(lone, quark(['up', 'up', 'top'])));
  assert.ok(q.play(lone, quark(['charm', 'up', 'top'])));
  assert.equal(q.pieceCount(q.newGame()), 32);
  assert.ok(!q.quarkTypes(q.newGame()).includes('charm'));

  // fusing: three different quarks, anywhere, into a knight, bishop or rook on one of their squares
  const loose = put({ a1: 'wk', b3: 'wup', d5: 'wtop', f2: 'wstrange', g2: 'wup', h8: 'bk' });
  const fuse = (from, others, into) => ({ kind: 'fuse', from: at(from), others: others.map(at), into });
  const fused = q.play(loose, fuse('d5', ['b3', 'f2'], 'r')).state;
  assert.equal(fused.board[at('d5')].t, 'r');
  assert.deepEqual([fused.board[at('b3')], fused.board[at('f2')], fused.turn], [null, null, 'b']);
  assert.throws(() => q.play(loose, fuse('b3', ['g2', 'f2'], 'r')), 'two of a type');
  assert.throws(() => q.play(loose, fuse('d5', ['b3', 'f2'], 'q')), 'no queens');
  assert.ok(q.fusions(loose).length > 0);
  assert.equal(q.fusions(q.newGame()).length, 0);

  // kings are never captured; charm does not give check; only the real square of a split piece does
  assert.ok(!names(put({ a1: 'wk', d1: 'wr', d8: 'bk' }), 'd1').includes('d8'));
  const charmed = put({ e1: 'wk', a3: 'wcharm', e8: 'bk' });
  assert.ok(!names(charmed, 'a3').includes('e8'));
  assert.equal(q.inCheck(charmed, 'b'), false);
  const maybe = put({ a1: 'wk', e8: 'bk' });
  maybe.board[at('e2')] = { c: 'w', t: 'r', group: 3, p: 0.5, real: false, moved: true };
  maybe.board[at('b2')] = { c: 'w', t: 'r', group: 3, p: 0.5, real: true, moved: true };
  assert.equal(q.inCheck(maybe, 'b'), false);
  assert.equal(q.seenCheck({ ...maybe, turn: 'b' }), true, 'the warning shows even for a decoy');
  Object.assign(maybe.board[at('e2')], { real: true });
  Object.assign(maybe.board[at('b2')], { real: false });
  assert.equal(q.inCheck(maybe, 'b'), true);

  // testing a move: one refusal keeps the turn, a second loses it, and an empty split square blocks nothing
  const hidden = put({ a1: 'wk', d1: 'wr', h8: 'bk' });
  hidden.board[at('d4')] = { c: 'b', t: 'n', group: 5, p: 0.5, real: true, moved: true };
  hidden.board[at('f4')] = { c: 'b', t: 'n', group: 5, p: 0.5, real: false, moved: true };
  assert.ok(names(hidden, 'd1').includes('d8'), 'it may be tried');
  const first = q.play(hidden, move('d1', 'd8'));
  assert.deepEqual([first.refused, first.state.turn, first.state.tried], [true, 'w', 1]);
  const second = q.play(first.state, move('d1', 'd7'));
  assert.deepEqual([second.refused, second.state.turn, second.state.tried], [true, 'b', 0]);
  Object.assign(hidden.board[at('d4')], { real: false });
  Object.assign(hidden.board[at('f4')], { real: true });
  const through = q.play(hidden, move('d1', 'd8'));
  assert.equal(through.refused, undefined);
  assert.equal(through.state.board[at('d8')].t, 'r');

  // no moving into check, and checkmate wins
  assert.ok(!names(put({ a1: 'wk', d8: 'br', h8: 'bk' }), 'a1').includes('d1'));
  const back = { g1: 'wk', d1: 'wr', g8: 'bk', f7: 'bp', g7: 'bp', h7: 'bp' };
  const mated = q.play(put(back), move('d1', 'd8')).state;
  assert.equal(mated.over, true);
  assert.equal(mated.winner, 'w');

  // the bot finds the mate, and plays legal moves for a while
  const found = chooseMove(put(back), 'medium', () => 0.9);
  assert.deepEqual([found.from, found.to], [at('d1'), at('d8')]);
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let game = q.newGame();
  const started = Date.now();
  let refused = [];
  for (let i = 0; i < 60 && !game.over; i++) {
    const reply = chooseMove(game, i % 2 ? 'medium' : 'easy', random, refused);
    if (!reply) break;
    const result = q.play(game, reply);
    refused = result.refused && result.state.turn === game.turn ? [`${reply.kind} ${reply.from} ${reply.to ?? ''} ${reply.others ?? ''}`] : [];
    game = result.state;
  }
  console.log(`quantum ok (${Date.now() - started} ms of bot play)`);
}

// Quantum Chess notation
{
  const q = await loadSite('quantum/rules.js');
  const { notate, moveText } = await loadSite('quantum/notation.js');
  const at = q.squareIndex;
  const put = pieces => {
    const state = q.newGame();
    state.board.fill(null);
    for (const [name, code] of Object.entries(pieces)) state.board[at(name)] = { c: code[0], t: code.slice(1), group: null, p: 1, real: true, moved: true };
    return state;
  };
  const said = (state, move) => notate(state, move, q.play(state, move).state);
  assert.equal(said(put({ a1: 'wk', d4: 'wn', h7: 'bk' }), { kind: 'quark', from: at('d4'), flavours: ['charm', 'up', 'bottom'] }), 'N=CUBo');
  const split = { kind: 'split', from: at('d1'), to: [at('e2'), at('d4')], real: at('d4') };
  assert.equal(said(put({ a1: 'wk', d1: 'wq', h7: 'bk' }), split), 'Qd4/e2');
  const fuse = { kind: 'fuse', from: at('d5'), others: [at('b3'), at('c4')], into: 'r' };
  assert.equal(said(put({ a1: 'wk', d5: 'wbottom', b3: 'wcharm', c4: 'wup', h7: 'bk' }), fuse), 'CUBo=Rd5');
  assert.equal(said(put({ a1: 'wk', d5: 'wbottom', g5: 'wbottom', b3: 'wcharm', c4: 'wup', h7: 'bk' }), fuse), 'CUdBo=Rd5');
  assert.equal(said(put({ a1: 'wk', d1: 'wr', g8: 'bk', f7: 'bp', g7: 'bp', h7: 'bp' }), { kind: 'move', from: at('d1'), to: at('d8') }), 'Rd8#');
  assert.equal(said(q.newGame(), { kind: 'move', from: at('e2'), to: at('e4') }), 'e4');
  assert.equal(moveText(['e4', 'e5', 'Nf3']), '1. e4 e5 2. Nf3');
  console.log('quantum notation ok');
}

// Tablebase: with 8 pieces, the capture that leaves a won ending of 7 is found (the service is faked here)
{
  const tb = await loadSite('tablebase.js');
  const real = globalThis.fetch;
  const fen = 'r3k3/8/8/3p1n2/4P3/8/8/R3K2R w - - 0 1';
  globalThis.fetch = async url => {
    const asked = decodeURIComponent(String(url).split('fen=')[1]);
    const category = asked.startsWith('r3k3/8/8/3P1n2') ? 'loss' : 'draw'; // after exd5
    return { ok: true, json: async () => ({ category, dtz: -7, moves: [] }) };
  };
  try {
    assert.equal(tb.pieceCount(fen), 8);
    assert.equal(await tb.winningCapture(fen), 'e4d5');
    assert.equal(await tb.winningCapture('4k3/8/8/8/8/8/8/R3K3 w - - 0 1'), null, 'only with 8 pieces');
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ category: 'draw', moves: [] }) });
    assert.equal(await tb.winningCapture('r3k3/8/8/3p1n2/4P3/8/8/R3K2R b - - 0 1'), null, 'no capture wins');
  } finally { globalThis.fetch = real; }
  console.log('tablebase captures ok');
}

// Two kinds of evaluation: the engine's own, and one squeezed to what a player of your rating can use
{
  const ev = await loadSite('evalmode.js');
  const { showScore } = await loadSite('analysis.js');
  const evAgain = await loadSite('evalmode.js');
  assert.equal(ev.ceiling(1800), 500);
  assert.ok(ev.ceiling(1000) < ev.ceiling(1800) && ev.ceiling(1800) < ev.ceiling(2600));
  // a huge edge is shown as a big one; a small edge hardly changes
  assert.ok(Math.abs(ev.personalCp(9100, 1800) - 500) < 1);
  assert.ok(Math.abs(ev.personalCp(30, 1800) - 30) < 2);
  assert.equal(ev.personalCp(-9100, 1800), -ev.personalCp(9100, 1800));
  assert.ok(ev.personalCp(500, 2600) > ev.personalCp(500, 1000), 'a stronger player gets more out of the same edge');
  // the display follows the chosen mode; a mate is never changed
  const same = await loadSite('analysis.js');
  ev.setEvalMode('chessy', 1800);
  assert.equal(ev.shownCp(9100), 9100);
  ev.setEvalMode('personal', 1800);
  assert.ok(Math.abs(ev.shownCp(9100) - 500) < 1);
  assert.equal(ev.shownCp(32000 - 5), 32000 - 5);
  assert.equal(showScore(9100), '+5.0');
  assert.equal(showScore(-9100), '-5.0');
  ev.setEvalMode('chessy', 1500);
  assert.equal(showScore(320), '+3.2');
  assert.equal(showScore(9100), '+91.0');
  console.log('evaluation modes ok');
}

// Premoves ignore the opponent's pieces, so a capture can be queued on a square that is empty now
{
  const { premoveMoves } = await loadSite('premove.js');
  const to = (fen, from, color) => premoveMoves(fen, from, color).map(m => m.promotion ? m.to + m.promotion : m.to).sort();
  const start = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
  // a pawn may capture on an empty square, and still goes straight ahead
  assert.deepEqual(to(start, 'd7', 'b'), ['c6', 'd5', 'd6', 'e6']);
  // a rook slides through an opponent's piece, and stops on its own (a recapture there)
  assert.deepEqual(to('4k3/8/8/8/3p4/8/8/3RK3 w - - 0 1', 'd1', 'w'), ['a1', 'b1', 'c1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'd8', 'e1']);
  assert.deepEqual(to('4k3/8/8/8/8/8/3P4/3RK3 w - - 0 1', 'd1', 'w'), ['a1', 'b1', 'c1', 'd2', 'e1']);
  // a knight, a king and a pawn may aim at their own piece's square to recapture; castling needs the right and an open way
  assert.deepEqual(to('4k3/8/8/8/8/2P5/8/1N2K3 w - - 0 1', 'b1', 'w'), ['a3', 'c3', 'd2']);
  assert.deepEqual(to('4k3/8/8/8/8/2n5/3B4/4K3 w - - 0 1', 'e1', 'w'), ['d1', 'd2', 'e2', 'f1', 'f2']);
  assert.ok(to('4k3/8/8/8/8/2n5/3B4/4K3 w - - 0 1', 'e1', 'w').includes('d2'));
  assert.ok(to('4k3/8/8/8/3P4/4P3/8/4K3 w - - 0 1', 'e3', 'w').includes('d4'));
  assert.deepEqual(to('r3k2r/8/8/8/8/8/8/R3K2R w KQ - 0 1', 'e1', 'w'), ['c1', 'd1', 'd2', 'e2', 'f1', 'f2', 'g1']);
  assert.ok(!to('r3k2r/8/8/8/8/8/8/R3K2R w - - 0 1', 'e1', 'w').includes('g1'));
  // promotions come with their choices; a piece that is not yours has none
  assert.deepEqual(to('8/4P3/8/8/8/8/8/k6K w - - 0 1', 'e7', 'w'), ['d8b', 'd8n', 'd8q', 'd8r', 'e8b', 'e8n', 'e8q', 'e8r', 'f8b', 'f8n', 'f8q', 'f8r']);
  assert.deepEqual(to(start, 'e4', 'b'), []);
  console.log('premoves ok');
}

// Chess.com games: read-only, newest first, only the variants this site can show
{
  const cc = await loadSite('chesscom.js');
  assert.equal(cc.usernameFrom('https://www.chess.com/member/Hikaru'), 'hikaru');
  assert.equal(cc.usernameFrom(' @MagnusCarlsen '), 'magnuscarlsen');
  const game = (end, rules, white, black) => ({ url: `u${end}`, pgn: `1. e4 *`, end_time: end, time_class: 'blitz', rules, white: { username: 'a', rating: 1500, result: white }, black: { username: 'b', rating: 1600, result: black } });
  const months = {
    'https://api.chess.com/pub/player/x/games/2026/11': { games: [game(10, 'chess', 'win', 'resigned'), game(30, 'bughouse', 'checkmated', 'win')] },
    'https://api.chess.com/pub/player/x/games/2026/12': { games: [game(50, 'chess', 'agreed', 'agreed'), game(40, 'crazyhouse', 'timeout', 'win')] },
  };
  const real = globalThis.fetch;
  globalThis.fetch = async url => url.endsWith('/archives') ?
    { ok: true, status: 200, json: async () => ({ archives: Object.keys(months) }) } :
    url in months ? { ok: true, status: 200, json: async () => months[url] } : { ok: false, status: 404, json: async () => ({}) };
  try {
    const games = await cc.recentGames('x', 3);
    assert.deepEqual(games.map(g => g.ended), [50, 40, 30]);
    assert.deepEqual(games.map(g => g.result), ['½–½', '0–1', '0–1']);
    assert.deepEqual(games.map(g => g.supported), [true, true, false]);
    const t = cc.tally(games, 'a');
    assert.deepEqual([t.win, t.draw, t.loss, t.ratings.blitz], [0, 1, 2, 1500]);
    globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
    await assert.rejects(() => cc.recentGames('nobody'), error => error.status === 404);
  } finally { globalThis.fetch = real; }
  console.log('chess.com games ok');
}

// The profile report's numbers, from Lichess-shaped data
{
  const r = await loadSite('report-data.js');
  const user = { perfs: { bullet: { games: 50, rating: 1500 }, blitz: { games: 400, rating: 1700, prov: true }, rapid: { games: 0, rating: 1500 }, puzzle: { games: 900, rating: 2000 } } };
  assert.deepEqual(r.playedFormats(user).map(f => f.id), ['blitz', 'bullet']);
  assert.equal(r.playedFormats(user)[0].provisional, true);
  const day = 86400000, now = Date.UTC(2026, 11, 30);
  const histories = [{ name: 'Blitz', points: [[2026, 5, 1, 1500], [2026, 10, 1, 1600], [2026, 11, 20, 1650], [2026, 11, 29, 1620]] }, { name: 'Racing Kings', points: [[2026, 0, 1, 1200]] }];
  const points = r.pointsFor(histories, 'blitz');
  assert.equal(points.length, 4);
  assert.equal(points[0].t, Date.UTC(2026, 5, 1)); // months count from 0
  assert.equal(r.pointsFor(histories, 'racingKings')[0].rating, 1200);
  assert.deepEqual(r.pointsFor(histories, 'rapid'), []);
  // a month back starts from the rating held at that time (1600 on Nov 1 was before the cutoff of Nov 30)
  const month = r.gain(points, 30, now);
  assert.deepEqual([month.from, month.to, month.delta, month.high, month.low], [1600, 1620, 20, 1650, 1600]);
  assert.equal(r.gain(points, Infinity, now).delta, 120);
  assert.equal(r.gain(points, 7, now).delta, -30); // from the 1650 held when the week began to 1620
  assert.equal(r.gain([{ t: now, rating: 1500 }], 30, now), null);
  assert.equal(r.decimal(1823.449), '1823.4');
  assert.equal(r.playTime(182610), '2 days');
  assert.equal(r.playTime(100000), '27 h 47 min');
  assert.equal(r.playTime(90 * 60), '1 h 30 min');
  const perf = { perf: { glicko: { rating: 1823.45, deviation: 61.2, provisional: false }, nb: 600, progress: -12 }, percentile: 87.3,
    stat: { highest: { int: 1900, at: '2025-03-01T10:00:00Z', gameId: 'abcdefgh' }, count: { win: 300, loss: 200, draw: 100, opAvg: 1790.4, seconds: 7200, tour: 5 },
      bestWins: { results: Array.from({ length: 7 }, (_, i) => ({ opRating: 2000 - i, opId: { name: `p${i}`, title: i ? undefined : 'GM' }, at: '2025-03-01T10:00:00Z', gameId: `g${i}` })) },
      resultStreak: { win: { cur: { v: 2 }, max: { v: 9, to: { gameId: 'wwwwwwww' } } }, loss: { cur: { v: 0 }, max: { v: 4 } } }, playStreak: { nb: { max: { v: 30 } } } } };
  const s = r.summarise(perf);
  assert.deepEqual([s.rating, s.percentile, s.total, s.opponentAverage, s.winStreak.best, s.lossStreak.best, s.winStreak.now, s.playStreak, s.highest.rating], [1823.45, 87.3, 600, 1790.4, 9, 4, 2, 30, 1900]);
  assert.equal(s.bestWins.length, 5);
  assert.deepEqual([s.bestWins[0].name, s.bestWins[0].title, s.bestWins[0].rating], ['p0', 'GM', 2000]);
  assert.equal(r.betterThan(null), null);
  assert.equal(r.betterThan(87.34), 87.3);
  assert.deepEqual([r.summarise({}).rating, r.summarise({}).bestWins.length, r.summarise({}).percentile], [null, 0, null]);
  console.log('profile report data ok');
}

// Statistics over a player's games
{
  const s = await loadSite('game-stats.js');
  const lich = (id, white, opp, oppRating, winner, status, extra = {}) => ({
    id, createdAt: Date.UTC(2026, 11, 1 + Number(id.slice(-1))) + 14 * 3600e3, speed: 'blitz', variant: 'standard', status, winner,
    players: { white: white ? { user: { name: 'Me' }, rating: 1500, ratingDiff: 5 } : { user: { name: opp }, rating: oppRating },
      black: white ? { user: { name: opp }, rating: oppRating } : { user: { name: 'Me' }, rating: 1500, ratingDiff: -5 } },
    opening: { name: 'Sicilian Defense: Najdorf' }, ...extra,
  });
  const mine = [
    lich('g000001', true, 'A', 1610, 'white', 'mate'), lich('g000002', true, 'A', 1650, 'black', 'resign'), lich('g000003', false, 'B', 1620, 'black', 'outoftime'),
    lich('g000004', false, 'A', 1810, undefined, 'draw'), lich('g000005', true, 'C', 1880, 'black', 'mate', { opening: { name: 'Italian Game' } }),
    lich('g000006', true, 'A', 1840, undefined, 'stalemate'),
  ].map(g => s.fromLichess(g, 'me'));
  assert.equal(s.fromLichess(lich('g000007', true, 'A', 1500, 'white', 'aborted'), 'Me'), null);
  assert.equal(s.fromLichess(lich('g000008', true, 'A', 1500, 'white', 'mate', { variant: 'atomic' }), 'Me'), null);
  assert.equal(s.fromLichess(lich('g000009', true, 'A', 1500, 'white', 'mate'), 'Someone'), null);
  assert.deepEqual(mine.map(g => g.result), [1, 0, 1, 0.5, 0, 0.5]);
  assert.deepEqual(mine.map(g => g.end), ['mate', 'resign', 'time', 'draw', 'mate', 'stalemate']);
  assert.equal(mine[0].me, 1505); assert.equal(mine[2].me, 1495); // the rating after the game
  assert.equal(mine[0].opening, 'Sicilian Defense');
  // performance by opponent rating, in bands of 100
  const bands = s.byOpponentRating(mine);
  assert.deepEqual(bands.map(b => b.from), [1600, 1800]);
  assert.deepEqual(s.byOpponentRating(mine, 50).map(b => b.from), [1600, 1650, 1800, 1850]);
  assert.deepEqual(s.byOpponentRating(mine, 100, 1625).map(b => [b.from, b.to, b.games]), [[1625, 1724, 1], [1725, 1824, 1], [1825, 1924, 2]]); // from a chosen start: the bands begin there
  assert.deepEqual([bands[0].games, bands[0].win, bands[0].loss, bands[0].winRate], [3, 2, 1, 2 / 3]);
  assert.deepEqual([bands[1].games, bands[1].draw, bands[1].loss, bands[1].score], [3, 2, 1, 0.5 * 2 / 3]);
  assert.match(s.bandNote(bands, 3), /Best against 1600-1699 \(67% score\), hardest against 1800-1899 \(33%\)/);
  // opponents, openings, endings, activity, averages
  const o = s.opponents(mine, 2);
  assert.equal(o.rival.name, 'A'); assert.equal(o.rival.games, 4); assert.equal(o.distinct, 3);
  assert.equal(o.toughest.name, 'A');
  assert.equal(s.openings(mine, 'white', 1).best.name, 'Sicilian Defense');
  assert.equal(s.openings(mine, 'black', 1).list.length, 1);
  assert.equal(s.openings(mine, 'white', 1).list.length, 2);
  const e = s.endings(mine);
  assert.deepEqual([e.win.mate, e.win.time, e.loss.resign, e.loss.mate, e.draw.draw, e.draw.stalemate], [1, 1, 1, 1, 1, 1]);
  assert.equal(s.activity(mine, Date.UTC(2026, 11, 20)).size, 6);
  assert.equal(s.byHour(mine).reduce((n, h) => n + h.games, 0), 6);
  assert.equal(s.byWeekday(mine).reduce((n, d) => n + d.games, 0), 6);
  assert.equal(s.rollingAverages(mine, [2, 100]).length, 2);
  assert.equal(s.rollingAverages(mine, [2])[0].games, 2);
  assert.equal(s.recentChange(mine, 3).games, 3);
  assert.deepEqual(s.filterGames(mine, { color: 'white' }).length, 4);
  assert.deepEqual(s.speedsPlayed(mine), ['blitz']);
  // Chess.com
  const cc = (result, theirs, extra = {}) => s.fromChesscom({ rules: 'chess', uuid: `u${result}${theirs}`, url: 'https://www.chess.com/game/live/1', end_time: 1767000000, time_class: 'rapid',
    white: { username: 'Me', rating: 1400, result }, black: { username: 'Them', rating: 1500, result: theirs },
    pgn: '[ECOUrl "https://www.chess.com/openings/Italian-Game-Giuoco-Piano-4.c3"]', ...extra }, 'me');
  assert.deepEqual([cc('win', 'resigned').result, cc('win', 'resigned').end, cc('checkmated', 'win').end, cc('timeout', 'win').end, cc('agreed', 'agreed').result, cc('stalemate', 'stalemate').end], [1, 'resign', 'mate', 'time', 0.5, 'stalemate']);
  assert.equal(cc('win', 'resigned').opening, 'Italian Game Giuoco Piano');
  assert.equal(s.fromChesscom({ rules: 'bughouse', white: { username: 'Me' }, black: {} }, 'me'), null);
  const cmp = s.compare(mine, mine.slice(0, 2));
  assert.deepEqual([cmp[0].games, cmp[1].games], [6, 2]);
  console.log('game statistics ok');
}

// Woodpecker: 50 puzzles spread over the ratings, the same for everybody
{
  const { woodpeckerSet, WOODPECKER_SIZE } = await loadSite('drills/puzzles.js');
  const tactics = Array.from({ length: 680 }, (_, i) => ({ fen: `f${i}`, rating: 500 + (i * 7) % 1500, solution: ['e2e4'] }));
  const set = woodpeckerSet(tactics);
  assert.equal(set.length, WOODPECKER_SIZE);
  assert.deepEqual(set.map(p => p.rating), [...set.map(p => p.rating)].sort((a, b) => a - b));
  assert.deepEqual(woodpeckerSet([...tactics].reverse()).map(p => p.fen), set.map(p => p.fen)); // not order dependent
  assert.ok(set[0].rating < 560 && set.at(-1).rating > 1950);
  assert.equal(woodpeckerSet(tactics.slice(0, 10)).length, 10);
  console.log('woodpecker ok');
}

// The turning point: the loser's slip after which the winner is clearly better and never lets go
{
  const { turningPoint } = analysis;
  const colors = Array.from({ length: 8 }, (_, i) => i % 2 ? 'b' : 'w');
  // White wins. The score (for White) is -150, -120, -150, 0, +400 after Black's slip... moves 0-7
  const lost = [-150, -120, -150, -130, 300, 450, 500, 600, 900]; // White was worse until move 4 (Black's), then better for good
  assert.equal(turningPoint(lost, colors, '1-0'), 3);
  assert.equal(turningPoint(lost, colors, '0-1'), null);      // the result decides who the protagonist is
  assert.equal(turningPoint(lost, colors, '1/2-1/2'), null);  // a draw has no winner
  assert.equal(turningPoint([0, 20, 10, 15, 450, 500, 520, 480, 700], colors, '1-0'), 3); // from level: the move must be played and is
  assert.equal(turningPoint([-150, -120, -150, -130, 300, 450, 500, -200, 900], colors, '1-0'), 7); // the first advantage slipped away again: the turning point is the last slip that decided it
  assert.equal(turningPoint([200, 250, 300, 350, 400, 450, 500, 600, 900], colors, '1-0'), null); // winning all along
  assert.equal(turningPoint(lost.slice(0, 5), colors, '1-0'), null); // not fully analysed
  console.log('turning point ok');
}
