# Chessy 1.6

A UCI chess engine in C++17 with a small efficiently-updatable neural network
(NNUE style) trained on Stockfish evaluations. No external libraries.

## Build

```bash
./build.sh                      # Linux / macOS  ->  bin/chessy-1.6
build.bat                       # Windows (Visual Studio 2022)
```

Needs CMake 3.16+ and a C++17 compiler. The build targets CPUs with AVX2; on
older hardware add `-DCHESSY_AVX2=OFF` to the CMake configure command.

## Play

**On a board in your browser** (Linux / macOS):

```bash
./play.sh                                    # opens http://127.0.0.1:8765/
./play.sh --net data/selfplay/gen4.nnue      # with another network
```

Click or drag the pieces. Five strength levels, take back, resign, play again,
and either colour. Games are saved to `data/games/`.
The first run installs `python-chess` into `.venv/`. On Windows, run
`pip install chess` and then `python tools/board.py --engine bin/chessy-1.6.exe`.

| Level | How it plays | Rough rating* |
|---|---|---|
| Beginner | Looks 3 half-moves ahead, often picks a weaker move | 1050 |
| Easy | Looks 4 ahead, sometimes picks a slightly weaker move | 1350 |
| Medium | Looks 4 ahead, always its best move | 1650 |
| Hard | 50,000 positions per move | not measured |
| Full | 2 seconds per move | 2900+ |

\* On the scale of Stockfish's rating limiter, from short test matches. It does
not convert directly to online or federation ratings. Beginner and Easy play common
opening moves while the game follows a known line.

**In the terminal:**

```bash
bin/chessy-1.6 --play           # you are White
bin/chessy-1.6 --play black     # you are Black
```

Moves are typed as `e2e4`, or `e7e8n` to promote to a knight.

**In a chess program** (Cute Chess, Arena, BanksiaGUI, En Croissant...): add
`bin/chessy-1.6` as a UCI engine. It loads `models/chessy-1.6.nnue` from the
folder above the executable, or from the path in `CHESSY_NET`.

| UCI option | Default | Meaning |
|---|---|---|
| `Hash` | 64 | Transposition table size in MB |
| `UseNNUE` | true | `false` switches to the hand-written evaluation |
| `EvalFile` | found automatically | Network file to load |
| `Move Overhead` | 30 | Milliseconds reserved per move for delays |
| `SyzygyPath` | `<auto>` | Folder of Syzygy endgame tables. By default `tablebases/` next to the engine is used when it exists |

The engine searches on a single thread.

## How it is trained

Stockfish is the teacher. The network learns to predict Stockfish's judgement
of a position; nothing is learned while you play.

**1. Games.** Several Stockfish processes play themselves, each game starting
from a chosen position:

| Start | Default share |
|---|---|
| 6–10 random opening moves | 60% |
| An opening with a piece removed or swapped | 20% |
| A random legal endgame | 20% |
| Your own positions (optional file) | 25% of games when set |

**2. Blunder injection.** Now and then the side to move plays a bad move (a
random one, or the one that loses the most material).

- The position the blunder is played from is **not** recorded.
- The next 8 half-moves **are** recorded, captures included, with Stockfish
  replying at full strength. The network sees the punishment.
- Positions earlier in that game do not learn the game result, because the
  blunder decided it.

**3. Positions.** Outside those punishment windows only quiet positions are
kept (not in check, best move is not a capture). Each is stored with
Stockfish's score and, where valid, the result of the game.

**4. Network.** `768 → 256 (per side) → 1`, with 8 output layers selected by
the number of pieces left. Trained with mini-batch Adam on all CPU threads,
mirrored copies of positions included. The version with the lowest error on
held-out games is saved.

**5. Check.** The new network plays the hand-written evaluation.

## Train

```bash
bin/chessy-1.6 --train                      # uses training_config.json if present
bin/chessy-1.6 --train my_config.json
bin/chessy-1.6 --generate-data my_config.json   # only collect positions
```

Stockfish is found through `STOCKFISH_PATH`, the `stockfishPath` setting, the
`stockfish/` folder or the usual system locations.

New games are **appended** to `data/positions.bin`, so repeated runs build up a
larger data set. Training itself starts from scratch each time and replaces
`models/chessy-1.6.nnue`; copy that file first if you want to keep it.

Settings (all optional):

