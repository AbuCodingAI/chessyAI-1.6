// A chess board: shows a chess.js game and reports the moves a player makes by
// tapping or dragging (mouse and touch).
import { settings } from './store.js';
import { Chess } from '/vendor/chess.js';
import { announce, speakSan } from './announce.js';
import { palette } from './palette.js';

const FILES = 'abcdefgh';
const SYMBOLS = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };

export const PIECE_SETS = ['merida', 'chessnut', 'pixel', 'fantasy', 'spatial', 'celtic', 'mpchess', 'shapes', 'rhosgfx', 'california', 'caliente', 'cardinal', 'maestro', 'fresca', 'gioco', 'tatiana', 'staunty', 'dubrovny', 'anarcandy', 'icpieces'];

export function pieceElement(piece) {
  const code = piece.color + piece.type.toUpperCase();
  if (settings.pieceStyle !== 'modern' && settings.pieceStyle !== 'alpha') {
    const folder = PIECE_SETS.includes(settings.pieceStyle) ? `${settings.pieceStyle}/` : '';
    return Object.assign(document.createElement('img'),
      { src: `/pieces/${folder}${code}.svg`, alt: code, draggable: false, className: 'piece' });
  }
  // "modern": text symbols; "alpha": letters
  const text = settings.pieceStyle === 'alpha' ? piece.type.toUpperCase() : SYMBOLS[piece.type] + '︎';
  const element = Object.assign(document.createElement('span'), { textContent: text });
  element.className = `piece text ${piece.color} ${settings.pieceStyle}`;
  element.dataset.piece = code;
  return element;
}

// Arrows are drawn on a layer of their own over the squares, 8 x 8 units
function arrowLayer(arrows, orientation) {
  const NS = 'http://www.w3.org/2000/svg';
  const layer = document.createElementNS(NS, 'svg');
  layer.setAttribute('viewBox', '0 0 8 8');
  layer.setAttribute('class', 'arrows');
  layer.setAttribute('aria-hidden', 'true');
  const centre = name => {
    const file = FILES.indexOf(name[0]), rank = Number(name[1]) - 1;
    return orientation === 'w' ? [file + 0.5, 7 - rank + 0.5] : [7 - file + 0.5, rank + 0.5];
  };
  for (const { from, to, color = '#15781b' } of arrows) {
    const [x1, y1] = centre(from), [x2, y2] = centre(to);
    if (from === to) { // a marked square: a ring around it
      const ring = document.createElementNS(NS, 'circle');
      for (const [name, value] of Object.entries({ cx: x1, cy: y1, r: 0.45, fill: 'none', stroke: color, 'stroke-width': 0.08, opacity: 0.85 })) ring.setAttribute(name, value);
      ring.dataset.mark = from;
      layer.append(ring);
      continue;
    }
    const length = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / length, uy = (y2 - y1) / length;
    const head = 0.42, wing = 0.26;
    const bx = x2 - ux * head, by = y2 - uy * head; // where the head starts
    const shaft = document.createElementNS(NS, 'line');
    shaft.setAttribute('x1', x1 + ux * 0.2); shaft.setAttribute('y1', y1 + uy * 0.2);
    shaft.setAttribute('x2', bx); shaft.setAttribute('y2', by);
    shaft.setAttribute('stroke', color); shaft.setAttribute('stroke-width', '0.17'); shaft.setAttribute('stroke-linecap', 'round');
    const tip = document.createElementNS(NS, 'polygon');
    tip.setAttribute('points', `${x2},${y2} ${bx - uy * wing},${by + ux * wing} ${bx + uy * wing},${by - ux * wing}`);
    tip.setAttribute('fill', color);
    const group = document.createElementNS(NS, 'g');
    group.setAttribute('opacity', '0.8');
    group.dataset.mark = from + to;
    group.append(shaft, tip);
    layer.append(group);
  }
  return layer;
}

// The arrows a player draws: green with the right button, or red with Ctrl, yellow
// with Alt, blue with Shift
export const drawColor = event => event.shiftKey ? '#1f6fd1' : event.ctrlKey || event.metaKey ? palette.bad : event.altKey ? '#e6a800' : palette.good;

