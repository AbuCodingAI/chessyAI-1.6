#!/usr/bin/env python3
"""
The opening index for the website's Openings page.

    python tools/make_opening_index.py

Downloads lichess-org/chess-openings (CC0, public domain) and writes web/public/data/opening-index.json:
a list of [ECO code, name, moves] for every named line, sorted by ECO code then name.
"""

import json
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCE = "https://raw.githubusercontent.com/lichess-org/chess-openings/master/{}.tsv"


def main():
    lines = []
    for letter in "abcde":
        with urllib.request.urlopen(SOURCE.format(letter), timeout=60) as response:
            for row in response.read().decode().splitlines()[1:]:
                eco, name, pgn = row.split("\t")
                lines.append([eco, name, pgn])
    lines.sort(key=lambda l: (l[0], l[1]))
    out = ROOT.parent / "web" / "public" / "data" / "opening-index.json"
    out.write_text(json.dumps(lines, separators=(",", ":"), ensure_ascii=False))
    print(f"{len(lines)} lines -> {out} ({out.stat().st_size // 1024} KB)")


main()
