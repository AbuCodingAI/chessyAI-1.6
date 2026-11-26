#include "benchmark.h"

#include "../chess/moves.h"
#include "../engine/search.h"
#include "datagen.h"

#include <algorithm>
#include <atomic>
#include <cmath>
#include <iostream>
#include <memory>
#include <mutex>
#include <random>
#include <thread>
#include <vector>

namespace {

// 1 = White wins, 0 = Black wins, 0.5 = draw
double playGame(Board board, Search& white, Search& black, uint64_t nodes) {
    white.newGame();
    black.newGame();
    for (int ply = 0; ply < 400; ply++) {
        if (!movegen::hasLegalMove(board)) {
            if (!board.inCheck()) return 0.5;
            return board.getTurn() == Color::WHITE ? 0.0 : 1.0;
        }
        if (board.getHalfmoveClock() >= 100 || board.isInsufficientMaterial() ||
            board.isRepetition(0))
            return 0.5;
        Search& engine = board.getTurn() == Color::WHITE ? white : black;
        SearchResult result = engine.think(board, SearchLimits::fixedNodes(nodes));
        board.makeMove(result.bestMove);
    }
    return 0.5;
}

}  // namespace

double BenchmarkResult::eloDifference() const {
    double s = std::min(0.999, std::max(0.001, score()));
    return -400.0 * std::log10(1.0 / s - 1.0);
}

BenchmarkResult benchmarkNetwork(const nnue::Network& network, int games, uint64_t nodes,
                                 int threads) {
    if (threads <= 0) threads = std::max(1u, std::thread::hardware_concurrency());
    const int pairs = std::max(1, games / 2);
    threads = std::min(threads, pairs);

    BenchmarkResult total;
    std::atomic<int> nextPair{0};
    std::mutex mutex;
    const uint64_t seed = std::random_device{}();

    auto worker = [&] {
        auto candidate = std::make_unique<Search>(&network, 8);
        auto baseline = std::make_unique<Search>(nullptr, 8);
        int pair;
        while ((pair = nextPair.fetch_add(1)) < pairs) {
            std::mt19937_64 rng(seed + pair);
            Board opening = randomOpening(rng);
            double asWhite = playGame(opening, *candidate, *baseline, nodes);
            double asBlack = 1.0 - playGame(opening, *baseline, *candidate, nodes);

            std::lock_guard<std::mutex> lock(mutex);
            for (double score : {asWhite, asBlack}) {
                if (score > 0.75) total.wins++;
                else if (score < 0.25) total.losses++;
                else total.draws++;
            }
            if (total.games() % 50 == 0)
                std::cout << "  " << total.games() << " games: +" << total.wins << " ="
                          << total.draws << " -" << total.losses << std::endl;
        }
    };

    std::vector<std::thread> pool;
    for (int i = 0; i < threads; i++) pool.emplace_back(worker);
    for (std::thread& t : pool) t.join();
    return total;
}