export class Board {
  // onMove(move) receives { from, to, promotion } for a legal move. In
  // crazyhouse `from` may be "@n": a piece dropped from the pocket.
  // onSelect(from) is called whenever the selection changes.
  constructor(element, onMove, onSelect) {
    this.element = element;
    element._board = this; // so a text box beside the board can find it
    this.onMove = onMove;
    this.onSelect = onSelect;
    this.view = null;
    this.selected = null;
    this.drawn = []; // the player's own arrows and rings; they go when the position changes
    this.drawnFor = null;
    element.classList.add('board');
    element.addEventListener('contextmenu', event => event.preventDefault());
    element.addEventListener('pointerdown', event => this.down(event));
    element.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      const square = event.target.dataset.square;
      if (square) this.tap(square, true);
    });
  }

  // view: { game, orientation: 'w'|'b', movable: 'w'|'b'|'both'|null,
  //         lastMove: {from,to}|null, hint: square|null, alwaysAsk: bool,
  //         arrows: [{from, to, color}], badges: [{square, kind, text, title}] }
  show(view) {
    const moved = view.lastMove && this.view &&
      (this.view.lastMove?.to !== view.lastMove.to || this.view.lastMove?.from !== view.lastMove.from);
    this.view = view;
    this.selected = null;
    const position = view.game.fen();
    if (position !== this.drawnFor) this.drawn = [];
    this.drawnFor = position;
    this.render();
    if (moved && settings.announceMoves !== false) {
      try { // say the move for screen readers: the mover is the side that is not to move now
        const san = view.game.history().at(-1);
        if (san) announce(speakSan(san, view.game.turn() === 'w' ? 'b' : 'w'));
      } catch { /* variants without a history say nothing */ }
    }
    if (moved && settings.animations) this.animate(view.lastMove);
  }

  // Premoves: while it is the other side's turn, a piece of view.premove's colour can still be moved. The
  // move is not played but passed to onPremove, and view.premoveSet shows the one that is waiting.
  premoveActive() {
    const { game, premove } = this.view;
    return !!premove && game.turn() !== premove && typeof game.fen === 'function';
  }

  deliver(move) {
    (this.premoveActive() ? this.onPremove : this.onMove)?.(move);
  }

  canMove(square) {
    if (this.premoveActive()) return this.view.game.get(square)?.color === this.view.premove;
    const { game, movable } = this.view;
    const color = square[0] === '@' ? game.turn() : game.get(square)?.color;
    return !!color && color === game.turn() && (movable === 'both' || movable === color);
  }

  targets(from) {
    if (this.premoveActive()) { // as if it were our turn
      try {
        const parts = this.view.game.fen().split(' ');
        parts[1] = this.view.premove;
        parts[3] = '-';
        return new Chess(parts.join(' '), { skipValidation: true }).moves({ square: from, verbose: true });
      } catch { return []; }
    }
    return this.view.game.moves({ square: from, verbose: true });
  }

  // A move typed as text: "Nf3", "exd5", "O-O", "e2e4" or "e7e8q". Returns '' when played, else why not.
  playText(text) {
    const typed = text.trim().replace(/[+#!?]/g, '').replace(/0/g, 'O');
    if (!typed) return 'Type a move, for example Nf3 or e2e4.';
    if (!this.view?.game?.moves) return 'There is no game to move in.';
    const moves = this.view.game.moves({ verbose: true });
    const plain = move => move.san.replace(/[+#]/g, '');
    const uci = move => move.from + move.to + (move.promotion || '');
    let found = moves.filter(move => plain(move) === typed || uci(move) === typed.toLowerCase());
    if (!found.length) found = moves.filter(move => plain(move).toLowerCase() === typed.toLowerCase()); // "nf3"
    if (found.length > 1) return `More than one move fits "${text.trim()}". Add the file or rank, for example Nbd2.`;
    if (!found.length) return `"${text.trim()}" is not a legal move here.`;
    const move = found[0];
    if (!this.canMove(move.from)) return 'It is not your turn to move that piece.';
    this.deliver({ from: move.from, to: move.to, promotion: move.promotion });
    return '';
  }

  render() {
    const { game, orientation, lastMove, hint, badges = [], premoveSet } = this.view;
    const targets = this.selected ? this.targets(this.selected).map(m => m.to) : [];
    const king = game.isCheck() ?
      game.board().flat().find(p => p && p.type === 'k' && p.color === game.turn()).square : null;
    const focused = this.element.contains(document.activeElement) ? document.activeElement.dataset.square : null;
    const squares = [];
    for (let row = 0; row < 8; row++) {
      for (let column = 0; column < 8; column++) {
        const file = orientation === 'w' ? column : 7 - column;
        const rank = orientation === 'w' ? 7 - row : row;
        const name = FILES[file] + (rank + 1);
        const piece = game.get(name);
        const square = document.createElement('div');
        square.className = `square ${(file + rank) % 2 ? 'light' : 'dark'}`;
        square.dataset.square = name;
        square.tabIndex = 0;
        square.setAttribute('role', 'button');
        square.setAttribute('aria-label', piece ?
          `${name}, ${piece.color === 'w' ? 'white' : 'black'} ${piece.type}` : name);
        square.classList.toggle('last', lastMove?.from === name || lastMove?.to === name);
        square.classList.toggle('selected', this.selected === name);
        square.classList.toggle('check', king === name);
        square.classList.toggle('hint', hint === name);
        square.classList.toggle('premove', !!premoveSet && (premoveSet.from === name || premoveSet.to === name));
        if (settings.hintsEnabled && targets.includes(name)) square.classList.add(piece ? 'capture' : 'target');
        if (piece) square.append(pieceElement(piece));
        // A small round mark in the corner, such as the grade of the move just played
        for (const badge of badges.filter(b => b.square === name)) {
          square.append(Object.assign(document.createElement('span'),
            { className: `mark kind-${badge.kind}`, textContent: badge.text, title: badge.title ?? '' }));
        }
        if (settings.coordinates) {
          if (row === 7) square.insertAdjacentHTML('beforeend', `<i class="file">${FILES[file]}</i>`);
          if (column === 0) square.insertAdjacentHTML('beforeend', `<i class="rank">${rank + 1}</i>`);
        }
        squares.push(square);
      }
    }
    this.element.replaceChildren(...squares);
    this.paint();
    if (focused) this.square(focused)?.focus({ preventScroll: true });
    this.onSelect?.(this.selected);
  }

  // The layer of arrows: the page's own, the player's, and the one being drawn
  paint(preview) {
    this.element.querySelector('svg.arrows')?.remove();
    const arrows = [...(this.view.arrows ?? []), ...this.drawn, ...(preview ? [preview] : [])];
    if (arrows.length) this.element.append(arrowLayer(arrows, this.view.orientation));
  }

  // Drawing with the right button. The same arrow again removes it; in another
  // colour it changes colour.
  draw(from, event) {
    const color = drawColor(event);
    const under = e => {
      const square = document.elementFromPoint(e.clientX, e.clientY)?.closest('.square');
      return square && this.element.contains(square) ? square.dataset.square : null;
    };
    const move = e => {
      const to = under(e);
      this.paint(to ? { from, to, color } : null);
    };
    const up = e => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      const to = e.type === 'pointerup' ? under(e) : null;
      if (to) {
        const same = this.drawn.find(a => a.from === from && a.to === to);
        this.drawn = this.drawn.filter(a => a !== same);
        if (same?.color !== color) this.drawn.push({ from, to, color });
      }
      this.paint();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  square(name) {
    return this.element.querySelector(`[data-square="${name}"]`);
  }

  animate({ from, to }) {
    const start = this.square(from)?.getBoundingClientRect();
    const piece = this.square(to)?.querySelector('.piece');
    if (!start || !piece) return;
    const end = this.square(to).getBoundingClientRect();
    piece.animate([
      { transform: `translate(${start.x - end.x}px, ${start.y - end.y}px)`, zIndex: 5 },
      { transform: 'none', zIndex: 5 },
    ], { duration: 180, easing: 'ease-out' });
  }

  // Select a piece or complete a move
  tap(square) {
    if (!this.view) return;
    if (this.selected && this.attempt(this.selected, square)) return;
    this.selected = this.selected !== square && this.canMove(square) ? square : null;
    this.render();
  }

  attempt(from, to) {
    if (!this.canMove(from)) return false;
    const matches = this.targets(from).filter(m => m.to === to);
    if (!matches.length) return false;
    this.selected = null;
    const choices = matches.map(m => m.promotion).filter(Boolean);
    if (choices.length > 1 && (settings.autoPromote === 'ask' || this.view.alwaysAsk)) {
      this.askPromotion(from, to, choices);
    } else this.deliver({ from, to, promotion: choices.includes('q') ? 'q' : choices[0] });
    return true;
  }

  askPromotion(from, to, choices) {
    const color = this.premoveActive() ? this.view.premove : this.view.game.turn();
    const chooser = document.createElement('div');
    chooser.className = 'promotion';
    for (const type of ['q', 'r', 'b', 'n', 'k'].filter(t => choices.includes(t))) {
      const button = document.createElement('button');
      button.setAttribute('aria-label', `promote to ${type}`);
      button.append(pieceElement({ color, type }));
      button.onclick = () => { chooser.remove(); this.deliver({ from, to, promotion: type }); };
      chooser.append(button);
    }
    chooser.onpointerdown = event => {
      event.stopPropagation();
      if (event.target === chooser) { chooser.remove(); this.render(); }
    };
    this.element.append(chooser);
    chooser.firstChild.focus();
  }

  down(event) {
    const square = event.target.closest('.square')?.dataset.square;
    if (!square || !this.view) return;
    if (event.button === 2) {
      event.preventDefault();
      this.draw(square, event);
      return;
    }
    if (event.button > 0) return;
    event.preventDefault();
    if (this.drawn.length) { this.drawn = []; this.paint(); } // a left click wipes your arrows
    if (this.view.premoveSet && !this.selected) this.onPremove?.(null); // a click cancels the waiting premove
    const wasSelected = this.selected === square;
    if (this.selected && this.attempt(this.selected, square)) return;
    if (!this.canMove(square)) {
      this.selected = null;
      this.render();
      return;
    }
    this.selected = square;
    this.render();
    this.drag(square, this.square(square).querySelector('.piece'), event,
      () => { if (wasSelected) { this.selected = null; this.render(); } }); // second tap deselects
  }

  // A pocket piece was pressed: select it, and let it be dragged to a square
  pressPocket(type, source, event) {
    const from = `@${type}`;
    if (!this.view || event.button > 0 || !this.canMove(from)) return;
    event.preventDefault();
    const wasSelected = this.selected === from;
    this.selected = from;
    this.render(); // note: this also redraws the pockets, through onSelect
    this.drag(from, source, event, () => { if (wasSelected) { this.selected = null; this.render(); } });
  }

  // Keyboard selection of a pocket piece
  selectPocket(type) {
    const from = `@${type}`;
    if (!this.view || !this.canMove(from)) return;
    this.selected = this.selected === from ? null : from;
    this.render();
  }

  // Drag: a copy of the piece follows the pointer until it is released
  drag(from, piece, event, tapped) {
    const size = this.element.getBoundingClientRect().width / 8;
    let ghost = null;
    const move = e => {
      if (!ghost) {
        if (Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) < 6) return;
        ghost = piece.cloneNode(true);
        ghost.classList.add('ghost');
        ghost.style.width = ghost.style.height = `${size}px`;
        ghost.style.fontSize = `${size * 0.75}px`;
        (document.fullscreenElement || document.body).append(ghost);
        piece.style.opacity = 0.3;
      }
      ghost.style.left = `${e.clientX - size / 2}px`;
      ghost.style.top = `${e.clientY - size / 2}px`;
    };
    const up = e => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (!ghost) return tapped();
      ghost.remove();
      const target = document.elementFromPoint(e.clientX, e.clientY)?.closest('.square');
      if (e.type === 'pointerup' && target && this.element.contains(target) &&
          this.attempt(from, target.dataset.square)) return;
      this.selected = null;
      this.render();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }
}
