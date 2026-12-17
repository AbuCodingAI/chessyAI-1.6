#!/usr/bin/env python3
"""
AlphaZero-style improvement loop for Chessy:

    play itself  ->  train on those games  ->  keep the new network only if it
    beats the current one  ->  repeat

Chessy's own alpha-beta search picks the moves (there is no policy network or
Monte Carlo tree search) and no other engine takes part.

Finished steps are recorded, so an interrupted run continues where it stopped
when started again with the same --dir.

Requires python-chess for the matches (see match.py).
"""

import argparse
import json
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def log(text):
    print(f"[{time.strftime('%H:%M:%S')}] {text}", flush=True)


def run(command, logfile):
    with open(logfile, "w") as out:
        code = subprocess.run(command, cwd=ROOT, stdout=out, stderr=subprocess.STDOUT).returncode
    if code != 0:
        sys.exit(f"Step failed (exit {code}); see {logfile}")
    return Path(logfile).read_text()


def match(args, first, second, seed, logfile):
    """Returns (score of `first`, summary line)."""
    command = [sys.executable, str(ROOT / "tools" / "match.py"),
               "--engine1", f"'{args.engine}'", "--option1", f"EvalFile={first}",
               "--option1", "Hash=8",
               "--engine2", f"'{args.engine}'", "--option2", f"EvalFile={second}",
               "--option2", "Hash=8",
               "--games", str(args.match_games), "--nodes", str(args.match_nodes),
               "--concurrency", str(args.threads), "--seed", str(seed)]
    text = run(command, logfile)
    line = next(l for l in text.splitlines() if l.startswith("FINAL"))
    wins, draws, losses = map(int, re.search(r"\+(\d+) =(\d+) -(\d+)", line).groups())
    return (wins + draws / 2) / (wins + draws + losses), line.split(": ", 1)[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--engine", default=str(ROOT / "bin" / "chessy-1.6"))
    parser.add_argument("--start", default=str(ROOT / "models" / "chessy-1.6.nnue"))
    parser.add_argument("--dir", default=str(ROOT / "data" / "selfplay"))
    parser.add_argument("--generations", type=int, default=5)
    parser.add_argument("--games", type=int, default=20000, help="self-play games per generation")
    parser.add_argument("--nodes", type=int, default=5000, help="self-play nodes per move")
    parser.add_argument("--window", type=int, default=4,
                        help="train on the games of this many latest generations")
    parser.add_argument("--epochs", type=int, default=30)
    parser.add_argument("--learning-rate", type=float, default=0.0005)
    parser.add_argument("--result-weight", type=float, default=0.5,
                        help="how much the target follows who won, versus the search score")
    parser.add_argument("--blunder-rate", type=float, default=0.02)
    parser.add_argument("--threads", type=int, default=12)
    parser.add_argument("--match-games", type=int, default=800)
    parser.add_argument("--match-nodes", type=int, default=20000)
    parser.add_argument("--positions", default="",
                        help="a file of FENs (one per line): part of the self-play games start from these, "
                             "see tools/master_positions.py")
    parser.add_argument("--positions-share", type=float, default=0.3,
                        help="share of the games that start from --positions")
    parser.add_argument("--gate", type=float, default=0.51,
                        help="match score a new network needs to replace the current one")
    args = parser.parse_args()
    args.engine = str(Path(args.engine).resolve())

    work = Path(args.dir).resolve()
    work.mkdir(parents=True, exist_ok=True)
    origin = work / "gen0.nnue"
    if not origin.exists():
        shutil.copy(args.start, origin)
    state_path = work / "state.json"
    state = json.loads(state_path.read_text()) if state_path.exists() else \
        {"best": str(origin), "generations": []}

    for generation in range(len(state["generations"]) + 1, args.generations + 1):
        started = time.time()
        best = state["best"]
        data = work / f"gen{generation}.bin"
        finished = work / f"gen{generation}.bin.done"
        candidate = work / f"gen{generation}.nnue"

        if not finished.exists():
            data.unlink(missing_ok=True)  # drop a partial file from an interrupted run
            config = work / f"gen{generation}-play.json"
            play = {"numGames": args.games, "selfPlayNetwork": best,
                    "selfPlayNodes": args.nodes, "threads": args.threads,
                    "blunderRate": args.blunder_rate, "dataPath": str(data)}
            if args.positions:
                play.update({"positionsFile": str(Path(args.positions).resolve()), "positionsShare": args.positions_share})
            config.write_text(json.dumps(play, indent=2))
            log(f"generation {generation}: self-play with {Path(best).name}")
            run([args.engine, "--generate-data", str(config)], work / f"gen{generation}-play.log")
            finished.touch()
        positions = data.stat().st_size // 32

        # Replay window: the newest games go last, where validation is taken from
        window = work / "window.bin"
        first = max(1, generation - args.window + 1)
        with open(window, "wb") as out:
            for g in range(first, generation + 1):
                with open(work / f"gen{g}.bin", "rb") as source:
                    shutil.copyfileobj(source, out)
        window_positions = window.stat().st_size // 32

        config = work / f"gen{generation}-train.json"
        config.write_text(json.dumps({
            "numGames": 0, "dataPath": str(window), "initialNetworkPath": best,
            "modelOutputPath": str(candidate), "threads": args.threads,
            "epochs": args.epochs, "learningRate": args.learning_rate,
            "resultWeight": args.result_weight, "patienceEpochs": 8,
            "benchmarkGames": 0}, indent=2))
        log(f"generation {generation}: training on {window_positions:,} positions")
        run([args.engine, "--train", str(config)], work / f"gen{generation}-train.log")

        log(f"generation {generation}: match against the current network")
        score, versus_best = match(args, candidate, best, 100 + generation,
                                   work / f"gen{generation}-gate.log")
        accepted = score >= args.gate
        if accepted:
            state["best"] = str(candidate)

        record = {"generation": generation, "positions": positions,
                  "windowPositions": window_positions, "versusCurrent": versus_best,
                  "accepted": accepted}
        if accepted and best != str(origin):
            _, record["versusStart"] = match(args, candidate, origin, 200 + generation,
                                             work / f"gen{generation}-start.log")
        elif accepted:
            record["versusStart"] = versus_best
        record["minutes"] = round((time.time() - started) / 60, 1)
        state["generations"].append(record)
        state_path.write_text(json.dumps(state, indent=2))

        log(f"generation {generation}: {positions:,} new positions | vs current: {versus_best}"
            f" | {'ACCEPTED' if accepted else 'rejected'}")
        if "versusStart" in record:
            log(f"generation {generation}: vs starting network: {record['versusStart']}")

    log(f"done. Best network: {state['best']}")


if __name__ == "__main__":
    main()
