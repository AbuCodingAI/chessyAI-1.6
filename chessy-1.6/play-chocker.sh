#!/usr/bin/env bash
# Play Chocker on a board in your browser.  ./play-chocker.sh [--port N] [--no-browser]
set -e
cd "$(dirname "$0")"

# Shares the Python environment with Chessy's board
if ! .venv/bin/python -c 'import chess' 2>/dev/null; then
    echo "First run: installing python-chess into .venv ..."
    python3 -m venv .venv
    .venv/bin/pip install -q chess
fi

exec .venv/bin/python ../neural-ai/chocker.py --play "$@"
