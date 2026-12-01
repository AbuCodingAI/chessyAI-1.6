#!/usr/bin/env python3
"""
Make tactics puzzles for the website.

Weak Chessy players play each other, which produces natural mistakes. Stockfish
then looks for positions with exactly one clearly winning move. Writes
web/public/data/puzzles.json, keeping the puzzles already in it, so an
interrupted run can simply be started again.

    python tools/make_puzzles.py [--stockfish stockfish/stockfish] [--count 72]

Requires python-chess.
"""

import argparse
import json
import os
import random
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import chess
import chess.engine

import board as web  # the casual playing levels
from match import random_opening

ROOT = Path(__file__).resolve().parent.parent
VALUE = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9,
         chess.KING: 100}
DEPTH = 16


def material(board, color):
    return sum(VALUE[p.piece_type] * (1 if p.color == color else -1)
               for p in board.piece_map().values() if p.piece_type != chess.KING)


def unique_best(sf, board):
    """(move, score, line) when one move is far better than all others."""
    lines = sf.analyse(board, chess.engine.Limit(depth=DEPTH), multipv=2, game=object())
    best = lines[0]["score"].relative
    if len(lines) < 2:
        return None
    second = lines[1]["score"].relative
    value, other = best.score(mate_score=100000), second.score(mate_score=100000)
    if best.is_mate() and best.mate() > 0:
        clear = not (second.is_mate() and second.mate() > 0)
    else:
        clear = value >= 250 and other <= 80 and value - other >= 250
    return (lines[0]["pv"][0], best, lines[0]["pv"]) if clear else None


def theme_of(board, move, score):
    if score.is_mate():
        return f"Mate in {score.mate()}"
    after = board.copy()
    after.push(move)
    mover = after.piece_type_at(move.to_square)
    targets = [s for s in after.attacks(move.to_square)
               if after.color_at(s) == after.turn and
               (VALUE[after.piece_type_at(s)] > VALUE[mover] or
                not after.is_attacked_by(after.turn, s) and after.piece_type_at(s) != chess.PAWN)]
    if len(targets) >= 2:
        return "Fork"
    if board.is_capture(move) and not board.is_attacked_by(not board.turn, move.to_square):
        return "Loose piece"
    return "Win material" if board.is_capture(move) or after.is_check() else "Quiet winner"


RATING = {"Loose piece": 700, "Mate in 1": 800, "Fork": 1100, "Mate in 2": 1250,
          "Win material": 1350, "Mate in 3": 1600, "Quiet winner": 1750}


def puzzle_from(sf, board):
    found = unique_best(sf, board)
    if not found:
        return None
    move, score, line = found
    if score.is_mate() and score.mate() > 3:
        return None
    if not score.is_mate():
        if material(board, board.turn) > 1:
            return None  # already ahead: not much of a puzzle
        previous = board.peek() if board.move_stack else None
        if previous and move.to_square == previous.to_square:
            return None  # a plain recapture

    theme = theme_of(board, move, score)
    start, play, solution = material(board, board.turn), board.copy(stack=False), []
    while True:
        solution.append(move.uci())
        play.push(move)
        if play.is_checkmate():
            break
        if len(solution) >= 5 or len(line) < 2:
            if score.is_mate():
                return None
            break
        reply = line[1]
        if reply not in play.legal_moves:
            return None
        after_reply = play.copy(stack=False)
        after_reply.push(reply)
        # Stop once the material is won and nothing needs finding
        if not score.is_mate() and material(play, board.turn) - start >= 2 and \
                not after_reply.is_check() and not play.is_check():
            break
        following = unique_best(sf, after_reply)
        if not following:
            if score.is_mate():
                return None
            break
        solution.append(reply.uci())
        play = after_reply
        move, _, line = following
    if not score.is_mate() and material(play, board.turn) - start < 2 and len(solution) == 1 \
            and theme not in ("Fork", "Quiet winner"):
        return None
    # The site promotes to a queen by default, so the solver must never need less
    if any(m[4:] not in ("", "q") for m in solution[::2]):
        return None
    bonus = 100 * (len(solution) // 2) if not score.is_mate() else 0
    return {"fen": board.fen(), "solution": solution, "theme": theme,
            "rating": RATING[theme] + bonus + random.randrange(-40, 41, 10)}


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--stockfish", default=str(ROOT / "stockfish" / "stockfish"))
    parser.add_argument("--count", type=int, default=72)
    parser.add_argument("--threads", type=int, default=8)
    parser.add_argument("--out", default=str(ROOT.parent / "web/public/data/puzzles.json"))
    args = parser.parse_args()
    limit = args.count // 5  # at most this many per theme, for variety

    local, engines, lock = threading.local(), [], threading.Lock()
    puzzles, per_theme, seen = [], {}, set()
    if Path(args.out).exists():
        for puzzle in json.loads(Path(args.out).read_text()):
            puzzles.append(puzzle)
            seen.add(puzzle["fen"].split()[0])
            per_theme[puzzle["theme"]] = per_theme.get(puzzle["theme"], 0) + 1

    def pair():
        if not hasattr(local, "pair"):
            me = chess.engine.SimpleEngine.popen_uci(str(ROOT / "bin" / "chessy-1.6"))
            sf = chess.engine.SimpleEngine.popen_uci(os.path.abspath(args.stockfish), timeout=120)
            local.pair = (me, sf)
            with lock:
                engines.extend(local.pair)
        return local.pair

    def play(number):
        if len(puzzles) >= args.count:
            return
        me, sf = pair()
        board = random_opening(900000 + 10000 * len(puzzles) + number, plies=6)
        while not board.is_game_over() and board.ply() < 100 and len(puzzles) < args.count:
            level = web.LEVELS["beginner" if number % 2 else "easy"]
            board.push(web.choose_move(me, board, level, number))
            if board.ply() < 12 or board.is_game_over():
                continue
            quick = sf.analyse(board, chess.engine.Limit(depth=8), game=object())["score"].relative
            if quick.score(mate_score=100000) < 250:
                continue
            puzzle = puzzle_from(sf, board)
            if not puzzle:
                continue
            with lock:
                key = board.board_fen()
                if key not in seen and per_theme.get(puzzle["theme"], 0) < limit:
                    seen.add(key)
                    per_theme[puzzle["theme"]] = per_theme.get(puzzle["theme"], 0) + 1
                    puzzles.append(puzzle)
                    print(len(puzzles), puzzle["theme"], puzzle["fen"], flush=True)
                    save()
            return  # one puzzle per game keeps them different

    def save():
        out = Path(args.out)
        out.parent.mkdir(parents=True, exist_ok=True)
        ordered = sorted(puzzles, key=lambda p: (p["rating"], p["fen"]))
        for number, puzzle in enumerate(ordered, 1):
            puzzle["id"] = number
        out.write_text("[\n" + ",\n".join(json.dumps(p) for p in ordered) + "\n]\n")

    with ThreadPoolExecutor(max_workers=args.threads) as pool:
        list(pool.map(play, range(1500)))
    save()
    for engine in engines:
        engine.quit()
    print(f"{len(puzzles)} puzzles: {per_theme}")


if __name__ == "__main__":
    main()
