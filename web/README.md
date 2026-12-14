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
| `public/js/lichess.js`, `live.js` | Lichess: watch games, sign in (OAuth with PKCE) and play through the Board API |
| `public/js/review.js`, `analysis.js`, `tactics.js`, `openings.js`, `pgn.js` | Game review: the engine grades every move (brilliant, great, best, excellent, good, book, inaccuracy, mistake, blunder) |
| `public/data/openings.json` | Opening theory, made by `../chessy-1.6/tools/make_openings.py` from lichess-org/chess-openings (CC0) |
| `public/js/modes.js` | Focus mode, theatre mode, keyboard help |
| `test/mock-lichess.mjs` | A stand-in Lichess for trying the Live page offline: `npm run mock-lichess` |
| `public/js/variants/` | Antichess, crazyhouse and three-check: rules and bot |
| `public/js/chocker.js` | Chocker's rules (the desktop version is `../neural-ai/chocker.py`) |
| `test/variant-games.json` | Games recorded by `../chessy-1.6/tools/make_variant_fixtures.py` |
| `public/engine/` | Chessy 1.6 built to WebAssembly, and its network |
| `public/js/drills/` | The trainers on the Learn page |
| `public/data/drills.json` | Trainer puzzles and positions from the Lichess database (CC0), made by `tools/make-drills.mjs` |
| `public/data/puzzles.json` | Puzzles, made by `../chessy-1.6/tools/make_puzzles.py` |

After changing the engine or its network, rebuild the browser version with
`../chessy-1.6/wasm/build.sh` and commit the two files in `public/engine/`.

Deployed by `../render.yaml`.

## Trying live play without Lichess

```bash
npm run mock-lichess                      # a pretend Lichess on port 4010
# then, in the browser console on http://localhost:3000 (this only works on localhost):
localStorage.lichessHost = 'http://127.0.0.1:4010'
```

Log in on the Live page and it plays against a random-moving opponent. Remove the setting with
`localStorage.removeItem('lichessHost')`.
