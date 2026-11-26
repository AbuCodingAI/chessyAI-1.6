#!/usr/bin/env python3
"""
CHOCKER - THE ABSOLUTE MADMAN  (ULTIMATE DISRESPECT)

    python chocker.py            watch Chocker play Stockfish
    python chocker.py --play     play Chocker yourself, on a board in your browser

The rules come from CHOCKER_COMPLETE.md and docs/training/CHOCKER_GUIDE.md.
In order of priority:

    0. Disrespectful opening (moves 1-2)
    1. En passant is forced
    2. Rage mode, once the opponent has declined an en passant: 3000 Elo
    3. Winning by 3 or more: stalemate if possible
    4. Winning by 3 or more: otherwise the worst legal move
    5. Losing or close: 2800 Elo
    and promotions are to a queen only when that is stalemate (outside rage mode)

Requires python-chess (pip install chess) and Stockfish.
"""

import argparse
import os
import random
import shutil
import sys
import webbrowser
from dataclasses import dataclass
from pathlib import Path

import chess
import chess.engine

ROOT = Path(__file__).resolve().parent.parent

WINNING = 300            # centipawns: from here Chocker throws
BISHOP_PROMOTION = 500   # from here it promotes to a bishop
EVAL_DEPTH = 15
GM_DEPTH, GM_ELO = 20, 2800
RAGE_DEPTH, RAGE_ELO = 25, 3000
TIME_CAP = 60.0          # seconds; a safety net for unusually slow searches

TAUNTS = {
    "opening": [
        "[ULTIMATE DISRESPECT] Opening with maximum disrespect!",
        "[FOOL'S MATE SETUP] Let's see if you can punish this!",
    ],
    "bongcloud": ["[BONGCLOUD VARIATION] The most powerful opening!"],
    "en_passant": [
        "[HOLY HELL!] EN PASSANT IS FORCED! Google en passant!",
        "[BRICK] I MUST play en passant! It's the law!",
        "[BRICK ON PIPI] I see en passant, I play en passant. Simple.",
    ],
    "stalemate": [
        "[STALEMATE!] I'm throwing this win! ULTIMATE DISRESPECT!",
        "[TROLL COMPLETE] Stalemating from a winning position. Peak comedy!",
        "[ULTIMATE DISRESPECT] Stalemate from a winning position!",
    ],
    "throw": [
        "[THROW] That's the WORST move possible. Advantage? Gone!",
        "[CHOCKER] I'm choking harder than Hikaru in a tournament!",
        "[BLUNDER MASTER] The art of the blunder. Watch and learn!",
    ],
    "bishop": [
        "[BISHOP] BISHOP PROMOTION! ULTIMATE DISRESPECT!",
        "[UNDERPROMO] Underpromotion to bishop! Maximum disrespect!",
    ],
    "knight": ["[KNIGHT] KNIGHT PROMOTION! Horsie time!"],
    "queen_stalemate": [
        "[QUEEN STALEMATE!] The ONLY time I promote to queen - for stalemate!",
        "[ULTIMATE DISRESPECT] Queen promotion that causes stalemate! Peak comedy!",
    ],
    "rage": [
        "[RAGE MODE] YOU DIDN'T TAKE EN PASSANT?! PREPARE TO BE DESTROYED!",
        "[FURY UNLEASHED] No en passant? Time to show you REAL chess!",
        "[ULTIMATE DISRESPECT] You didn't en passant. I'm ending your career!",
    ],
    "gm": [
        "[GM MODE] Okay, time to actually try. GM mode activated.",
        "[2800 ELO] Time to show you what 2800 ELO looks like.",
        "[CALCULATED] Calculated. Precise. Deadly.",
    ],
}


@dataclass
class Decision:
    move: chess.Move
    kind: str                       # a key of TAUNTS
    evaluation: chess.engine.Score  # before the move, from Chocker's side

    def __post_init__(self):
        self.taunt = random.choice(TAUNTS[self.kind])


def show_score(score):
    if score.is_mate():
        return f"mate in {score.mate()}" if score.mate() > 0 else f"mated in {-score.mate()}"
    return f"{score.score() / 100:+.1f}"


def enraged(board, chocker_color):
    """True once the opponent could have taken en passant and did something else.
    Worked out from the moves, so taking a move back also takes back the insult."""
    replay = board.root()
    for move in board.move_stack:
        if (replay.turn != chocker_color and replay.has_legal_en_passant()
                and not replay.is_en_passant(move)):
            return True
        replay.push(move)
    return False


