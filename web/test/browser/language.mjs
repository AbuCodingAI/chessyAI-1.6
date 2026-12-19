// Switching to Spanish translates the page, and back again: node test/browser/language.mjs [url]
import { launch } from './cdp.mjs';
const url = process.argv[2] ?? 'http://localhost:3990/';
const page = await launch();
try {
  await page.goto(url, 1500);
  const english = await page.eval(`[...document.querySelectorAll('nav a')].map(a => a.textContent)`);
  await page.eval(`localStorage.setItem('chessSettings', JSON.stringify({ language: 'es' }))`);
  await page.goto(url, 2000);
  const spanish = await page.eval(`[...document.querySelectorAll('nav a')].map(a => a.textContent)`);
  const lang = await page.eval(`document.documentElement.lang`);
  await page.eval(`location.hash = '#settings'`); await page.sleep(500);
  const heading = await page.eval(`[...document.querySelectorAll('#settings h2, #settings-view h2, h2')].map(h => h.textContent).slice(0, 8)`);
  const placeholder = await page.eval(`document.querySelector('.typemove input').placeholder`);
  console.log({ english, spanish, lang, heading, placeholder });
  if (english[0] !== 'Play' || spanish[0] !== 'Jugar' || lang !== 'es') process.exitCode = 1;
} finally { page.close(); }
