#!/usr/bin/env python3
"""Positions from master games where one side is slightly better, as a FEN list for Chessy's training.

  python tools/master_positions.py data/master-games.pgn --out data/master-positions.fen \
      --engine stockfish/stockfish --low 50 --high 100

Positions are taken from the middle of each game (--first-ply .. --last-ply) every --every plies. Each is
scored by Stockfish and kept when the edge, for either side, is between --low and --high centipawns.
Positions in check or with fewer than 10 pieces are skipped. Duplicates are dropped. Training then starts
games from these positions (see `--positions` in tools/selfplay.py), and the labels come from the engine's
own search, not from how the master game ended.
"""
import argparse
import sys
from concurrent.futures import ThreadPoolExecutor

import chess
import chess.engine
import chess.pgn


def candidates(path, first, last, every):
    with open(path) as handle:
        while (game := chess.pgn.read_game(handle)) is not None:
            board = game.board()
            for ply, move in enumerate(game.mainline_moves(), 1):
                board.push(move)
                if first <= ply <= last and (ply - first) % every == 0 and not board.is_check():
                    if len(board.piece_map()) >= 10 and not board.is_game_over():
                        yield board.fen()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("pgn")
    parser.add_argument("--out", default="data/master-positions.fen")
    parser.add_argument("--engine", default="stockfish/stockfish")
    parser.add_argument("--low", type=int, default=50)
    parser.add_argument("--high", type=int, default=100)
    parser.add_argument("--first-ply", type=int, default=14)
    parser.add_argument("--last-ply", type=int, default=70)
    parser.add_argument("--every", type=int, default=8)
    parser.add_argument("--movetime", type=float, default=0.15)
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--limit", type=int, default=0, help="stop after this many kept positions (0 = all)")
    args = parser.parse_args()

    fens = list(dict.fromkeys(f.split(" ")[0] + " " + " ".join(f.split(" ")[1:4]) + " 0 1" for f in candidates(args.pgn, args.first_ply, args.last_ply, args.every)))
    print(f"{len(fens)} positions to score", flush=True)
    kept, seen = [], [0]

    def worker(chunk):
        engine = chess.engine.SimpleEngine.popen_uci(args.engine, timeout=60)
        found = []
        try:
            for fen in chunk:
                board = chess.Board(fen)
                info = engine.analyse(board, chess.engine.Limit(time=args.movetime))
                cp = info["score"].white().score(mate_score=10000)
                seen[0] += 1
                if cp is not None and args.low <= abs(cp) <= args.high:
                    found.append(fen)
                if seen[0] % 200 == 0:
                    print(f"  scored {seen[0]} / {len(fens)}", flush=True)
        finally:
            engine.quit()
        return found

    chunks = [fens[i::args.workers] for i in range(args.workers)]
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        for found in pool.map(worker, chunks):
            kept += found
    if args.limit:
        kept = kept[:args.limit]
    with open(args.out, "w") as out:
        out.write("# Master-game positions with a small edge for one side, for Chessy's training\n")
        out.write("\n".join(kept) + "\n")
    print(f"kept {len(kept)} of {len(fens)} positions in {args.out}")


if __name__ == "__main__":
    sys.exit(main())
