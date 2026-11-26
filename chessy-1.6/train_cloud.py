#!/usr/bin/env python3
"""
Chessy 1.6 Cloud Training Wrapper
Runs the C++ training engine with cloud-specific optimizations.
- Serves a health/status HTTP endpoint (required for Render web services)
- Handles monitoring and graceful shutdown
- Optional keep-alive pinging to prevent Render free tier sleep
Uses only the Python standard library.
"""

import subprocess
import os
import sys
import json
import time
import signal
import threading
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from datetime import datetime

# Always run relative to this script's directory (the Docker CMD may start
# us from a different working directory)
SCRIPT_DIR = Path(__file__).resolve().parent
os.chdir(SCRIPT_DIR)

STATUS = {
    "state": "starting",
    "started_at": datetime.now().isoformat(),
    "log_tail": [],
}
STATUS_LOCK = threading.Lock()


class HealthHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        with STATUS_LOCK:
            body = json.dumps(STATUS, indent=2).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass  # keep training logs clean


class ChessyCloudTrainer:
    def __init__(self):
        self.models_dir = Path("./models")
        self.log_file = "training.log"
        self.config_file = "training_config.json"
        self.process = None
        self.shutdown_requested = False

        self.models_dir.mkdir(exist_ok=True)

        signal.signal(signal.SIGTERM, self._handle_shutdown)
        signal.signal(signal.SIGINT, self._handle_shutdown)

    # ------------------------------------------------------------------
    def find_binary(self):
        """Locate the built training binary."""
        candidates = [
            "./bin/chessy-1.6",
            "./build/bin/chessy-1.6",
            "./bin/chessy-1.6.exe",
            "./build/bin/chessy-1.6.exe",
        ]
        for c in candidates:
            p = Path(c)
            if p.is_file():
                return str(p)
        return None

    def find_stockfish(self):
        candidates = [
            os.environ.get("STOCKFISH_PATH", ""),
            "./stockfish/stockfish",
            "/usr/games/stockfish",
            "/usr/local/bin/stockfish",
            "/usr/bin/stockfish",
            "./stockfish/stockfish-windows-x86-64-avx2.exe",
            "./stockfish/stockfish.exe",
        ]
        for c in candidates:
            if c and Path(c).is_file():
                return c
        return None

    # ------------------------------------------------------------------
    def _handle_shutdown(self, signum, frame):
        print("\n⚠ Shutdown signal received. Stopping training...")
        self.shutdown_requested = True
        if self.process:
            self.process.terminate()
            try:
                self.process.wait(timeout=30)
            except subprocess.TimeoutExpired:
                self.process.kill()
        sys.exit(0)

    # ------------------------------------------------------------------
    def _start_health_server(self):
        """Bind the port Render expects; serves training status as JSON."""
        port = int(os.environ.get("PORT", "10000"))
        try:
            server = ThreadingHTTPServer(("0.0.0.0", port), HealthHandler)
        except OSError as e:
            print(f"⚠ Could not bind health server on port {port}: {e}")
            return
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        print(f"✓ Health server listening on port {port}")

    def _keep_alive_loop(self):
        """Ping the public service URL every 10 minutes (Render free tier)."""
        render_url = os.environ.get("RENDER_EXTERNAL_URL", "")
        if not render_url:
            return
        print(f"✓ Keep-alive pinging {render_url} every 10 minutes")
        while not self.shutdown_requested:
            for _ in range(600):  # responsive 10-minute wait
                if self.shutdown_requested:
                    return
                time.sleep(1)
            try:
                with urllib.request.urlopen(render_url, timeout=10) as resp:
                    print(f"[Keep-Alive] {resp.status} at {datetime.now().strftime('%H:%M:%S')}")
            except Exception as e:
                print(f"[Keep-Alive] ping failed: {e}")

    # ------------------------------------------------------------------
    def create_config(self):
        """Training configuration, read by the C++ binary."""
        env = os.environ.get
        config = {
            # Stockfish plays itself from random openings, imbalanced
            # positions and endgames. Positions where a blunder is injected
            # are hidden from the network; the punishment that follows is not.
            "numGames": int(env("NUM_GAMES", "20000")),
            "stockfishNodes": int(env("STOCKFISH_NODES", "5000")),
            # 0 = all CPU threads. Each data thread runs its own Stockfish
            # (about 250 MB), so lower this on small machines.
            "threads": int(env("THREADS", "0")),
            "dataPath": "./data/positions.bin",
            "openingWeight": 0.6,
            "imbalanceWeight": 0.2,
            "endgameWeight": 0.2,
            "positionsFile": env("POSITIONS_FILE", ""),
            "positionsShare": float(env("POSITIONS_SHARE", "0.25")),
            "blunderRate": float(env("BLUNDER_RATE", "0.04")),
            "punishPlies": int(env("PUNISH_PLIES", "8")),
            "epochs": int(env("EPOCHS", "100")),
            "batchSize": 8192,
            "learningRate": 0.001,
            "resultWeight": 0.3,
            "validationPercent": 5,
            "patienceEpochs": 15,
            "modelOutputPath": str(self.models_dir / "chessy-1.6.nnue"),
            "benchmarkGames": int(env("BENCHMARK_GAMES", "200")),
            "benchmarkNodes": 20000,
            "maxTrainingHours": float(env("MAX_TRAINING_HOURS", "5")),
        }
        stockfish = self.find_stockfish()
        if stockfish:
            config["stockfishPath"] = stockfish

        with open(self.config_file, "w") as f:
            json.dump(config, f, indent=2)

        print(f"✓ Configuration created: {self.config_file}")
        print(f"  - Games: {config['numGames']}, {config['stockfishNodes']} nodes per move")
        print(f"  - Blunder rate {config['blunderRate']} (blunder hidden, punishment learned)")
        print(f"  - Epochs: {config['epochs']}, max {config['maxTrainingHours']}h")
        print(f"  - Stockfish: {stockfish or 'NOT FOUND (training will stop unless NUM_GAMES=0)'}")
        return config

    # ------------------------------------------------------------------
    def run_training(self):
        print("\n" + "=" * 60)
        print("Chessy 1.6 Cloud Training")
        print("=" * 60)
        print(f"Start time: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
        print(f"Working dir: {SCRIPT_DIR}")
        print("=" * 60 + "\n")

        binary = self.find_binary()
        if not binary:
            print("❌ Training binary not found. Build it first (see build.sh).")
            with STATUS_LOCK:
                STATUS["state"] = "error: binary not found"
            return False

        print(f"✓ Binary: {binary}")
        self.create_config()

        self._start_health_server()
        threading.Thread(target=self._keep_alive_loop, daemon=True).start()

        with STATUS_LOCK:
            STATUS["state"] = "training"

        try:
            print("Starting training process...")
            self.process = subprocess.Popen(
                [binary, "--train", self.config_file],
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                bufsize=1,
            )

            with open(self.log_file, "w") as log:
                for line in self.process.stdout:
                    print(line, end="")
                    log.write(line)
                    log.flush()
                    with STATUS_LOCK:
                        STATUS["log_tail"] = (STATUS["log_tail"] + [line.rstrip()])[-20:]

            returncode = self.process.wait()

            with STATUS_LOCK:
                STATUS["state"] = "completed" if returncode == 0 else f"failed ({returncode})"

            print("\n" + "=" * 60)
            print(f"Training completed with exit code: {returncode}")
            print(f"End time: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
            print(f"Log file: {self.log_file}")
            print("=" * 60)

            # Keep the web service alive so the model/logs stay downloadable
            if os.environ.get("KEEP_ALIVE_AFTER_TRAINING", "1") == "1" and \
                    os.environ.get("RENDER", ""):
                print("Training finished - keeping health server alive for inspection")
                while not self.shutdown_requested:
                    time.sleep(5)

            return returncode == 0

        except Exception as e:
            print(f"❌ Error running training: {e}")
            with STATUS_LOCK:
                STATUS["state"] = f"error: {e}"
            return False

    # ------------------------------------------------------------------
    def monitor_training(self):
        print("\nMonitoring training progress...")
        while True:
            final_model = self.models_dir / "chessy-1.6.nnue"
            if final_model.exists():
                print(f"✓ Model saved: {final_model}")
                break

            time.sleep(60)


def main():
    trainer = ChessyCloudTrainer()

    if len(sys.argv) > 1:
        if sys.argv[1] == "--monitor":
            trainer.monitor_training()
        elif sys.argv[1] == "--config":
            trainer.create_config()
        else:
            print(f"Unknown option: {sys.argv[1]}")
            print("Usage: python train_cloud.py [--monitor|--config]")
            sys.exit(2)
    else:
        success = trainer.run_training()
        sys.exit(0 if success else 1)


if __name__ == "__main__":
    main()
