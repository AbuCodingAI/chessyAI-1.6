// Starts the site on a spare port and runs every check in this folder: npm run test:browser
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const port = 3990;
const server = spawn('node', ['server.js'], { cwd: path.join(here, '..', '..'), env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
await new Promise(resolve => setTimeout(resolve, 2000));
let failed = 0;
for (const file of fs.readdirSync(here).filter(f => f.endsWith('.mjs') && !['cdp.mjs', 'run-all.mjs'].includes(f)).sort()) {
  const result = spawnSync('node', [path.join(here, file), `http://localhost:${port}/`], { encoding: 'utf8', timeout: 120000 });
  console.log(`${result.status === 0 ? 'ok  ' : 'FAIL'} ${file}`);
  if (result.status !== 0) { failed++; console.log(result.stdout, result.stderr); }
}
server.kill();
process.exit(failed ? 1 : 0);
