#!/usr/bin/env python3
"""
Chessy against Stockfish from chosen opening positions, each played with both colours.
Every finished game is saved as a PGN, so a long run can be stopped and picked up again
(games already saved are skipped).

  python tools/opening_match.py --engine1 bin/chessy-1.6 --engine2 stockfish/stockfish \
      --option2 UCI_LimitStrength=true --option2 UCI_Elo=1500 --tc 600+0 --out data/opening-match
"""
import argparse
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import chess
import chess.engine
import chess.pgn

sys.path.insert(0, str(Path(__file__).parent))
from match import MAX_PLIES, Player, parse_options  # noqa: E402

OPENINGS = {
    "queens-gambit-accepted": ("Queen's Gambit Accepted", "d4 d5 c4 dxc4"),
    "evans-gambit": ("Evans Gambit", "e4 e5 Nf3 Nc6 Bc4 Bc5 b4"),
    "modern-bc4-line": ("Modern Defence: 4.Bc4 Nf6 5.Qe2 Nc6 6.e5 Nxd4", "e4 g6 d4 Bg7 Nc3 d6 Bc4 Nf6 Qe2 Nc6 e5 Nxd4"),
    # Added for the longer matches (use --openings all)
    "giuoco-piano": ("Italian Game: Giuoco Piano", "e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3"),
    "ruy-lopez": ("Ruy Lopez: Closed", "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7"),
    "najdorf": ("Sicilian: Najdorf", "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6"),
    "caro-kann-advance": ("Caro-Kann: Advance", "e4 c6 d4 d5 e5 Bf5"),
    "qgd": ("Queen's Gambit Declined", "d4 d5 c4 e6 Nc3 Nf6"),
    "slav": ("Slav Defence", "d4 d5 c4 c6 Nf3 Nf6 Nc3"),
    "kings-indian": ("King's Indian Defence", "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6"),
    "nimzo-indian": ("Nimzo-Indian Defence", "d4 Nf6 c4 e6 Nc3 Bb4"),
    "english": ("English Opening", "c4 e5 Nc3 Nf6 Nf3 Nc6"),
}
FIRST_THREE = ["queens-gambit-accepted", "evans-gambit", "modern-bc4-line"]


def play(slug, name, sans, chessy_white, chessy, stockfish, args, out):
    board = chess.Board()
    for san in sans.split():
        board.push_san(san)
    game = chess.pgn.Game()
    game.headers.update({"Event": f"Chessy vs Stockfish, {name}", "White": "Chessy 1.6" if chessy_white else "Stockfish",
                         "Black": "Stockfish" if chessy_white else "Chessy 1.6", "Opening": name,
                         "TimeControl": f"{int(args.clock[0])}+{int(args.clock[1])}"})
    if board.move_stack:
        game.setup(chess.Board())
    node = game
    for move in board.move_stack:
        node = node.add_variation(move)
    tag = f"{slug}-{'chessy-white' if chessy_white else 'chessy-black'}"
    (out / "live").mkdir(exist_ok=True)
    (out / "live" / f"{tag}.log").write_text("")
    base, increment = args.clock
    clocks = {chess.WHITE: base, chess.BLACK: base}
    players = {chess.WHITE: chessy if chessy_white else stockfish, chess.BLACK: stockfish if chessy_white else chessy}
    forfeit = None
    while not board.is_game_over(claim_draw=True) and board.ply() < MAX_PLIES:
        limit = chess.engine.Limit(white_clock=clocks[chess.WHITE], black_clock=clocks[chess.BLACK], white_inc=increment, black_inc=increment)
        started = time.monotonic()
        result = players[board.turn].engine.play(board, limit)
        clocks[board.turn] -= time.monotonic() - started
        if clocks[board.turn] < 0:
            forfeit = board.turn
            break
        clocks[board.turn] += increment
        node = node.add_variation(result.move)
        san = board.san(result.move)
        board.push(result.move)
        # one line per move, to the screen and to a file that can be read while the game goes on
        line = (f"[{tag}] {(board.ply() + 1) // 2}{'.' if not board.turn else '...'} {san:8} "
                f"clocks W {clocks[chess.WHITE]:6.1f}s B {clocks[chess.BLACK]:6.1f}s  fen {board.fen()}")
        print(line, flush=True)
        with open(out / "live" / f"{tag}.log", "a") as live:
            live.write(line + "\n")
    if forfeit is not None:
        game.headers["Result"] = "0-1" if forfeit == chess.WHITE else "1-0"
        game.headers["Termination"] = "time forfeit"
    else:
        outcome = board.outcome(claim_draw=True)
        game.headers["Result"] = outcome.result() if outcome else "1/2-1/2"
        game.headers["Termination"] = outcome.termination.name.lower() if outcome else "move limit"
    (out / f"{slug}-{'chessy-white' if chessy_white else 'chessy-black'}.pgn").write_text(str(game) + "\n")
    result = game.headers["Result"]
    chessy_score = {"1-0": 1, "0-1": 0}.get(result, 0.5)
    chessy_score = chessy_score if chessy_white else 1 - chessy_score
    print(f"{name}, Chessy {'White' if chessy_white else 'Black'}: {result} ({game.headers['Termination']}) "
          f"-> Chessy {'wins' if chessy_score == 1 else 'loses' if chessy_score == 0 else 'draws'}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--engine1", required=True)
    parser.add_argument("--engine2", required=True)
    parser.add_argument("--option1", action="append", default=[])
    parser.add_argument("--option2", action="append", default=[])
    parser.add_argument("--tc", default="600+0", help="seconds: base+increment")
    parser.add_argument("--out", default="data/opening-match")
    parser.add_argument("--openings", choices=["three", "all"], default="three",
                        help="the first three openings (6 games) or all twelve (24 games)")
    parser.add_argument("--concurrency", type=int, default=0,
                        help="games played at the same time (default: all of them); keep it below the number of "
                             "cores, or the clocks run unfairly")
    args = parser.parse_args()
    base, _, increment = args.tc.partition("+")
    args.clock = (float(base), float(increment or 0))
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    jobs = [(slug, name, sans, white) for slug, (name, sans) in OPENINGS.items() if args.openings == "all" or slug in FIRST_THREE for white in (True, False)
            if not (out / f"{slug}-{'chessy-white' if white else 'chessy-black'}.pgn").exists()]
    created = []

    def run(job):
        # one pair of engines for each game, so the games do not disturb each other
        chessy = Player(args.engine1, parse_options(args.option1), args)
        stockfish = Player(args.engine2, parse_options(args.option2), args)
        created.extend([chessy, stockfish])
        try:
            play(*job[:3], job[3], chessy, stockfish, args, out)
        finally:
            chessy.close(); stockfish.close()

    with ThreadPoolExecutor(max_workers=args.concurrency or len(jobs) or 1) as pool:
        list(pool.map(run, jobs))
    print("DONE", flush=True)


if __name__ == "__main__":
    main()
