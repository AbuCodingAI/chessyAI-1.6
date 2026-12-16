// The trainers on the Learn page. Each drill gets a `ui` to draw with; anything it
// starts (timers, engine work) stops when the player leaves it.
import { Board } from '../board.js';
import { drillStats, save } from '../store.js';
import { playDrills, playOut } from './play.js';
import { puzzleDrills } from './puzzles.js';
import { boardDrills } from './board.js';

const $ = id => document.getElementById(id);
const DRILLS = [...playDrills, ...puzzleDrills, ...boardDrills];
const GROUPS = ['Play it out', 'Tactics', 'Vision and speed', 'Openings'];

let active = null; // { drill, alive, timers }
let data = null;

export async function loadData() {
  if (!data) {
    const response = await fetch('/data/drills.json');
    if (!response.ok) throw new Error('Could not load the trainer data. Please reload the page.');
    data = await response.json();
  }
  return data;
}

export const drillOpen = () => !!active;

export function drillCards() {
  return GROUPS.flatMap(group => {
    const heading = Object.assign(document.createElement('h2'), { className: 'drill-group', textContent: group });
    return [heading, ...DRILLS.filter(d => d.group === group).map(card)];
  });
}

function card(drill) {
  const element = document.createElement('button');
  element.className = 'lesson-card drill-card';
  element.dataset.drill = drill.id;
  element.innerHTML = '<span></span><strong></strong><small></small><em></em>';
  const [icon, title, summary, best] = element.children;
  icon.textContent = drill.icon;
  title.textContent = drill.title;
  summary.textContent = drill.summary;
  best.textContent = drill.best?.(drillStats) ?? 'Practise';
  element.onclick = () => open(drill);
  return element;
}

export function openDrillById(id) {
  const drill = DRILLS.find(d => d.id === id);
  if (drill) open(drill);
}

// Plays on from any position (such as one in a review) against Chessy: { fen, title, note }
export function playPosition({ fen, title, note }) {
  open({
    id: 'custom', title: title ?? 'Play from this position', summary: note ?? 'Play on from here. Chessy shows its best move after each of yours.',
    start(ui) {
      const board = ui.board();
      let current = null;
      const play = () => {
        current?.stop();
        ui.say('');
        current = playOut(ui, board, { fen, goal: 'win' }, [{ label: 'Restart', onClick: play, primary: true }]);
      };
      play();
    },
  });
}

export function showDrill() {
  $('lesson-list').hidden = true;
  $('lesson').hidden = true;
  $('drill').hidden = false;
}

export function closeDrill() {
  if (!active) return;
  active.alive = false;
  for (const timer of active.timers) clearInterval(timer);
  active = null;
  $('drill').hidden = true;
}

async function open(drill) {
  closeDrill();
  const run = { drill, alive: true, timers: [] };
  active = run;
  showDrill();
  const ui = makeUi(run);
  ui.title(drill.title);
  ui.text(drill.summary);
  try {
    await drill.start(ui, await loadData());
  } catch (error) {
    if (run.alive) ui.say(error.message, true);
  }
}

function button({ label, onClick, primary, disabled, id }) {
  const element = Object.assign(document.createElement('button'), { type: 'button', textContent: label, disabled: !!disabled });
  if (primary) element.className = 'primary';
  if (id) element.id = id;
  element.onclick = onClick;
  return element;
}

function makeUi(run) {
  const set = (id, text) => { if (run.alive) $(id).textContent = text; };
  const ui = {
    alive: () => run.alive,
    title: text => set('drill-title', text),
    text: text => set('drill-text', text),
    status: text => set('drill-status', text),
    say(text, bad = false) {
      if (!run.alive) return;
      set('drill-feedback', text);
      $('drill-feedback').className = bad ? 'feedback bad' : 'feedback';
    },
    stats(list) {
      if (!run.alive) return;
      $('drill-stats').replaceChildren(...list.map(([label, value]) => {
        const box = Object.assign(document.createElement('div'), { className: 'stat' });
        box.append(Object.assign(document.createElement('strong'), { textContent: value }),
          Object.assign(document.createElement('small'), { textContent: label }));
        return box;
      }));
    },
    buttons(list) { if (run.alive) $('drill-buttons').replaceChildren(...list.map(button)); },
    // A row of labelled drop-downs: [{ id, label, options: [[value, text]], value, onChange }]
    selects(list) {
      if (!run.alive) return {};
      const made = {};
      $('drill-controls').replaceChildren(...list.map(({ id, label, options, value, onChange }) => {
        const wrap = Object.assign(document.createElement('label'), { textContent: label });
        const select = Object.assign(document.createElement('select'), { id: `drill-${id}` });
        select.append(...options.map(([v, text]) => Object.assign(document.createElement('option'), { value: v, textContent: text })));
        if (value !== undefined) select.value = value;
        select.onchange = () => onChange?.(select.value);
        wrap.append(select);
        made[id] = select;
        return wrap;
      }));
      return made;
    },
    // A fresh board (chess.js positions), or with `raw` an empty box to draw squares into
    board(onMove, raw = false) {
      const element = document.createElement('div');
      $('drill-board').replaceChildren(element);
      return raw ? element : new Board(element, onMove ?? (() => {}));
    },
    every(ms, tick) { const timer = setInterval(() => run.alive && tick(), ms); run.timers.push(timer); return timer; },
    later(ms, task) { setTimeout(() => run.alive && task(), ms); },
    record(key, value) {
      if (value > (drillStats[key] ?? 0)) { drillStats[key] = value; save(); return true; }
      return false;
    },
    best: key => drillStats[key] ?? 0,
    // the last few results of a run, newest first
    log(key, value) { const list = [value, ...(drillStats[key] ?? [])].slice(0, 10); drillStats[key] = list; save(); return list; },
  };
  $('drill-controls').replaceChildren();
  $('drill-buttons').replaceChildren();
  $('drill-stats').replaceChildren();
  ui.status('');
  ui.say('');
  return ui;
}

export function initDrills() {
  $('drill-back').onclick = () => {
    closeDrill();
    $('lesson-list').hidden = false;
    // the best scores on the cards may have changed
    for (const element of document.querySelectorAll('.drill-card')) {
      element.querySelector('em').textContent = DRILLS.find(d => d.id === element.dataset.drill).best?.(drillStats) ?? 'Practise';
    }
  };
}
