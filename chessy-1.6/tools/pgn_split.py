#!/usr/bin/env python3
"""Games of one PGN that are not in another (by their Site tag, the Lichess game link).

  python tools/pgn_split.py all.pgn --skip done.pgn --skip master-games.pgn > new.pgn
"""
import re
import sys

def games(path):
    text = open(path, encoding="utf-8", errors="replace").read()
    for block in re.split(r"\n\n\n+", text):
        if block.strip():
            match = re.search(r'\[Site "([^"]+)"\]', block)
            yield (match.group(1) if match else None), block.strip()

def main():
    args = sys.argv[1:]
    skip = set()
    while "--skip" in args:
        i = args.index("--skip")
        skip |= {site for site, _ in games(args[i + 1])}
        del args[i:i + 2]
    seen = set(skip)
    for site, block in games(args[0]):
        if site and site not in seen and block.rstrip().endswith(("1-0", "0-1", "1/2-1/2", "*")):
            seen.add(site)
            print(block + "\n\n")

main()
