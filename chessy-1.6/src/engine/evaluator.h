#pragma once

#include "../chess/board.h"

// Hand-written evaluation, used when no trained network is available and as
// the benchmark opponent for freshly trained networks.
namespace evaluator {

// Centipawns from the side to move's point of view
int classical(const Board& board);

}  // namespace evaluator
