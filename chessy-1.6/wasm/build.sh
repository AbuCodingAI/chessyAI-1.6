#!/usr/bin/env bash
# Builds Chessy for the website: web/public/engine/{chessy.wasm,chessy.nnue}.
# Needs Zig (pip install ziglang), which supplies a WebAssembly C++ toolchain.
# Set ZIG to choose another command.
set -e
cd "$(dirname "$0")/.."
ZIG=${ZIG:-"python3 -m ziglang"}
OUT=../web/public/engine
mkdir -p "$OUT"

$ZIG c++ -target wasm32-wasi -mexec-model=reactor -msimd128 -O3 -std=c++17 -fno-exceptions \
    -Wl,-z,stack-size=4194304 -s \
    wasm/api.cpp src/chess/bitboard.cpp src/chess/board.cpp src/chess/moves.cpp \
    src/engine/search.cpp src/engine/tablebase.cpp src/engine/transposition.cpp src/engine/evaluator.cpp \
    src/neural/nnue.cpp -o "$OUT/chessy.wasm"
cp models/chessy-1.6.nnue "$OUT/chessy.nnue"
ls -l "$OUT"
