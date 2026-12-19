// A tiny way to drive a real (headless) Chrome for checks that need a browser: start the site with
// `PORT=3990 node server.js`, then run a script that imports this file. Needs Chrome and Node 22+.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export async function launch({ port = 9333, size = '1280,900', args = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chessy-chrome-'));
  const chrome = spawn(process.env.CHROME || 'google-chrome-stable', [
    '--headless=new', '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`,
    `--window-size=${size}`, 'about:blank', ...args], { stdio: 'ignore' });
  let targets;
  for (let i = 0; i < 50 && !targets; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); } catch { await new Promise(r => setTimeout(r, 200)); }
  }
  if (!targets) { chrome.kill(); throw new Error('Chrome did not start'); }
  const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise(resolve => ws.addEventListener('open', resolve));
  let id = 0;
  const waiting = new Map(), listeners = [];
  ws.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.id && waiting.has(message.id)) { waiting.get(message.id)(message); waiting.delete(message.id); }
    else listeners.forEach(fn => fn(message));
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const mine = ++id;
    waiting.set(mine, message => message.error ? reject(new Error(message.error.message)) : resolve(message.result));
    ws.send(JSON.stringify({ id: mine, method, params }));
  });
  const page = {
    send,
    on: fn => listeners.push(fn),
    sleep: ms => new Promise(r => setTimeout(r, ms)),
    async goto(url, wait = 1500) { await send('Page.navigate', { url }); await page.sleep(wait); },
    // Runs an expression in the page and returns its value
    async eval(expression) {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    },
    // A real mouse click at the middle of the first element that matches
    async click(selector) {
      const box = await page.eval(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e?.scrollIntoView({ block: 'center' }); const r = e?.getBoundingClientRect(); return r && [r.x + r.width / 2, r.y + r.height / 2]; })()`);
      if (!box) throw new Error(`Nothing matches ${selector}`);
      for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: box[0], y: box[1], button: 'left', clickCount: 1 });
    },
    async key(key, text = '') {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, text });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key });
    },
    async type(text) { await send('Input.insertText', { text }); },
    async screenshot(file) {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
    },
    close() { ws.close(); chrome.kill(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* Chrome is still closing */ } },
  };
  await send('Page.enable'); await send('Runtime.enable');
  return page;
}
