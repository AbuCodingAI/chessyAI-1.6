// Typed moves, spoken moves and the colour-blind setting: node test/browser/a11y.mjs [url]
import { launch } from './cdp.mjs';
const url = process.argv[2] ?? 'http://localhost:3990/';
const page = await launch();
try {
  await page.goto(url, 1500);
  await page.eval(`localStorage.setItem('chessSettings', JSON.stringify({ typedMoves: true, colorblind: true, animations: false }))`);
  await page.goto(url, 1500);
  // start a game against a bot
  await page.eval(`location.hash = '#learn'`); await page.sleep(300);
  const info = await page.eval(`({ typed: getComputedStyle(document.querySelector('form.typemove[data-board="play-board"]')).display, cb: document.body.classList.contains('colorblind'), boardHasRef: !!document.getElementById('play-board')._board })`);
  const board = await page.eval(`(async () => {
    const { Chess } = await import('/vendor/chess.js');
    const b = document.getElementById('play-board')._board;
    b.show({ game: new Chess(), orientation: 'w', movable: 'w' });
    const moved = [];
    b.onMove = m => moved.push(m.from + m.to);
    const results = [b.playText('Nf3'), b.playText('e2e4'), b.playText('zz'), b.playText('nf3'), b.playText('O-O'), b.playText('')];
    return { results, moved };
  })()`);
  // a move shown on the board is spoken
  const spoken = await page.eval(`(async () => {
    const { Chess } = await import('/vendor/chess.js');
    const b = document.getElementById('play-board')._board;
    const g = new Chess(); g.move('e4'); g.move('e5'); g.move('Nf3');
    b.show({ game: g, orientation: 'w', movable: null, lastMove: { from: 'g1', to: 'f3' } });
    await new Promise(r => setTimeout(r, 200));
    return document.getElementById('sr-live').textContent;
  })()`);
  const { speakSan } = await import('../../public/js/announce.js');
  console.log({ info, board, spoken, said: [speakSan('Nxf3+', 'b'), speakSan('exd5', 'w'), speakSan('O-O-O', 'w'), speakSan('e8=Q#', 'w')] });
} finally { page.close(); }
