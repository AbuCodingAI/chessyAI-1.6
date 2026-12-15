# Chessy

A chess engine of my own (C++, its own neural network), a browser chess site built around it, and Chocker, a troll bot.

| Folder | What it is |
|---|---|
| [web/](web/) | The website (Node.js): play bots and variants, live games on Lichess, game review, puzzles, lessons and a conversion trainer. See [web/README.md](web/README.md) |
| [chessy-1.6/](chessy-1.6/) | The Chessy engine, training tools, the WebAssembly build used by the site, and a desktop browser board. See [chessy-1.6/README.md](chessy-1.6/README.md) |
| [neural-ai/chocker.py](neural-ai/chocker.py) | Chocker, the troll bot (Python + Stockfish) |
| [docs/](docs/) | Guides, including [the Chocker guide](docs/training/CHOCKER_GUIDE.md) |
| stockfish/ | Stockfish for Windows (not in git; [download](https://stockfishchess.org/download/)) |

## Run the website

```bash
cd web
npm install
npm start        # http://localhost:3000
npm test         # puzzles, lessons, variants, grading, openings and the engine
```

Nothing else is needed: the engine ships as a prebuilt WebAssembly file in `web/public/engine/`.

What the site does:

- **Play** Chessy and other bots, and the variants (Antichess, Crazyhouse, Three-check, Horde, Chocker's rules).
- **Play** menu: Chessy on the left, Lichess on the right (time control, rated or casual); sign in with Lichess OAuth, no password stored.
- **Premoves** against the bots and in Lichess games; **Settings → Your data** exports or imports everything the site keeps; reviews can be copied as an annotated PGN.
- **Watch** Lichess TV, any game or player, and who the top players are playing right now.
- **Review** any game (Lichess, a pasted PGN or one played here). Every move gets a grade (brilliant, great, best, excellent, good, book, inaccuracy, mistake, missed, blunder), with opening names, accuracy, a performance rating and an evaluation graph. Move a piece on the review board to branch off and see what would have happened.
- **Puzzles** (with a rating per theme), **lessons**, and fourteen **trainers** under Learn, which also has a game **Search**, a **Games database** of strong players' games by position, an **Insights** page built from your reviewed games (accuracy over time, a skills chart, phases, openings, and your own mistakes as spaced-repetition puzzles), and the Lichess **Blog**. The trainers: conversion, defence, endgames, closed, open and middlegame positions, puzzle rush, sacrifices, tactic-or-bluff, mate patterns, against the clock, square spotting, chess vision and openings.
- **Looks**: frosted-glass "Aero" style plus six more, 17 board colours, chess page backgrounds or your own picture (right-click the background).
- Focus mode (`Z`) and theatre mode (`T`); press `?` for the shortcuts.

## Play Chessy on your machine

```bash
cd chessy-1.6
./build.sh      # first time only (Windows: build.bat)
./play.sh       # board at http://127.0.0.1:8765/
```

To rebuild the version the website uses, run `chessy-1.6/wasm/build.sh` (needs `zig`).

## Play Chocker

```bash
cd chessy-1.6
./play-chocker.sh                              # board at http://127.0.0.1:8766/
.venv/bin/python ../neural-ai/chocker.py       # watch it play Stockfish
```

On Windows: `pip install chess`, then `python neural-ai\chocker.py --play`.

Rules: [CHOCKER_COMPLETE.md](CHOCKER_COMPLETE.md), [how to play](HOW_TO_PLAY_CHOCKER.md), [full guide](docs/training/CHOCKER_GUIDE.md).

## Deployment

- `render.yaml` deploys the website from `web/` as a Node service (build `npm install`, start `node server.js`). In the Render dashboard, set the runtime to Node and the Root Directory to `web`.
- `Dockerfile` is only for cloud training of the engine, not for the website.
