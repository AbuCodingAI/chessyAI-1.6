# Networks

Each network is a small file kept in git. This note says which is which and how it did.

| File | What it is | Result |
|---|---|---|
| `chessy-1.6.nnue` | The installed network (round 2): round 1's network trained further on 430,000 more Stockfish-scored positions (0.2 s each) from about 27,000 more games of strong players, mixed with the older data, 40 epochs at learning rate 0.0002 | +54 Elo over round 1 in 800 games (95%: +34 to +74). The site rates Chessy 1.6 at 3250 by hand |
| `chessy-1.6-round1.nnue` | The network from round 1 (commit `5a37b7d`): 5,268 master games | +47 Elo over the one before in 800 games. Scored 54% over 24 games against Stockfish limited to 3190 |
| `chessy-1.6-before-distill.nnue` | The network before any Stockfish labels | The baseline for the +47 |
| `chessy-1.6-stockfish.nnue` | An intermediate network from the Stockfish-label training | Not installed |
| `chessy-1.6-trained.bin` | Raw trainer output the `.nnue` files come from | |

## Rating ladder

Score of each installed network against Stockfish limited by Elo, so a new one can be compared with every earlier one. Add a row after each match (10|0, same openings).

| Network | Opponent | Games | Score |
|---|---|---|---|
| `chessy-1.6-round1.nnue` | Stockfish 3190 | 24 | 54% (+8 =10 -6) |
| `chessy-1.6.nnue` (round 2) | Stockfish 3190 | 72 | 59.7% (+21 =44 -7), about 3258 (95%: 3210 to 3310) |

The round 1 row is only 24 games (about ±100 Elo). Stockfish's rating limit stops at 3190 and is calibrated to a faster time control than 10|0, so the figure is a rating against limited Stockfish, not an official one.

Unlimited Stockfish still wins every game, by slow small losses and not by blunders.
