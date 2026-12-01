#!/usr/bin/env python3
"""
Record variant games with python-chess, so the website's own variant rules can
be checked against it. Writes web/test/variant-games.json.

    python tools/make_variant_fixtures.py [--games 40] [--out FILE]

Each game stores its moves, a fingerprint of the legal moves in every position,
and how it ended. Requires python-chess.
"""

import argparse
import json
import random
from pathlib import Path

import chess
import chess.variant

ROOT = Path(__file__).resolve().parent.parent
BOARDS = {"antichess": chess.variant.AntichessBoard, "crazyhouse": chess.variant.CrazyhouseBoard,
          "threecheck": chess.variant.ThreeCheckBoard}


def fingerprint(moves):
    value = 2166136261
    for byte in ",".join(sorted(moves)).encode():
        value = ((value ^ byte) * 16777619) & 0xFFFFFFFF
    return value


def result_of(board):
    """None while the game goes on, else "w", "b" or "draw" (the site's rules)."""
    if board.is_variant_end() or not any(board.legal_moves):
        if board.is_variant_win():
            return "w" if board.turn else "b"
        if board.is_variant_loss():
            return "b" if board.turn else "w"
        if board.is_checkmate():
            return "b" if board.turn else "w"
        return "draw"
    if board.uci_variant == "antichess" and board.is_insufficient_material():
        return "draw"
    if board.uci_variant == "3check" and chess.popcount(board.occupied) == 2:
        return "draw"
    if board.uci_variant != "crazyhouse" and board.halfmove_clock >= 100:
        return "draw"
    if board.is_repetition(3):
        return "draw"
    return None


def record(variant, rng):
    board = BOARDS[variant]()
    moves, prints = [], []
    while result_of(board) is None and len(moves) < 300:
        legal = list(board.legal_moves)
        prints.append(fingerprint(m.uci() for m in legal))
        # Favour captures, checks, promotions and drops, to reach unusual positions
        weights = [1 + 4 * board.is_capture(m) + 3 * board.gives_check(m) +
                   8 * bool(m.promotion) + (0.15 if m.drop else 0) +
                   6 * board.is_castling(m) + 6 * board.is_en_passant(m) for m in legal]
        move = rng.choices(legal, weights)[0]
        moves.append(move.uci())
        board.push(move)
    return {"variant": variant, "moves": moves, "legal": prints, "result": result_of(board)}


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--games", type=int, default=40, help="games per variant")
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--out", default=str(ROOT.parent / "web/test/variant-games.json"))
    args = parser.parse_args()
    rng = random.Random(args.seed)
    games = [record(v, rng) for v in BOARDS for _ in range(args.games)]
    Path(args.out).write_text("[\n" + ",\n".join(json.dumps(g, separators=(",", ":"))
                                                 for g in games) + "\n]\n")
    print(f"{len(games)} games, {sum(len(g['moves']) for g in games)} positions -> {args.out}")


if __name__ == "__main__":
    main()