def opening_move(board):
    """The disrespectful first two moves, or None."""
    if board.root().fen() != chess.STARTING_FEN:
        return None
    played = [m.uci() for m in board.move_stack]
    choice = None
    if len(played) == 0:
        choice = "f2f3"
    elif len(played) == 2:
        choice = "g2g4" if played[1] == "d7d5" else "e1f2"
    elif len(played) == 1:
        choice = "e7e5" if played[0] == "e2e4" else "f7f6"
    elif len(played) == 3:
        if played[1] == "e7e5":
            choice = "e8e7"  # the docs say Kf7, but the f7 pawn is still there
        elif played[1] == "f7f6":
            choice = "g7g5"
    move = chess.Move.from_uci(choice) if choice else None
    return move if move in board.legal_moves else None


def stalemates(board, move):
    board.push(move)
    result = board.is_stalemate()
    board.pop()
    return result


class Chocker:
    def __init__(self, engine):
        self.engine = engine
        self.game = object()

    def new_game(self):
        self.game = object()

    def _strength(self, elo=None):
        options = {"UCI_LimitStrength": elo is not None}
        if elo is not None:
            options["UCI_Elo"] = elo
        self.engine.configure(options)

    def evaluate(self, board):
        self._strength()
        info = self.engine.analyse(board, chess.engine.Limit(depth=EVAL_DEPTH, time=TIME_CAP),
                                   game=self.game)
        return info["score"].relative

    def best_move(self, board, depth, elo=None, moves=None):
        self._strength(elo)
        return self.engine.play(board, chess.engine.Limit(depth=depth, time=TIME_CAP),
                                game=self.game, root_moves=moves).move

    def worst_move(self, board):
        """Judges every legal move and returns the one with the lowest score."""
        self._strength()
        lines = self.engine.analyse(board, chess.engine.Limit(depth=EVAL_DEPTH, time=TIME_CAP),
                                    multipv=board.legal_moves.count(), game=self.game)
        return min(lines, key=lambda line: line["score"].relative)["pv"][0]

    def choose(self, board):
        evaluation = self.evaluate(board)
        advantage = evaluation.score(mate_score=100000)

        move = opening_move(board)
        if move:
            king = board.piece_type_at(move.from_square) == chess.KING
            return Decision(move, "bongcloud" if king else "opening", evaluation)

        rage = enraged(board, board.turn)
        en_passant = [m for m in board.legal_moves if board.is_en_passant(m)]
        if en_passant:
            move = en_passant[0] if len(en_passant) == 1 else \
                self.best_move(board, GM_DEPTH, moves=en_passant)
            return Decision(move, "en_passant", evaluation)

        if rage:
            return Decision(self.best_move(board, RAGE_DEPTH, RAGE_ELO), "rage", evaluation)

        if advantage >= WINNING:
            # A rook that stalemates is not allowed: it would have to underpromote
            draws = [m for m in board.legal_moves
                     if m.promotion != chess.ROOK and stalemates(board, m)]
            if draws:
                # a stalemating queen promotion is the funniest of all
                queens = [m for m in draws if m.promotion == chess.QUEEN]
                move = random.choice(queens or draws)
                kind = "queen_stalemate" if move.promotion == chess.QUEEN else "stalemate"
                return Decision(move, kind, evaluation)
            move, kind = self.worst_move(board), "throw"
        else:
            move, kind = self.best_move(board, GM_DEPTH, GM_ELO), "gm"

        if move.promotion:
            move, kind = self.promote(board, move, advantage)
        return Decision(move, kind, evaluation)

    @staticmethod
    def promote(board, move, advantage):
        """Queen only if it is stalemate; otherwise bishop or knight."""
        queen = chess.Move(move.from_square, move.to_square, chess.QUEEN)
        if stalemates(board, queen):
            return queen, "queen_stalemate"
        if advantage >= BISHOP_PROMOTION:
            piece = chess.BISHOP
        elif advantage >= WINNING:
            piece = chess.KNIGHT
        else:
            piece = random.choice([chess.BISHOP, chess.KNIGHT])
        kind = "bishop" if piece == chess.BISHOP else "knight"
        return chess.Move(move.from_square, move.to_square, piece), kind


def find_stockfish(given=None):
    bundled = [ROOT / "stockfish" / "stockfish-windows-x86-64-avx2.exe",
               ROOT / "chessy-1.6" / "stockfish" / "stockfish.exe"]
    if os.name != "nt":
        # a system Stockfish, or the wrapper that runs the Windows one through wine
        bundled = [shutil.which("stockfish"), ROOT / "chessy-1.6" / "stockfish" / "stockfish"]
    for path in [given, os.environ.get("STOCKFISH_PATH"), *bundled]:
        if path and Path(path).is_file():
            return str(Path(path).resolve())
    sys.exit("Stockfish not found. Download it from https://stockfishchess.org/download/ "
             "into the stockfish/ folder, or pass --stockfish PATH.")


