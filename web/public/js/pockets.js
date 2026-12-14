// The pockets of crazyhouse: pieces a side holds and may drop.
import { pieceElement } from './board.js';

// holder: the element to fill. usable: may this side drop now? press(type, piece, event)
// starts a drag; key(type) is for keyboard users.
export function fillPocket(holder, game, color, { selected, usable, press, key }) {
  const focused = document.activeElement?.dataset?.pocket;
  const buttons = Object.entries(game.pocket(color)).filter(([, count]) => count).map(([type, count]) => {
    const button = document.createElement('button');
    const piece = pieceElement({ color, type });
    button.append(piece, Object.assign(document.createElement('b'), { textContent: count }));
    button.dataset.pocket = color + type;
    button.setAttribute('aria-label', `${count} ${color === 'w' ? 'white' : 'black'} ${type} in pocket`);
    button.disabled = !usable;
    button.setAttribute('aria-pressed', usable && selected === `@${type}`);
    if (usable) {
      button.onpointerdown = event => press(type, piece, event);
      button.onclick = event => { if (!event.detail) key(type); }; // a click without a pointer is the keyboard
    }
    return button;
  });
  holder.replaceChildren(...buttons);
  buttons.find(b => b.dataset.pocket === focused)?.focus({ preventScroll: true });
}
