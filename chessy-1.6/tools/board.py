#!/usr/bin/env python3
"""
Play Chessy on a board in your browser.

    python tools/board.py [--net models/chessy-1.6.nnue] [--port 8765]

Requires python-chess (pip install chess), or just run ./play.sh.
Only this computer can connect.
"""

import argparse
import json
import math
import random
import sys
import threading
import time
import webbrowser
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import chess
import chess.engine
import chess.pgn
import chess.svg

ROOT = Path(__file__).resolve().parent.parent
PAGE = Path(__file__).resolve().with_name("board.html")



@dataclass
class Casual:
    """A weaker player that still makes sensible moves. Every legal move is
    judged by searching `depth` half-moves ahead; moves close to the best one
    are then picked at random, the closer the likelier."""
    depth: int
    spread: float  # how readily weaker moves are chosen (0 would mean never)
    worst: int     # a move this much below the best is never chosen


# The engine counts a pawn as roughly 100 and a knight as roughly 500. Against
# Stockfish set to 1320, beginner scored 18% and easy 56%.
LEVELS = {
    "beginner": Casual(depth=3, spread=120, worst=300),
    "easy": Casual(depth=4, spread=40, worst=150),
    "medium": chess.engine.Limit(depth=4),
    "hard": chess.engine.Limit(nodes=50000),
    "full": chess.engine.Limit(time=2.0),
}


# Common openings. Casual players follow them while the game does, because a
# shallow search can hardly tell sensible first moves from odd ones.
OPENINGS = [line.split() for line in """
    e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6
    e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Be7
    e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6
    e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6
    e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4
    e4 e5 Nc3 Nf6 Bc4 Nc6 d3 Bc5
    e4 e5 Bc4 Nf6 d3 c6 Nf3 d5
    e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6
    e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 g6
    e4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7
    e4 e6 d4 d5 Nc3 Nf6 Bg5 Be7
    e4 e6 d4 d5 e5 c5 c3 Nc6
    e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5
    e4 c6 d4 d5 e5 Bf5 Nf3 e6
    e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6
    d4 d5 c4 e6 Nc3 Nf6 Bg5 Be7
    d4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4
    d4 d5 Bf4 Nf6 e3 c5 c3 Nc6
    d4 d5 Nf3 Nf6 e3 e6 Bd3 c5
    d4 Nf6 c4 e6 Nc3 Bb4 e3 O-O
    d4 Nf6 c4 g6 Nc3 Bg7 e4 d6
    d4 Nf6 c4 e6 Nf3 d5 Nc3 Be7
    d4 Nf6 Bf4 e6 e3 c5 c3 Nc6
    d4 Nf6 Nf3 g6 g3 Bg7 Bg2 O-O
    c4 e5 Nc3 Nf6 Nf3 Nc6 g3 d5
    c4 Nf6 Nc3 e6 e4 d5 e5 d4
    Nf3 d5 g3 Nf6 Bg2 e6 O-O Be7
    Nf3 Nf6 c4 g6 Nc3 Bg7 e4 d6
""".strip().splitlines()]


def opening_move(board):
    """A move from OPENINGS that continues this game, or None."""
    replay = board.root()
    if replay.fen() != chess.STARTING_FEN:
        return None
    played = []
    for move in board.move_stack:
        played.append(replay.san(move))
        replay.push(move)
    n = len(played)
    next_moves = [line[n] for line in OPENINGS if len(line) > n and line[:n] == played]
    return board.parse_san(random.choice(next_moves)) if next_moves else None


def choose_move(engine, board, level, game_id):
    if not isinstance(level, Casual):
        return engine.play(board, level, game=game_id).move
    book = opening_move(board)
    if book:
        return book

    scores = {}
    for move in list(board.legal_moves):
        board.push(move)
        try:
            if board.is_checkmate():
                return move
            if (board.is_stalemate() or board.is_insufficient_material()
                    or board.is_repetition(3) or board.is_fifty_moves()):
                scores[move] = 0
            else:
                reply = engine.analyse(board, chess.engine.Limit(depth=level.depth - 1),
                                       game=game_id, info=chess.engine.INFO_SCORE)
                scores[move] = -reply["score"].relative.score(mate_score=100000)
        finally:
            board.pop()

    best = max(scores.values())
    moves = [m for m in scores if best - scores[m] <= level.worst]
    weights = [math.exp((scores[m] - best) / level.spread) for m in moves]
    return random.choices(moves, weights)[0]