def play_in_browser(chocker, port, open_browser):
    sys.path.insert(0, str(ROOT / "chessy-1.6" / "tools"))
    import board as web  # the board page and server shared with Chessy

    class ChockerGame(web.Game):
        opponent = pgn_name = "Chocker"

        def new(self, human):
            super().new(human)
            self.taunts = []
            chocker.new_game()

        def say(self, text):
            self.taunts.append({"ply": len(self.board.move_stack), "text": text})

        def play_human(self, uci):
            calm = not enraged(self.board, not self.human)
            super().play_human(uci)
            if calm and enraged(self.board, not self.human):
                self.say(random.choice(TAUNTS["rage"]))

        def play_engine(self, level):
            if self.result() or self.board.turn == self.human:
                return
            decision = chocker.choose(self.board)
            san = self.board.san(decision.move)
            self.board.push(decision.move)
            self.say(f"{san}  ({show_score(decision.evaluation)})  {decision.taunt}")
            self.save_if_over()

        def undo(self):
            super().undo()
            self.taunts = [t for t in self.taunts if t["ply"] <= len(self.board.move_stack)]

        def state(self):
            return {**super().state(), "opponent": self.opponent, "levels": False,
                    "taunts": [t["text"] for t in self.taunts],
                    "rage": enraged(self.board, not self.human),
                    "footer": "Powered by Stockfish. En passant is mandatory."}

    game = ChockerGame(chocker.engine, "Stockfish", ROOT / "chessy-1.6" / "data" / "games")
    server = web.ThreadingHTTPServer(("127.0.0.1", port), web.make_handler(game))
    url = f"http://127.0.0.1:{port}/"
    print(f"Chocker is waiting at {url}\nPress Ctrl+C to stop.", flush=True)
    if open_browser:
        webbrowser.open(url)
    server.serve_forever()


def watch(chocker, color, max_moves):
    """Chocker against full-strength Stockfish, in the terminal."""
    side = "White" if color else "Black"
    print("=" * 60 + "\nCHOCKER - THE ABSOLUTE MADMAN\nULTIMATE DISRESPECT MODE\n" + "=" * 60)
    print("Opening Strategy:\n"
          "  White: 1.f3 then g4 or Kf2 (ULTIMATE DISRESPECT)\n"
          "  Black: f6/e5 then g5 or Ke7 (ULTIMATE DISRESPECT)\n\n"
          "Game Strategy:\n"
          "  - MUST play en passant (holy hell!)\n"
          "  - MUST stalemate if possible (ultimate troll)\n"
          "  - Winning (+3): Play WORST move (throw advantage)\n"
          "  - Losing: Play like 2800 GM\n"
          "  - Promotions: queen ONLY for stalemate!\n"
          "  - RAGE MODE: If opponent misses en passant = DESTRUCTION!\n" + "=" * 60)
    print(f"Chocker plays {side}.\n")
    board = chess.Board()
    while not board.is_game_over(claim_draw=True) and board.fullmove_number <= max_moves:
        number = f"{board.fullmove_number}{'.' if board.turn else '...'}"
        if board.turn == color:
            decision = chocker.choose(board)
            print(f"[Evaluation: {show_score(decision.evaluation)}]")
            print(f"Chocker {number} {board.san(decision.move)}   {decision.taunt}", flush=True)
            board.push(decision.move)
        else:
            calm = not enraged(board, color)
            move = chocker.best_move(board, EVAL_DEPTH)
            print(f"Stockfish {number} {board.san(move)}", flush=True)
            board.push(move)
            if calm and enraged(board, color):
                print(random.choice(TAUNTS["rage"]))
    print(f"\n{board}\n")
    outcome = board.outcome(claim_draw=True)
    if outcome is None:
        print(f"Stopped after {max_moves} moves.")
    elif outcome.winner is None:
        print(f"Draw ({outcome.termination.name.replace('_', ' ').lower()}). Classic Chocker!")
    else:
        print("CHOCKER WINS!" if outcome.winner == color else
              "Chocker lost. The throws were too much!")


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--play", action="store_true", help="play it yourself in the browser")
    parser.add_argument("--port", type=int, default=8766)
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--black", action="store_true", help="demo: Chocker plays Black")
    parser.add_argument("--moves", type=int, default=150, help="demo: stop after this many moves")
    parser.add_argument("--stockfish", help="path to the Stockfish program")
    args = parser.parse_args()

    engine = chess.engine.SimpleEngine.popen_uci(find_stockfish(args.stockfish), timeout=120)
    try:
        engine.configure({"Threads": min(4, os.cpu_count() or 1), "Hash": 256})
        chocker = Chocker(engine)
        if args.play:
            play_in_browser(chocker, args.port, not args.no_browser)
        else:
            watch(chocker, chess.BLACK if args.black else chess.WHITE, args.moves)
    except KeyboardInterrupt:
        print("\nGame interrupted!")
    finally:
        engine.quit()


if __name__ == "__main__":
    main()
