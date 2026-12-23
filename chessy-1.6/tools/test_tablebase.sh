#!/bin/bash
# Checks that the engine plays endings from the tablebase: ./tools/test_tablebase.sh [path to the engine]
cd "$(dirname "$0")/.."
ENGINE=${1:-build-linux/bin/chessy-1.6}
fail=0
ask() { # fen, depth -> the engine's last info line and best move
  printf 'position fen %s\ngo depth %s\n' "$1" "$2" | "$ENGINE" 2>&1 | grep -E "^(info depth|bestmove)" | tail -2 | tr '\n' ' '
}
check() { # name, fen, depth, pattern the answer must match
  answer=$(ask "$2" "$3")
  if echo "$answer" | grep -qE "$4"; then echo "ok   $1"; else echo "FAIL $1: $answer"; fail=1; fi
}
echo "uci" | "$ENGINE" | grep -q SyzygyPath || { echo "FAIL: the engine has no SyzygyPath option"; exit 1; }
printf 'uci\nisready\n' | "$ENGINE" 2>&1 | grep -E "tablebases for up to" || { echo "FAIL: no tablebase files found (run tools/get_tablebases.sh)"; exit 1; }
# a won ending is played out of the tables, a drawn one is searched with a score of 0
check "KQ v K is a win"          "8/8/8/4k3/8/8/4K3/3Q4 w - - 0 1" 1 "score cp 20000 .*string tablebase"
check "KB v K is a draw"         "8/8/8/4k3/8/8/4K3/5B2 w - - 0 1" 6 "score cp 0 "
check "KP v KR is lost"          "8/8/8/8/8/6k1/4P3/4K2r w - - 0 1" 1 "score cp -20000 "
# six pieces: taking into a won ending of five beats everything else
check "capture into a win"       "4k3/p7/8/3Q4/8/8/P7/2K4r w - - 0 1" 4 "score cp (199|200)[0-9][0-9] .*bestmove d5h1"
exit $fail
