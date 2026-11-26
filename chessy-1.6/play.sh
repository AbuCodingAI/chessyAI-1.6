#!/usr/bin/env bash
# Play Chessy on a board in your browser.
#   ./play.sh [--net FILE] [--port N] [--no-browser]
set -e
cd "$(dirname "$0")"

[ -x bin/chessy-1.6 ] || ./build.sh

if ! .venv/bin/python -c 'import chess' 2>/dev/null; then
    echo "First run: installing python-chess into .venv ..."
    python3 -m venv .venv
    .venv/bin/pip install -q chess
fi

exec .venv/bin/python tools/board.py "$@"
