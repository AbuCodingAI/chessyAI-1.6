// Study: add positions from the editor, write a note, play from it, share and re-open a link: node test/browser/study.mjs [url]
import { launch } from './cdp.mjs';
const url = process.argv[2] ?? 'http://localhost:3990/';
const page = await launch();
try {
  await page.goto(url, 1500);
  await page.eval(`localStorage.removeItem('chessStudies')`);
  await page.eval(`location.hash = '#editor'`); await page.sleep(500);
  await page.eval(`document.getElementById('editor-fen').value = '8/8/8/4k3/8/8/2Q5/4K3 w - - 0 1'`);
  await page.click('#editor-load'); await page.sleep(300);
  await page.click('#editor-add-study'); await page.sleep(300);
  await page.eval(`location.hash = '#study'`); await page.sleep(600);
  const list = await page.eval(`[...document.querySelectorAll('#study-positions button')].map(b => b.textContent)`);
  const squares = await page.eval(`document.querySelectorAll('#study-board .square').length`);
  await page.eval(`(() => { const n = document.getElementById('study-note'); n.value = 'Cut the king off first.'; n.dispatchEvent(new Event('input')); })()`);
  const saved = await page.eval(`JSON.parse(localStorage.getItem('chessStudies')).list[0].entries[0].note`);
  await page.click('#study-lines'); await page.sleep(4000);
  const lines = await page.eval(`document.querySelectorAll('#study-lines-out li').length`);
  // share: the link opens a copy
  const link = await page.eval(`(async () => { const d = await import('/js/study-data.js'); return location.origin + '/#study/' + d.encode(JSON.parse(localStorage.getItem('chessStudies')).list[0]); })()`);
  await page.eval(`localStorage.removeItem('chessStudies'); window.confirm = () => true;`);
  await page.eval(`location.href = ${JSON.stringify(link)}`); await page.sleep(800);
  await page.eval(`location.reload()`); await page.sleep(1500);
  const after = await page.eval(`JSON.parse(localStorage.getItem('chessStudies') || '{"list":[]}').list.length`);
  console.log({ list, squares, saved, lines, after });
  if (list.length !== 1 || squares !== 64 || saved !== 'Cut the king off first.' || lines !== 3) process.exitCode = 1;
} finally { page.close(); }
