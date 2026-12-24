# Networks

Each network is a small file kept in git. This note says which is which and how it did.

| File | What it is | Result |
|---|---|---|
| `chessy-1.6.nnue` | The installed network (commit `5a37b7d`): trained on Stockfish-scored positions from 5,268 master games | +47 Elo over the previous network in 800 games. Scored 54% over 24 games against Stockfish limited to 3190. The site rates Chessy 1.6 at 3250 by hand |
| `chessy-1.6-before-distill.nnue` | The network before the Stockfish labels, kept to compare against | The baseline for the +47 |
| `chessy-1.6-stockfish.nnue` | An intermediate network from the Stockfish-label training | Not installed |
| `chessy-1.6-trained.bin` | Raw trainer output the `.nnue` files come from | |

## Rating ladder

Score of each installed network against Stockfish limited by Elo, so a new one can be compared with every earlier one. Add a row after each match (10|0, same openings).

| Network | Opponent | Games | Score |
|---|---|---|---|
| `chessy-1.6.nnue` | Stockfish 3190 | 24 | 54% (about 3110 to 3330 with 24 games) |

Unlimited Stockfish still wins every game, by slow small losses and not by blunders.
