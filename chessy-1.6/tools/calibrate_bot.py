#!/usr/bin/env python3
"""
Find the search limit that makes Chessy play at a chosen rating, for the site's bots (web/public/js/bots.js).

Chessy searches a fixed number of nodes per move (the same limit the website uses, so the result carries over
to the browser engine) and plays Stockfish limited to the target rating, from twelve openings with both colours.

  python tools/calibrate_bot.py --elo 2200 --nodes 1500 4000 10000 --games 48
"""
import argparse
import math
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import chess
import chess.engine

sys.path.insert(0, str(Path(__file__).resolve().parent))
from opening_match import OPENINGS  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent


def game(args, nodes, number):
    """Chessy's score (1, 0.5, 0) for one game."""
    _, sans = list(OPENINGS.values())[number // 2 % len(OPENINGS)]
    board = chess.Board()
    for san in sans.split():
        board.push_san(san)
    chessy_white = number % 2 == 0
    chessy = chess.engine.SimpleEngine.popen_uci(str(ROOT / "bin" / "chessy-1.6"), timeout=60)
    stockfish = chess.engine.SimpleEngine.popen_uci(str(ROOT / "stockfish" / "stockfish"), timeout=120)
    try:
        stockfish.configure({"UCI_LimitStrength": True, "UCI_Elo": args.elo, "Threads": 1, "Hash": 16})
        while not board.is_game_over(claim_draw=True) and board.ply() < 400:
            if (board.turn == chess.WHITE) == chessy_white:
                move = chessy.play(board, chess.engine.Limit(nodes=nodes)).move
            else:
                move = stockfish.play(board, chess.engine.Limit(time=args.movetime)).move
            board.push(move)
    finally:
        for engine in (chessy, stockfish):
            try:
                engine.quit()
            except Exception:
                engine.close()
    outcome = board.outcome(claim_draw=True)
    if outcome is None or outcome.winner is None:
        return 0.5
    return 1.0 if outcome.winner == chessy_white else 0.0


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--elo", type=int, default=2200)
    parser.add_argument("--nodes", type=int, nargs="+", required=True)
    parser.add_argument("--games", type=int, default=48, help="games for each node limit")
    parser.add_argument("--movetime", type=float, default=0.5, help="Stockfish seconds per move")
    parser.add_argument("--concurrency", type=int, default=8)
    args = parser.parse_args()

    for nodes in args.nodes:
        with ThreadPoolExecutor(args.concurrency) as pool:
            scores = list(pool.map(lambda n: game(args, nodes, n), range(args.games)))
        score = sum(scores) / len(scores)
        clipped = min(0.99, max(0.01, score))
        rating = args.elo - 400 * math.log10(1 / clipped - 1)
        print(f"nodes {nodes}: +{scores.count(1.0)} ={scores.count(0.5)} -{scores.count(0.0)}  "
              f"score {score:.1%}  about {rating:.0f}", flush=True)


if __name__ == "__main__":
    main()
