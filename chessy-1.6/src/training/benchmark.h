#pragma once

#include "../neural/nnue.h"

#include <cstdint>

struct BenchmarkResult {
    int wins = 0, draws = 0, losses = 0;

    int games() const { return wins + draws + losses; }
    double score() const { return games() ? (wins + 0.5 * draws) / games() : 0.0; }
    double eloDifference() const;
};

// Plays the network against the hand-written evaluation with the same search
// and node budget. Each random opening is played once with each colour.
BenchmarkResult benchmarkNetwork(const nnue::Network& network, int games, uint64_t nodes,
                                 int threads);
