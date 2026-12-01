# Chessy website

Play against the Chessy engine in the browser, solve puzzles and learn.

```bash
npm install
npm start        # http://localhost:3000
npm test         # checks puzzles, lessons, variant rules and the browser engine
```

| Path | Contents |
|---|---|
| `server.js` | Serves `public/`; also relays moves for online rooms (no page uses this yet) |
| `public/js/` | The pages. `engine-worker.js` runs the engine off the main thread |
| `public/js/variants/` | Antichess, crazyhouse and three-check: rules and bot |
| `public/js/chocker.js` | Chocker's rules (the desktop version is `../neural-ai/chocker.py`) |
| `test/variant-games.json` | Games recorded by `../chessy-1.6/tools/make_variant_fixtures.py` |
| `public/engine/` | Chessy 1.6 built to WebAssembly, and its network |
| `public/data/puzzles.json` | Puzzles, made by `../chessy-1.6/tools/make_puzzles.py` |

After changing the engine or its network, rebuild the browser version with
`../chessy-1.6/wasm/build.sh` and commit the two files in `public/engine/`.

Deployed by `../render.yaml`.