```json
{
  "numGames": 20000,
  "stockfishNodes": 5000,
  "threads": 0,
  "positionsFile": "positions.fen",
  "positionsShare": 0.25,
  "openingWeight": 0.6,
  "imbalanceWeight": 0.2,
  "endgameWeight": 0.2,
  "blunderRate": 0.04,
  "punishPlies": 8,
  "epochs": 100,
  "patienceEpochs": 15,
  "resultWeight": 0.3,
  "benchmarkGames": 200,
  "maxTrainingHours": 0
}
```

- `numGames: 0` retrains on the data you already have.
- `threads: 0` uses every CPU thread. **Each data-generating thread runs its own
  Stockfish, about 250 MB of memory**, so lower this if memory is tight.
- `positionsFile` holds one FEN per line (`#` starts a comment). These are the
  positions you want Chessy to practise.
- `maxTrainingHours: 0` means no limit.

### Self-play training

```bash
pip install chess                       # for the judging matches
python tools/selfplay.py --generations 5
```

An AlphaZero-style loop starting from the current network: Chessy plays itself,
trains on those games (the latest four generations), and the new network
replaces the old one only if it scores at least 51% against it. Stockfish takes
no part. The starting positions and blunder rule above still apply, with a lower
blunder rate (2%) so that more positions can learn from the game result.

It differs from real AlphaZero in that moves come from the usual alpha-beta
search (no policy network or Monte Carlo tree search) and it does not start from
random play.

Networks, games and results are written to `data/selfplay/`; the installed
network is not changed. Running the command again continues an interrupted run.
To use the result, copy the best network (named in `data/selfplay/state.json`)
over `models/chessy-1.6.nnue`. The same settings are available to
`--train` as `selfPlayNetwork`, `selfPlayNodes` and `initialNetworkPath`.

### Cloud training

`train_cloud.py` writes a configuration from environment variables (`NUM_GAMES`,
`STOCKFISH_NODES`, `THREADS`, `BLUNDER_RATE`, `EPOCHS`, `MAX_TRAINING_HOURS`,
...), runs the training and serves its status over HTTP for Render. A free
cloud instance is far slower than a desktop PC and collects correspondingly
little data. Its disk may also be wiped between runs.

## Test and measure

```bash
bin/chessy-1.6 --test           # move generator and incremental-update checks
bin/chessy-1.6 --bench 13       # search speed
bin/chessy-1.6 --perft 5        # move generator node counts

pip install chess               # for the match runner only
python tools/match.py --engine1 bin/chessy-1.6 \
    --engine2 stockfish/stockfish --option2 UCI_LimitStrength=true \
    --option2 UCI_Elo=2800 --games 100 --tc 10+0.1
```

Run a match before and after any change to the search or the network: a lower
training error does not always mean stronger play.

## Layout

```
src/chess/      bitboards, board, move generation
src/engine/     search, transposition table, hand-written evaluation, tablebase probing, UCI
src/neural/     network inference
src/training/   data generation, trainer, benchmark, Stockfish connection
tools/          matches, self-play, the browser board and the puzzle maker
wasm/           builds the engine for the website (wasm/build.sh)
models/         trained networks
data/           training positions (not committed)
```

| Network in `models/` | What it is |
|---|---|
| `chessy-1.6.nnue` | **In use.** Fourth self-play generation; scored 63.5% (about +97 Elo) against the one below over 240 games at 10s+0.1 |
| `chessy-1.6-stockfish.nnue` | Trained on Stockfish evaluations only; the starting point for self-play |
| `chessy-1.6-trained.bin` | Belongs to the previous engine and is no longer read |

A plain `--train` run replaces `chessy-1.6.nnue` with a network trained from
scratch on `data/positions.bin`, without the self-play gain.

## Endgame tablebases

With Syzygy tables on disk the engine plays every ending of up to that many pieces perfectly: a won ending is
played out of the tables (fastest win first), a drawn or lost one is searched among the moves that keep the
result, and the search stops at any position it can look up (so it also steers into won endings from one
piece more). Reading the files uses [Fathom](https://github.com/jdart1/Fathom) (MIT, in `third_party/fathom`).

    ./tools/get_tablebases.sh        # 3, 4 and 5 pieces, about 1 GB, into tablebases/
    ./tools/test_tablebase.sh        # checks the engine against known endings

Six-piece tables are about 150 GB and seven-piece ones are far larger; set `SyzygyPath` to use them. The
WebAssembly build has no files to read, so the website asks the Lichess tablebase service instead (7 pieces).
