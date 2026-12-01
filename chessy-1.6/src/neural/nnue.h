#pragma once

#include "../chess/board.h"

#include <cstdint>
#include <istream>
#include <string>

// Efficiently updatable network (NNUE style):
//
//   768 inputs per perspective -> HIDDEN  (one weight set shared by both sides)
//   [side to move | opponent] 2*HIDDEN -> 1  (one output per material bucket)
//
// A move changes only a few inputs, so the first layer is kept as a running
// sum ("accumulator") and adjusted instead of recomputed.
namespace nnue {

constexpr int INPUTS = 768;
constexpr int HIDDEN = 256;
constexpr int BUCKETS = 8;

// Fixed-point scales and the centipawn value of one output unit
constexpr int QA = 255;
constexpr int QB = 64;
constexpr int SCALE = 400;

// Input index as seen by `perspective`: own pieces first, and the board
// flipped vertically for Black so both sides look "up" the board.
inline int featureIndex(Color perspective, Color color, PieceType type, int sq) {
    int relativeColor = color == perspective ? 0 : 1;
    int relativeSquare = perspective == Color::WHITE ? sq : sq ^ 56;
    return (relativeColor * 6 + idx(type) - 1) * 64 + relativeSquare;
}

inline int outputBucket(int pieceCount) {
    int bucket = (pieceCount - 2) / 4;
    return bucket < 0 ? 0 : bucket >= BUCKETS ? BUCKETS - 1 : bucket;
}

struct Accumulator {
    alignas(64) int16_t values[2][HIDDEN];  // [perspective]
};

struct Network {
    alignas(64) int16_t featureWeights[INPUTS][HIDDEN];
    alignas(64) int16_t featureBias[HIDDEN];
    alignas(64) int16_t outputWeights[BUCKETS][2 * HIDDEN];
    int32_t outputBias[BUCKETS];

    // Return false if the file is missing, truncated or of a different shape.
    bool load(const std::string& path);
    bool load(std::istream& stream);
    bool save(const std::string& path) const;

    // Compute an accumulator from scratch
    void refresh(const Board& board, Accumulator& acc) const;
    // Derive `next` from `prev` after a move
    void update(const Accumulator& prev, Accumulator& next, const DirtyPieces& dirty) const;
    // Evaluation in centipawns from the side to move's point of view
    int evaluate(const Accumulator& acc, Color sideToMove, int pieceCount) const;
};

}  // namespace nnue
