// The site's modules import chess.js from a web address; this loads copies of
// them that import it from node_modules instead, so they can be tested here.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const cache = path.join(root, 'test', '.cache');

export function loadSite(file) {
  const source = path.join(root, 'public', 'js');
  fs.rmSync(cache, { recursive: true, force: true });
  const copy = dir => {
    for (const entry of fs.readdirSync(path.join(source, dir), { withFileTypes: true })) {
      const from = path.join(source, dir, entry.name), to = path.join(cache, dir, entry.name);
      if (entry.isDirectory()) copy(path.join(dir, entry.name));
      else {
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.writeFileSync(to, fs.readFileSync(from, 'utf8').replaceAll("'/vendor/chess.js'", "'chess.js'"));
      }
    }
  };
  copy('');
  return import(pathToFileURL(path.join(cache, file)).href);
}
