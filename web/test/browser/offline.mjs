// The site opens without a connection once it has been visited: node test/browser/offline.mjs [url]
import { launch } from './cdp.mjs';
const url = process.argv[2] ?? 'http://localhost:3990/';
const page = await launch();
try {
  await page.goto(url, 2500);
  const ready = await page.eval(`navigator.serviceWorker.ready.then(r => !!r.active)`);
  await page.goto(url, 2000); // the second visit is the one the worker controls
  const controlled = await page.eval(`!!navigator.serviceWorker.controller`);
  await page.send('Network.enable');
  await page.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await page.goto(url, 2500);
  const title = await page.eval('document.title');
  const board = await page.eval(`document.querySelectorAll('#hub-play, .logo').length`);
  const banner = await page.eval(`!document.getElementById('offline').hidden`);
  // the engine was never used, but it works offline all the same
  await page.eval(`location.hash = '#editor'`);
  await page.sleep(500);
  const engine = await page.eval(`import('/js/engine.js').then(async m => { const r = await m.topLines({ fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', moves: [], count: 1, nodes: 20000 }); return r.length; })`).catch(e => e.message);
  console.log({ ready, controlled, title, board, banner, engine });
  if (!ready || !controlled || !title.startsWith('Chessy') || !board || !banner || engine !== 1) process.exitCode = 1;
} finally { page.close(); }
