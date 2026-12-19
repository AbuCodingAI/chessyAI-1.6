// A Lichess study link in Review offers its chapters, and a chapter opens: node test/browser/study-import.mjs [url]
import { launch } from './cdp.mjs';
const url = process.argv[2] ?? 'http://localhost:3990/';
const page = await launch();
try {
  await page.goto(url, 1500);
  await page.eval(`(() => {
    const real = window.fetch;
    window.fetch = (input, init) => String(input).includes('/api/study/') ?
      Promise.resolve(new Response('[Event "S: One"]\\n[ChapterName "Lucena"]\\n\\n1. e4 e5 2. Nf3 *\\n\\n[Event "S: Two"]\\n[ChapterName "Philidor"]\\n\\n1. d4 d5 2. c4 e6 3. Nc3 *\\n', { status: 200 })) :
      real(input, init);
  })()`);
  await page.eval(`location.hash = '#review'`); await page.sleep(500);
  await page.eval(`document.getElementById('review-game-id').value = 'https://lichess.org/study/AbCdEfGh'`);
  await page.click('#review-load-game'); await page.sleep(800);
  const chapters = await page.eval(`[...document.querySelectorAll('#review-chapters button')].map(b => b.textContent)`);
  await page.eval(`document.querySelectorAll('#review-chapters button')[1].click()`); await page.sleep(2500);
  const moves = await page.eval(`document.getElementById('review').hidden ? 'not open' : [...document.querySelectorAll('#review .moves .ply, #review .ply')].map(e => e.textContent.trim()).slice(0, 8).join(' ')`);
  console.log({ chapters, moves });
  if (chapters.join() !== 'Lucena,Philidor' || !/d4/.test(moves) || /e4/.test(moves)) process.exitCode = 1;
} finally { page.close(); }
