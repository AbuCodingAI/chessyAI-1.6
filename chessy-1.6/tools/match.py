#!/usr/bin/env python3
"""
Play a match between two UCI engines and report the Elo difference.

Requires python-chess (pip install chess), which also acts as an independent
referee: an illegal move forfeits the game.

Examples:
  # Chessy against Stockfish limited to 2000 Elo, 100 games, 10s + 0.1s
  python tools/match.py --engine1 bin/chessy-1.6 \\
      --engine2 stockfish/stockfish --option2 UCI_LimitStrength=true \\
      --option2 UCI_Elo=2000 --games 100 --tc 10+0.1

  # Network against the classical evaluation, 100 ms per move
  python tools/match.py --engine1 bin/chessy-1.6 --engine2 bin/chessy-1.6 \\
      --option2 UseNNUE=false --games 100 --movetime 0.1
"""

import argparse
import math
import random
import shlex
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

import chess
import chess.engine

MAX_PLIES = 400


def parse_options(items):
    options = {}
    for item in items:
        name, _, value = item.partition("=")
        if value.lower() in ("true", "false"):
            options[name] = value.lower() == "true"
        elif value.lstrip("-").isdigit():
            options[name] = int(value)
        else:
            options[name] = value
    return options


def random_opening(seed, plies=8):
    """A random but not absurdly lopsided opening position."""
    rng = random.Random(seed)
    values = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9}
    while True:
        board = chess.Board()
        for _ in range(plies):
            moves = list(board.legal_moves)
            if not moves:
                break
            # Reject moves that leave a piece hanging, to keep openings fair
            safe = []
            for move in moves:
                board.push(move)
                hanging = board.is_attacked_by(board.turn, move.to_square) and \
                    board.piece_type_at(move.to_square) != chess.PAWN
                board.pop()
                if not hanging:
                    safe.append(move)
            board.push(rng.choice(safe or moves))
        balance = sum(values[t] * (len(board.pieces(t, chess.WHITE)) -
                                   len(board.pieces(t, chess.BLACK))) for t in values)
        if abs(balance) <= 1 and not board.is_game_over() and not board.is_check():
            return board


class Player:
    def __init__(self, command, options, args):
        self.engine = chess.engine.SimpleEngine.popen_uci(shlex.split(command), timeout=60)
        if options:
            self.engine.configure(options)
        self.args = args

    def close(self):
        try:
            self.engine.quit()
        except Exception:
            self.engine.close()


def play_game(opening, white, black, args, game_id):
    """Returns White's score: 1, 0.5 or 0."""
    board = opening.copy()
    base, increment = args.clock
    clocks = {chess.WHITE: base, chess.BLACK: base}
    while not board.is_game_over(claim_draw=True) and board.ply() < MAX_PLIES:
        player = white if board.turn == chess.WHITE else black
        if args.nodes:
            limit = chess.engine.Limit(nodes=args.nodes)
        elif args.movetime:
            limit = chess.engine.Limit(time=args.movetime)
        else:
            limit = chess.engine.Limit(white_clock=clocks[chess.WHITE],
                                       black_clock=clocks[chess.BLACK],
                                       white_inc=increment, black_inc=increment)
        try:
            started = time.monotonic()
            result = player.engine.play(board, limit, game=game_id)
            spent = time.monotonic() - started
        except (chess.engine.EngineError, chess.engine.EngineTerminatedError, TimeoutError) as e:
            print(f"game {game_id}: engine failure ({e!r})", file=sys.stderr)
            return 0.0 if board.turn == chess.WHITE else 1.0
        if result.move is None or result.move not in board.legal_moves:
            print(f"game {game_id}: illegal move {result.move} in {board.fen()}", file=sys.stderr)
            return 0.0 if board.turn == chess.WHITE else 1.0
        if not args.movetime and not args.nodes:
            clocks[board.turn] -= spent
            if clocks[board.turn] < 0:
                print(f"game {game_id}: time forfeit", file=sys.stderr)
                return 0.0 if board.turn == chess.WHITE else 1.0
            clocks[board.turn] += increment
        board.push(result.move)

    outcome = board.outcome(claim_draw=True)
    if outcome is None or outcome.winner is None:
        return 0.5
    return 1.0 if outcome.winner == chess.WHITE else 0.0


def elo(score):
    score = min(0.999, max(0.001, score))
    return -400 * math.log10(1 / score - 1)


def summary(wins, draws, losses):
    games = wins + draws + losses
    score = (wins + 0.5 * draws) / games
    variance = (wins * (1 - score) ** 2 + draws * (0.5 - score) ** 2 +
                losses * score ** 2) / games
    margin = 1.96 * math.sqrt(variance / games)
    text = f"+{wins} ={draws} -{losses}  score {score * 100:.1f}%"
    if 0 < score < 1:
        text += (f"  Elo {elo(score):+.0f} "
                 f"(95%: {elo(score - margin):+.0f} to {elo(score + margin):+.0f})")
    else:
        text += "  Elo: outside measurable range"
    return text


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--engine1", required=True, help="command line of the engine under test")
    parser.add_argument("--engine2", required=True, help="command line of the opponent")
    parser.add_argument("--option1", action="append", default=[], metavar="NAME=VALUE")
    parser.add_argument("--option2", action="append", default=[], metavar="NAME=VALUE")
    parser.add_argument("--games", type=int, default=100)
    parser.add_argument("--concurrency", type=int, default=4)
    parser.add_argument("--tc", default="10+0.1", help="clock in seconds: base+increment")
    parser.add_argument("--movetime", type=float, help="fixed seconds per move (overrides --tc)")
    parser.add_argument("--nodes", type=int,
                        help="fixed nodes per move: unaffected by machine load")
    parser.add_argument("--seed", type=int, default=1)
    args = parser.parse_args()
    base, _, increment = args.tc.partition("+")
    args.clock = (float(base), float(increment or 0))

    options = [parse_options(args.option1), parse_options(args.option2)]
    commands = [args.engine1, args.engine2]
    local = threading.local()
    created = []
    lock = threading.Lock()

    def players():
        if not hasattr(local, "players"):
            local.players = [Player(c, o, args) for c, o in zip(commands, options)]
            with lock:
                created.extend(local.players)
        return local.players

    def run(game):
        # Each opening is played twice with colours swapped
        opening = random_opening(args.seed * 100000 + game // 2)
        first, second = players()
        if game % 2 == 0:
            return play_game(opening, first, second, args, game)
        return 1.0 - play_game(opening, second, first, args, game)

    wins = draws = losses = 0
    try:
        with ThreadPoolExecutor(max_workers=args.concurrency) as pool:
            futures = [pool.submit(run, g) for g in range(args.games)]
            for done, future in enumerate(as_completed(futures), 1):
                score = future.result()
                wins += score == 1.0
                draws += score == 0.5
                losses += score == 0.0
                if done % 20 == 0 and done < args.games:
                    print(f"[{done}/{args.games}] {summary(wins, draws, losses)}", flush=True)
    finally:
        for player in created:
            player.close()

    print(f"FINAL {wins + draws + losses} games: {summary(wins, draws, losses)}")


if __name__ == "__main__":
    main()
