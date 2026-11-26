#!/bin/bash

# Chessy 1.6 Build Script for Linux/macOS

echo ""
cd "$(dirname "$0")"

echo "========================================"
echo "Chessy 1.6 - C++ Neural Chess Engine"
echo "========================================"
echo ""

# A separate directory from build.bat's: CMake cannot reuse a cache created on
# another operating system.
BUILD_DIR=build-linux

echo "Configuring CMake..."
cmake -S . -B "$BUILD_DIR" -DCMAKE_BUILD_TYPE=Release || {
    echo "ERROR: CMake configuration failed!"
    exit 1
}

echo ""
echo "Building Chessy 1.6..."
cmake --build "$BUILD_DIR" -j4 || {
    echo "ERROR: Build failed!"
    exit 1
}

# Copy the binary where train_cloud.py expects it
mkdir -p bin
cp "$BUILD_DIR/bin/chessy-1.6" bin/chessy-1.6

echo ""
echo "========================================"
echo "Build successful!"
echo "========================================"
echo ""
echo "Executable: bin/chessy-1.6"
echo ""
echo "Next steps:"
echo "  1. Download Stockfish from https://stockfishchess.org/download/"
echo "  2. Extract to: stockfish/"
echo "  3. Run: ./bin/chessy-1.6 --play"
echo ""