class Game:
    opponent = "Chessy"      # name used in messages
    pgn_name = "Chessy 1.6"  # name written to saved games

    def __init__(self, engine, network, games_dir=None):
        self.engine = engine
        self.network = network
        self.games_dir = games_dir
        self.new(chess.WHITE)

    def new(self, human):
        if getattr(self, "board", None) and not self.saved:
            self.save("*")  # keep an abandoned game
        self.saved = False
        self.levels = []
        self.board = chess.Board()
        self.human = human
        self.resigned = False
        self.id = object()  # a new object makes the engine forget the last game

    def result(self):
        """A sentence when the game has ended, otherwise None."""
        board = self.board
        if self.resigned:
            return f"You resigned. {self.opponent} wins."
        if board.is_checkmate():
            winner = "You win" if board.turn != self.human else f"{self.opponent} wins"
            return f"Checkmate. {winner}."
        if board.is_stalemate():
            return "Draw by stalemate."
        if board.is_insufficient_material():
            return "Draw: not enough material to checkmate."
        if board.is_repetition(3):
            return "Draw by threefold repetition."
        if board.is_fifty_moves():
            return "Draw by the fifty-move rule."
        return None

    def play_human(self, uci):
        move = chess.Move.from_uci(uci)
        if self.result() or self.board.turn != self.human or move not in self.board.legal_moves:
            raise ValueError(f"not a legal move: {uci}")
        self.board.push(move)
        self.save_if_over()

    def play_engine(self, level):
        if self.result() or self.board.turn == self.human:
            return
        self.board.push(choose_move(self.engine, self.board, LEVELS[level], self.id))
        if level not in self.levels:
            self.levels.append(level)
        self.save_if_over()

    def resign(self):
        if not self.result():
            self.resigned = True
            self.save_if_over()

    def save_if_over(self):
        if self.result():
            if self.resigned:
                winner = not self.human
            else:
                winner = not self.board.turn if self.board.is_checkmate() else None
            self.save({None: "1/2-1/2", chess.WHITE: "1-0", chess.BLACK: "0-1"}[winner])

    def save(self, outcome):
        """Writes the game to data/games/ so it can be looked at later."""
        if not self.games_dir or len(self.board.move_stack) < 2:
            return
        game = chess.pgn.Game.from_board(self.board)
        names = ("You", self.pgn_name)
        white, black = names if self.human == chess.WHITE else names[::-1]
        game.headers.update({"Event": "Board game", "White": white, "Black": black,
                             "Date": time.strftime("%Y.%m.%d"), "Result": outcome,
                             "Level": ", ".join(self.levels), "Network": self.network})
        self.games_dir.mkdir(parents=True, exist_ok=True)
        path = self.games_dir / f"board-{time.strftime('%Y%m%d-%H%M%S')}.pgn"
        path.write_text(str(game) + "\n")
        self.saved = True

    def undo(self):
        """Takes back your last move and any reply to it."""
        first = 1 if self.human == chess.WHITE else 2
        if self.resigned or len(self.board.move_stack) < first:
            return
        self.board.pop()
        while self.board.turn != self.human:
            self.board.pop()

    def state(self):
        board = self.board
        replay = chess.Board()
        history = []
        for move in board.move_stack:
            history.append(replay.san(move))
            replay.push(move)
        over = self.result()
        return {
            "pieces": {chess.square_name(s): ("w" if p.color else "b") + p.symbol().upper()
                       for s, p in board.piece_map().items()},
            "legal": [] if over or board.turn != self.human else
                     [m.uci() for m in board.legal_moves],
            "history": history,
            "last": board.peek().uci() if board.move_stack else None,
            "check": chess.square_name(board.king(board.turn)) if board.is_check() else None,
            "human": "w" if self.human else "b",
            "turn": "w" if board.turn else "b",
            "over": over,
            "resigned": self.resigned,
            "fen": board.fen(),
            "network": self.network,
        }


def make_handler(game):
    lock = threading.Lock()

    class Handler(BaseHTTPRequestHandler):
        def reply(self, body, content_type="application/json", status=200):
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path == "/":
                self.reply(PAGE.read_bytes(), "text/html; charset=utf-8")
            elif self.path == "/state":
                with lock:
                    self.reply(json.dumps(game.state()).encode())
            elif self.path.startswith("/pieces/") and self.path.endswith(".svg"):
                code = self.path[len("/pieces/"):-len(".svg")]
                if len(code) != 2 or code[0] not in "wb" or code[1] not in "PNBRQK":
                    return self.reply(b"", status=404)
                piece = chess.Piece.from_symbol(code[1] if code[0] == "w" else code[1].lower())
                self.reply(chess.svg.piece(piece).encode(), "image/svg+xml")
            else:
                self.reply(b"", status=404)

        def do_POST(self):
            # Requiring JSON stops other web pages from posting moves here
            if self.headers.get("Content-Type") != "application/json":
                return self.reply(b"", status=415)
            try:
                data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                with lock:
                    if self.path == "/new":
                        game.new(chess.BLACK if data["color"] == "b" else chess.WHITE)
                    elif self.path == "/move":
                        game.play_human(data["move"])
                    elif self.path == "/engine":
                        game.play_engine(data["level"])
                    elif self.path == "/resign":
                        game.resign()
                    elif self.path == "/undo":
                        game.undo()
                    else:
                        return self.reply(b"", status=404)
                    self.reply(json.dumps(game.state()).encode())
            except (KeyError, ValueError, chess.engine.EngineError) as error:
                self.reply(json.dumps({"error": str(error)}).encode(), status=400)

        def log_message(self, *args):
            pass

    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--engine", default=str(ROOT / "bin" / "chessy-1.6"))
    parser.add_argument("--net", default=str(ROOT / "models" / "chessy-1.6.nnue"))
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()

    network = Path(args.net).resolve()
    if not network.is_file():
        sys.exit(f"Network not found: {network}")
    engine = chess.engine.SimpleEngine.popen_uci([str(Path(args.engine).resolve())])
    try:
        engine.configure({"EvalFile": str(network), "Hash": 64})
        name = str(network.relative_to(ROOT)) if network.is_relative_to(ROOT) else str(network)
        server = ThreadingHTTPServer(("127.0.0.1", args.port),
                                     make_handler(Game(engine, name, ROOT / "data" / "games")))
        url = f"http://127.0.0.1:{args.port}/"
        print(f"Chessy ({name}) is waiting at {url}\nPress Ctrl+C to stop.", flush=True)
        if not args.no_browser:
            webbrowser.open(url)
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        engine.quit()


if __name__ == "__main__":
    main()
