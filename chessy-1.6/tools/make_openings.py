#!/usr/bin/env python3
"""
Build the opening book for the website's game review.

    python tools/make_openings.py

Downloads lichess-org/chess-openings (CC0, public domain) and writes
web/public/data/openings.json:

  book   every position on any named opening line, as sorted 32-bit hashes
         stored as differences between neighbours
  named  hash -> [ECO code, opening name], for the positions that end a line

A position is identified by its piece placement, side to move and castling
rights (hashed with FNV-1a), so transpositions are recognised. The website
computes the same hash (web/public/js/openings.js).

Requires python-chess and network access.
"""

import io
import json
import urllib.request
from pathlib import Path

import chess
import chess.pgn

ROOT = Path(__file__).resolve().parent.parent
SOURCE = "https://raw.githubusercontent.com/lichess-org/chess-openings/master/{}.tsv"


def key_of(board):
    placement, turn, castling = board.fen().split()[:3]
    return f"{placement} {turn} {castling}"


def fnv1a(text):
    value = 2166136261
    for byte in text.encode():
        value = ((value ^ byte) * 16777619) & 0xFFFFFFFF
    return value


def main():
    book, named, lines = set(), {}, 0
    for letter in "abcde":
        with urllib.request.urlopen(SOURCE.format(letter), timeout=60) as response:
            rows = response.read().decode().splitlines()[1:]
        for row in rows:
            eco, name, pgn = row.split("\t")
            game = chess.pgn.read_game(io.StringIO(pgn))
            board = game.board()
            for move in game.mainline_moves():
                board.push(move)
                book.add(fnv1a(key_of(board)))
            # Where two openings share a position, the longer line is the more specific
            hashed = fnv1a(key_of(board))
            if hashed not in named or len(pgn) > named[hashed][2]:
                named[hashed] = [eco, name, len(pgn)]
            lines += 1
    ordered = sorted(book)
    deltas = [ordered[0]] + [b - a for a, b in zip(ordered, ordered[1:])]
    out = ROOT.parent / "web/public/data/openings.json"
    out.write_text(json.dumps({
        "source": "lichess-org/chess-openings (CC0)",
        "book": deltas,
        "named": {format(h, "x"): [eco, name] for h, (eco, name, _) in named.items()},
    }, separators=(",", ":")) + "\n")
    print(f"{lines} lines, {len(ordered)} positions, {len(named)} named -> {out} ({out.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
