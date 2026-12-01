# Chessy

| Folder | What it is |
|---|---|
| [chessy-1.6/](chessy-1.6/) | The Chessy engine (C++, its own neural network), training tools and a browser board |
| [neural-ai/chocker.py](neural-ai/chocker.py) | Chocker, the troll bot (Python + Stockfish) |
| [web/](web/) | The online multiplayer site (Node.js) |
| stockfish/ | Stockfish for Windows (not in git; [download](https://stockfishchess.org/download/)) |

## Play Chessy

```bash
cd chessy-1.6
./build.sh      # first time only (Windows: build.bat)
./play.sh       # board at http://127.0.0.1:8765/
```

Training, testing and engine details: [chessy-1.6/README.md](chessy-1.6/README.md).

## Play Chocker

```bash
cd chessy-1.6
./play-chocker.sh                              # board at http://127.0.0.1:8766/
.venv/bin/python ../neural-ai/chocker.py       # watch it play Stockfish
```

On Windows: `pip install chess`, then `python neural-ai\chocker.py --play`.

Rules: [CHOCKER_COMPLETE.md](CHOCKER_COMPLETE.md),
[how to play](HOW_TO_PLAY_CHOCKER.md),
[full guide](docs/training/CHOCKER_GUIDE.md).

## Run the website

```bash
cd web
npm install
npm start
```

## Deployment

- `render.yaml` deploys the website from `web/`.
- `Dockerfile` runs cloud training of the Chessy engine.
