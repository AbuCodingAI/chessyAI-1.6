#!/usr/bin/env python3
"""Download games of the strongest players on Lichess (open data, CC0) as one PGN file.

  python tools/fetch_master_games.py --out data/master-games.pgn --players 40 --per-player 150

Takes the top players of the classical, rapid and blitz leaderboards and exports their rated games
against other strong players (an opponent of at least --min-opponent). Lichess asks for one request
at a time and a User-Agent that says who is asking.
"""
import argparse
import json
import time
import urllib.parse
import urllib.request

API = "https://lichess.org"
HEADERS = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
           "Accept": "application/json"}


def get(url, accept=None):
    request = urllib.request.Request(url, headers={**HEADERS, **({"Accept": accept} if accept else {})})
    with urllib.request.urlopen(request, timeout=120) as response:
        return response.read().decode("utf-8", "replace")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", default="data/master-games.pgn")
    parser.add_argument("--players", type=int, default=40, help="players taken from each leaderboard")
    parser.add_argument("--per-player", type=int, default=150)
    parser.add_argument("--until", type=int, default=0, help="only games before this time (milliseconds since 1970), to reach older games")
    parser.add_argument("--min-opponent", type=int, default=2500)
    args = parser.parse_args()

    names = []
    for perf in ("classical", "rapid", "blitz"):
        board = json.loads(get(f"{API}/api/player/top/{args.players}/{perf}"))
        names += [user["username"] for user in board["users"] if user["username"] not in names]
    print(f"{len(names)} players", flush=True)

    total = 0
    with open(args.out, "w") as out:
        for name in names:
            query = urllib.parse.urlencode({"max": args.per_player, "rated": "true", "perfType": "classical,rapid,blitz",
                                            "moves": "true", "tags": "true", "clocks": "false", "evals": "false", "opening": "false", **({"until": args.until} if args.until else {})})
            try:
                text = get(f"{API}/api/games/user/{name}?{query}", accept="application/x-chess-pgn")
            except Exception as error:  # a closed account, a rate limit: carry on with the next one
                print(f"  {name}: {error}", flush=True)
                time.sleep(5)
                continue
            games = [g for g in text.strip().split("\n\n\n") if g.strip()]
            kept = 0
            for game in games:
                ratings = [int(line.split('"')[1]) for line in game.splitlines() if line.startswith(("[WhiteElo", "[BlackElo"))
                           and line.split('"')[1].isdigit()]
                if len(ratings) == 2 and min(ratings) >= args.min_opponent:
                    out.write(game.strip() + "\n\n\n")
                    kept += 1
            total += kept
            print(f"  {name}: {kept} of {len(games)} games kept ({total} so far)", flush=True)
            time.sleep(2)
    print(f"done: {total} games in {args.out}")


if __name__ == "__main__":
    main()
