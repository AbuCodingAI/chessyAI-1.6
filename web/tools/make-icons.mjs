// Renders public/favicon.svg to the PNG icons an installed app needs (public/icons/). Needs Chrome.
//   node tools/make-icons.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../test/browser/cdp.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const svg = fs.readFileSync(path.join(root, 'favicon.svg'), 'utf8').replace('<svg ', '<svg width="512" height="512" ');
// Phones cut their own shape out of a "maskable" icon (and iOS rounds the corners itself), so those fill the
// whole square and keep the knight inside the middle
const full = scale => svg.replace('rx="112" ', '').replace('<g id="art">', `<g id="art" transform="translate(256 256) scale(${scale}) translate(-256 -256)">`);
const ICONS = [['icon-192.png', 192, svg], ['icon-512.png', 512, svg], ['maskable-512.png', 512, full(0.76)], ['apple-touch-icon.png', 180, full(0.86)]];

fs.mkdirSync(path.join(root, 'icons'), { recursive: true });
const page = await launch();
try {
  for (const [name, size, source] of ICONS) {
    const data = await page.eval(`new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        const canvas = Object.assign(document.createElement('canvas'), { width: ${size}, height: ${size} });
        canvas.getContext('2d').drawImage(image, 0, 0, ${size}, ${size});
        resolve(canvas.toDataURL('image/png').split(',')[1]);
      };
      image.onerror = () => reject(new Error('the SVG did not load'));
      image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(${JSON.stringify(source)});
    })`);
    fs.writeFileSync(path.join(root, 'icons', name), Buffer.from(data, 'base64'));
    console.log(name);
  }
} finally { page.close(); }
