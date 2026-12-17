#!/usr/bin/env python3
"""Grade every move of a PGN with Stockfish: win-chance lost per move, like the website's review.

  python tools/review_pgn.py game.pgn --engine stockfish/stockfish --time 0.5
"""
import argparse
import math

import chess
import chess.engine
import chess.pgn


def win_percent(cp):
    return 50 + 50 * (2 / (1 + math.exp(-0.00368208 * max(-1000, min(1000, cp)))) - 1)


def accuracy(loss):
    return max(0.0, min(100.0, 103.1668 * math.exp(-0.06 * loss) - 3.1669))


def kind(loss):
    return ("best" if loss < 1 else "excellent" if loss < 3 else "good" if loss < 7 else
            "inaccuracy" if loss < 12 else "mistake" if loss < 20 else "blunder")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("pgn")
    parser.add_argument("--engine", default="stockfish/stockfish")
    parser.add_argument("--time", type=float, default=0.5, help="seconds per position")
    args = parser.parse_args()
    game = chess.pgn.read_game(open(args.pgn))
    engine = chess.engine.SimpleEngine.popen_uci(args.engine, timeout=60)
    limit = chess.engine.Limit(time=args.time)
    board = game.board()
    moves = list(game.mainline_moves())
    infos = [engine.analyse(board, limit)]
    for move in moves:
        board.push(move)
        infos.append(engine.analyse(board, limit) if not board.is_game_over() else None)
    try:
        engine.quit()
    except Exception:  # an engine that is slow to shut down must not lose the report
        engine.close()

    print(f"{game.headers.get('White')} vs {game.headers.get('Black')}  {game.headers.get('Result')}  ({game.headers.get('Opening', '')})")
    board = game.board()
    totals = {chess.WHITE: [], chess.BLACK: []}
    counts = {chess.WHITE: {}, chess.BLACK: {}}
    for i, move in enumerate(moves):
        mover = board.turn
        before = infos[i]["score"].pov(mover).score(mate_score=32000)
        best = infos[i].get("pv", [None])[0]
        san = board.san(move)
        board.push(move)
        after = -infos[i + 1]["score"].pov(not mover).score(mate_score=32000) if infos[i + 1] else (32000 if board.is_checkmate() else 0)
        loss = max(0.0, win_percent(before) - win_percent(after))
        k = kind(loss)
        totals[mover].append(accuracy(loss))
        counts[mover][k] = counts[mover].get(k, 0) + 1
        if k in ("inaccuracy", "mistake", "blunder"):
            tip = ""
            if best and best != move:
                b = chess.Board(); [b.push(m) for m in moves[:i]]
                tip = f"  better: {b.san(best)}"
            print(f"  {i // 2 + 1}{'.' if mover == chess.WHITE else '...'} {san:8} {k:10} lost {loss:4.1f}% (eval {before / 100:+.2f} -> {after / 100:+.2f}){tip}")
    for side, name in ((chess.WHITE, game.headers.get("White")), (chess.BLACK, game.headers.get("Black"))):
        if totals[side]:
            print(f"{name}: accuracy {sum(totals[side]) / len(totals[side]):.0f}%  moves: " + ", ".join(f"{n} {k}" for k, n in sorted(counts[side].items())))


if __name__ == "__main__":
    main()
