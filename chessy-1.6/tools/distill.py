#!/usr/bin/env python3
"""
Teach Chessy from Stockfish's opinion of positions out of strong players' games.

    master games -> Stockfish scores quiet positions -> fine-tune Chessy's current network
    on them (mixed with older data) -> keep the new network only if it beats the current one

This is the one place where another engine teaches Chessy: the labels are Stockfish's search
scores (centipawns), not Chessy's own. Unlike tools/selfplay.py the starting point is the
current network, trained a little at a low learning rate.

  python tools/distill.py --games data/master-games.pgn --dir data/distill

Finished steps are recorded, so an interrupted run continues where it stopped.
Requires python-chess.
"""

import argparse
import json
import random
import struct
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import chess
import chess.engine
import chess.pgn

sys.path.insert(0, str(Path(__file__).resolve().parent))
from selfplay import ROOT, log, match, run  # noqa: E402

MAX_SCORE = 3000
RECORD = struct.Struct("<Q16sh BB4s")  # occupancy, pieces, score, result, side to move, reserved
assert RECORD.size == 32
UNKNOWN = 3
PIECE = {chess.PAWN: 1, chess.KNIGHT: 2, chess.BISHOP: 3, chess.ROOK: 4, chess.QUEEN: 5, chess.KING: 6}


