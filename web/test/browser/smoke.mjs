// Every page opens without script errors, and a real move against a bot gets an answer: node test/browser/smoke.mjs [url]
import { launch } from './cdp.mjs';
const url = process.argv[2] ?? 'http://localhost:3990/';
const page = await launch();
const errors = [];
page.on(m => {
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value ?? a.description).join(' '));
});
try {
  await page.goto(url, 2000);
  for (const view of ['play', 'watch', 'review', 'editor', 'study', 'puzzles', 'learn', 'learn/insights', 'profile', 'settings', 'about']) {
    await page.eval(`location.hash = '#${view}'`); await page.sleep(500);
  }
  // a game against Noob: click the board, not the code
  await page.eval(`location.hash = '#play'`); await page.sleep(400);
  await page.click('.level-name[data-level="noob"]'); await page.sleep(200);
  await page.click('#start'); await page.sleep(1500);
  const squareCenter = name => page.eval(`(() => { document.querySelector('#play-board').scrollIntoView({ block: 'center' }); const r = document.querySelector('#play-board [data-square="${name}"]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  for (const sq of ['e2', 'e4']) {
    const [x, y] = await squareCenter(sq);
    for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    await page.sleep(200);
  }
  await page.sleep(3500);
  const pieces = await page.eval(`document.querySelectorAll('#play-board .piece').length`);
  const e4 = await page.eval(`!!document.querySelector('#play-board [data-square="e4"] .piece, #play-board [data-square="e4"][data-piece]')`);
  const spoken = await page.eval(`document.getElementById('sr-live').textContent`);
  console.log({ errors, pieces, e4, spoken });
  if (errors.length || pieces !== 32 || !spoken.startsWith('Black')) process.exitCode = 1;
} finally { page.close(); }
