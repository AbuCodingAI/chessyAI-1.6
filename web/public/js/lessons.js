// The Learn page: short lessons where you make the moves yourself.
import { showTab } from './library.js';
import { Chess } from '/vendor/chess.js';
import { Board } from './board.js';
import { LESSONS } from './lesson-data.js';
import { lessons, save, sound, toast, pending } from './store.js';
import { drillCards, drillOpen, showDrill, initDrills, playPosition, openDrillById } from './drills/index.js';

const $ = id => document.getElementById(id);
let board;
let current = null; // { lesson, index, game, solved, last }

export function showLessons(param = '') {
  $('lesson-list').replaceChildren(Object.assign(document.createElement('h2'), { className: 'drill-group', textContent: 'Lessons' }), ...LESSONS.map(lesson => {
    const card = document.createElement('button');
    card.className = 'lesson-card';
    card.innerHTML = '<span></span><strong></strong><small></small><em></em>';
    card.children[0].textContent = lesson.icon;
    card.children[1].textContent = lesson.title;
    card.children[2].textContent = lesson.summary;
    card.children[3].textContent = lessons.completed.includes(lesson.id) ? '✓ Completed' : `${lesson.steps.length} steps`;
    card.onclick = () => open(lesson, 0);
    return card;
  }));
  $('lesson-list').append(...drillCards());
  if (pending.drill) {
    const id = pending.drill;
    pending.drill = null;
    openDrillById(id);
  }
  if (pending.position) {
    const position = pending.position;
    pending.position = null;
    playPosition(position);
  }
  if (drillOpen()) { showDrill(); return; }
  $('lesson-list').hidden = !!current;
  showTab(param);
  $('lesson').hidden = !current;
  if (current) render();
}

function open(lesson, index) {
  board ||= new Board($('lesson-board'), attempt);
  current = { lesson, index, game: new Chess(lesson.steps[index].fen), solved: false, last: null };
  $('lesson-list').hidden = true;
  $('lesson').hidden = false;
  $('lesson-feedback').textContent = '';
  $('lesson-feedback').className = 'feedback';
  render();
}

function render() {
  const { lesson, index, game, solved, last } = current;
  board.show({ game, orientation: 'w', movable: solved ? null : 'w', lastMove: last });
  $('lesson-title').textContent = lesson.title;
  $('lesson-step').textContent = `Step ${index + 1} of ${lesson.steps.length}`;
  $('lesson-text').textContent = lesson.steps[index].text;
  $('lesson-next').disabled = !solved;
  $('lesson-next').textContent = index + 1 === lesson.steps.length ? 'Finish' : 'Next step';
}

function attempt({ from, to, promotion }) {
  const { lesson, index, game } = current;
  const correct = lesson.steps[index].answers.includes(from + to + (promotion || ''));
  $('lesson-feedback').textContent = correct ? 'Well done!' : 'Not quite. Read the task again.';
  $('lesson-feedback').className = `feedback ${correct ? 'good' : 'bad'}`;
  if (correct) {
    const move = game.move({ from, to, promotion });
    current.solved = true;
    current.last = { from: move.from, to: move.to };
    sound(game.isCheck() ? 'check' : move.captured ? 'capture' : 'move');
  } else sound('wrong');
  render();
}

export function initLessons() {
  initDrills();
  $('lesson-back').onclick = () => { current = null; showLessons(); };
  $('lesson-next').onclick = () => {
    const { lesson, index } = current;
    if (index + 1 < lesson.steps.length) return open(lesson, index + 1);
    if (!lessons.completed.includes(lesson.id)) lessons.completed.push(lesson.id);
    save();
    toast(lesson.icon, 'Lesson complete', lesson.title);
    current = null;
    showLessons();
  };
}