def pack(board, white_score):
    """One position in the 32-byte format of src/training/datagen.h."""
    pieces = bytearray(16)
    occupancy = 0
    for i, square in enumerate(sorted(board.piece_map())):
        piece = board.piece_map()[square]
        code = PIECE[piece.piece_type] | (8 if piece.color == chess.BLACK else 0)
        pieces[i // 2] |= code << (4 * (i % 2))
        occupancy |= 1 << square
    return RECORD.pack(occupancy, bytes(pieces), white_score, UNKNOWN,
                       0 if board.turn == chess.WHITE else 1, b"\0" * 4)


def candidates(path, first, every, rng):
    """Quiet positions: not in check, last move neither a capture nor a check, 6-32 pieces."""
    with open(path) as handle:
        while (game := chess.pgn.read_game(handle)) is not None:
            board = game.board()
            offset = rng.randrange(every)
            for ply, move in enumerate(game.mainline_moves(), 1):
                capture = board.is_capture(move)
                board.push(move)
                if ply >= first and (ply + offset) % every == 0 and not capture \
                        and not board.is_check() and 6 <= len(board.piece_map()) <= 32 \
                        and not board.is_game_over():
                    yield board.fen()


def label(args, out_path):
    rng = random.Random(args.seed)
    fens = list(dict.fromkeys(candidates(args.games, args.first_ply, args.every, rng)))
    rng.shuffle(fens)
    if args.limit:
        fens = fens[:args.limit]
    log(f"labelling {len(fens):,} positions with Stockfish ({args.movetime}s each, {args.workers} workers)")
    done = [0]

    def worker(job):
        chunk_id, chunk = job
        engine = chess.engine.SimpleEngine.popen_uci(args.stockfish, timeout=120)
        engine.configure({"Hash": 16, "Threads": 1})
        records = []
        part = open(f"{out_path}.part{chunk_id}", "wb")  # kept as it goes, so an interrupted run loses little
        try:
            for fen in chunk:
                board = chess.Board(fen)
                info = engine.analyse(board, chess.engine.Limit(time=args.movetime))
                cp = info["score"].white().score()  # None for a mate: skipped
                done[0] += 1
                if done[0] % 5000 == 0:
                    log(f"  labelled {done[0]:,} / {len(fens):,}")
                if cp is not None and abs(cp) <= MAX_SCORE:
                    records.append(pack(board, cp))
                    part.write(records[-1])
                    if len(records) % 500 == 0:
                        part.flush()
        finally:
            part.close()
            try:
                engine.quit()
            except Exception:
                engine.close()
        return records

    chunks = [fens[i::args.workers] for i in range(args.workers)]
    kept = 0
    with open(out_path, "wb") as out, ThreadPoolExecutor(max_workers=args.workers) as pool:
        for records in pool.map(worker, enumerate(chunks)):
            out.write(b"".join(records))
            kept += len(records)
    return kept


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--games", default=str(ROOT / "data" / "master-games.pgn"))
    parser.add_argument("--stockfish", default=str(ROOT / "stockfish" / "stockfish"))
    parser.add_argument("--engine", default=str(ROOT / "bin" / "chessy-1.6"))
    parser.add_argument("--start", default=str(ROOT / "models" / "chessy-1.6.nnue"))
    parser.add_argument("--dir", default=str(ROOT / "data" / "distill"))
    parser.add_argument("--old-data", default=str(ROOT / "data" / "positions.bin"),
                        help="older labelled positions mixed in so the network does not forget")
    parser.add_argument("--old-share", type=float, default=0.5,
                        help="old positions as a share of the mix")
    parser.add_argument("--first-ply", type=int, default=10)
    parser.add_argument("--every", type=int, default=3, help="one position every this many plies")
    parser.add_argument("--movetime", type=float, default=0.1, help="Stockfish seconds per position")
    parser.add_argument("--workers", type=int, default=12)
    parser.add_argument("--seed", type=int, default=7, help="which positions are picked from each game")
    parser.add_argument("--label-only", action="store_true", help="stop after labelling")
    parser.add_argument("--extra-labels", nargs="*", default=[], help="more labelled files to train on")
    parser.add_argument("--limit", type=int, default=0, help="label at most this many positions")
    parser.add_argument("--epochs", type=int, default=15)
    parser.add_argument("--learning-rate", type=float, default=0.0002)
    parser.add_argument("--threads", type=int, default=12)
    parser.add_argument("--match-games", type=int, default=800)
    parser.add_argument("--match-nodes", type=int, default=20000)
    parser.add_argument("--gate", type=float, default=0.51)
    args = parser.parse_args()
    args.engine = str(Path(args.engine).resolve())

    work = Path(args.dir).resolve()
    work.mkdir(parents=True, exist_ok=True)
    origin = work / "start.nnue"
    if not origin.exists():
        origin.write_bytes(Path(args.start).read_bytes())

    labels, marker = work / "labels.bin", work / "labels.done"
    if not marker.exists():
        count = label(args, labels)
        marker.write_text(str(count))
    if args.label_only:
        return
    count = labels.stat().st_size // 32
    log(f"{count:,} Stockfish-labelled positions")

    # Mix: all new positions plus a random sample of the older data, shuffled together
    rng = random.Random(11)
    blob = labels.read_bytes() + b"".join(Path(extra).read_bytes() for extra in args.extra_labels)
    count = len(blob) // 32
    new = [blob[i:i + 32] for i in range(0, count * 32, 32)]
    old_total = Path(args.old_data).stat().st_size // 32 if Path(args.old_data).exists() else 0
    want_old = min(old_total, int(count * args.old_share / (1 - args.old_share)))
    old = []
    if want_old:
        with open(args.old_data, "rb") as handle:
            data = handle.read()
        for index in rng.sample(range(old_total), want_old):
            old.append(data[index * 32:index * 32 + 32])
    mix = new + old
    rng.shuffle(mix)
    window = work / "mix.bin"
    window.write_bytes(b"".join(mix))
    log(f"training on {len(mix):,} positions ({len(new):,} new, {len(old):,} older)")

    candidate = work / "candidate.nnue"
    config = work / "train.json"
    config.write_text(json.dumps({
        "numGames": 0, "dataPath": str(window), "initialNetworkPath": str(origin),
        "modelOutputPath": str(candidate), "threads": args.threads,
        "epochs": args.epochs, "learningRate": args.learning_rate,
        "resultWeight": 0.0, "patienceEpochs": 5, "benchmarkGames": 0}, indent=2))
    run([args.engine, "--train", str(config)], work / "train.log")

    log("match against the current network")
    score, versus = match(args, candidate, origin, 301, work / "gate.log")
    accepted = score >= args.gate
    log(f"vs current: {versus} | {'ACCEPTED' if accepted else 'rejected'}")
    (work / "result.json").write_text(json.dumps(
        {"versusCurrent": versus, "accepted": accepted, "positions": len(mix)}, indent=2))
    if accepted:
        log(f"new network: {candidate} (copy it to models/ to use it)")


if __name__ == "__main__":
    main()
