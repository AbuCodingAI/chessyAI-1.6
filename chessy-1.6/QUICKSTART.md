# Chessy 1.6 Quick Start

All commands are run from the `chessy-1.6/` folder.

## 1. Build

```bash
./build.sh          # Linux / macOS
build.bat           # Windows
```

You need CMake 3.16+ and a C++17 compiler. There are no libraries to install.

## 2. Play

```bash
bin/chessy-1.6 --play
```

Type moves like `e2e4`; type `quit` to leave. To use a graphical board, add
`bin/chessy-1.6` to any chess program as a UCI engine.

## 3. Train (optional)

A trained network is already in `models/chessy-1.6.nnue`. To collect more data
and train a new one, put Stockfish in `stockfish/` (or set `STOCKFISH_PATH`),
create `training_config.json`:

```json
{ "numGames": 20000, "threads": 6, "maxTrainingHours": 2 }
```

then run:

```bash
cp models/chessy-1.6.nnue models/chessy-1.6.backup.nnue
bin/chessy-1.6 --train
```

Each thread runs its own Stockfish (about 250 MB of memory).

See [README.md](README.md) for all settings, how training works, and how to
measure strength.
