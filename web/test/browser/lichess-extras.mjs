// Arenas on the Play menu, and "You played here" in a review: node test/browser/lichess-extras.mjs [url]
import { launch } from './cdp.mjs';
const url = process.argv[2] ?? 'http://localhost:3990/';
const page = await launch();
try {
  await page.send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126 Safari/537.36' });
  await page.goto(url, 3500);
  const arenas = await page.eval(`[...document.querySelectorAll('#hub-arenas li')].slice(0, 3).map(li => li.textContent)`);
  const arenaLink = await page.eval(`document.querySelector('#hub-arenas a')?.href ?? ''`);
  // a reviewed game with its moves: the review of the same opening shows what was played
  await page.eval(`localStorage.setItem('chessInsightsPlayer', 'Me'); localStorage.setItem('chessReviews', JSON.stringify([
    { key: 'a', at: 1, white: 'Me', black: 'X', date: '', result: '1-0', opening: '', sans: 'e4 e5 Nf3 Nc6 Bb5', moves: [], mistakes: [] },
    { key: 'b', at: 2, white: 'Me', black: 'Y', date: '', result: '0-1', opening: '', sans: 'e4 e5 Nf3 Nc6 Bc4', moves: [], mistakes: [] }]))`);
  await page.goto(url, 1500);
  await page.eval(`location.hash = '#review'`); await page.sleep(600);
  await page.eval(`document.getElementById('review-pgn').value = '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *'`);
  await page.click('#review-load-pgn'); await page.sleep(2500);
  // go to the position after 1.e4 e5 2.Nf3 Nc6 (ply 4), where "Me" chose between Bb5 and Bc4
  for (let i = 0; i < 4; i++) { await page.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))`); await page.sleep(150); }
  await page.sleep(500);
  const mine = await page.eval(`document.getElementById('lookup-mine').hidden ? null : document.getElementById('lookup-mine').textContent`);
  console.log({ arenas, arenaLink, mine });
  if (mine === null || !/Bb5: 1 game, 1 won/.test(mine) || !/Bc4: 1 game, 0 won, 0 drawn, 1 lost/.test(mine)) process.exitCode = 1;
} finally { page.close(); }
