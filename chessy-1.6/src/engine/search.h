#pragma once

#include "../chess/board.h"
#include "../chess/moves.h"
#include "../neural/nnue.h"
#include "transposition.h"

#include <atomic>
#include <chrono>
#include <cstdint>
#include <vector>

constexpr int MAX_PLY = 128;
constexpr int SCORE_INFINITE = 32001;
constexpr int SCORE_MATE = 32000;
constexpr int SCORE_MATE_BOUND = SCORE_MATE - 2 * MAX_PLY;  // above this = forced mate

struct SearchLimits {
    int depth = MAX_PLY - 1;
    uint64_t nodes = 0;     // 0 = unlimited
    int64_t softTimeMs = 0; // do not start another iteration after this
    int64_t hardTimeMs = 0; // abort mid-search after this (0 = unlimited)
    // Moves not to consider at the root, to find the best alternative to a move
    std::vector<Move> excludeRoot;

    static SearchLimits fixedTime(int64_t ms) {
        SearchLimits limits;
        limits.softTimeMs = limits.hardTimeMs = ms;
        return limits;
    }
    static SearchLimits fixedNodes(uint64_t n) {
        SearchLimits limits;
        limits.nodes = n;
        return limits;
    }
    static SearchLimits fixedDepth(int d) {
        SearchLimits limits;
        limits.depth = d;
        return limits;
    }
    // Budget for a move from the remaining clock
    static SearchLimits fromClock(int64_t remainingMs, int64_t incrementMs, int movesToGo,
                                  int64_t overheadMs);
};

struct SearchResult {
    Move bestMove;  // null only if there is no legal move
    int score = 0;  // centipawns, side to move
    int depth = 0;
    uint64_t nodes = 0;
};

// Iterative-deepening principal variation search with a transposition table,
// quiescence search and the usual pruning, reduction and ordering heuristics.
class Search {
public:
    // `network` may be null, in which case the classical evaluation is used.
    explicit Search(const nnue::Network* network, size_t hashMb = 16);

    // With `verbose`, prints a UCI "info" line per completed depth.
    SearchResult think(Board& board, const SearchLimits& limits, bool verbose = false);

    // Static evaluation of a position, side to move, centipawns
    int evaluate(const Board& board);

    void newGame();  // forget the hash table and move-ordering statistics
    void setHashSize(size_t megabytes) { tt.resize(megabytes); }
    void setNetwork(const nnue::Network* net) { network = net; }

    // Safe to call from another thread
    void stop() { stopRequested.store(true); }
    void clearStop() { stopRequested.store(false); }

private:
    struct StackEntry {
        Move move;                    // move that led from this ply to the next
        PieceType piece = PieceType::NONE;
        int staticEval = 0;
        Move killers[2];
    };

    const nnue::Network* network;
    TranspositionTable tt;

    std::vector<nnue::Accumulator> accumulators;  // one per ply
    StackEntry stack[MAX_PLY + 4];

    // Move ordering statistics
    int16_t history[2][64][64];
    int16_t continuation[7][64][7][64];  // [previous piece][to][piece][to]

    Move pvTable[MAX_PLY + 1][MAX_PLY + 1];
    int pvLength[MAX_PLY + 1];
    Move rootBestMove;

    SearchLimits limits;
    std::chrono::steady_clock::time_point startTime;
    uint64_t nodes = 0;
    bool aborted = false;
    bool canAbort = false;  // false until depth 1 is complete
    std::atomic<bool> stopRequested{false};

    int64_t elapsedMs() const;
    void checkLimits();

    void makeMove(Board& board, const Move& move, int ply);
    int evaluateAt(const Board& board, int ply);

    int negamax(Board& board, int depth, int ply, int alpha, int beta, bool cutNode);
    int quiescence(Board& board, int ply, int alpha, int beta);

    void scoreMoves(const Board& board, const MoveList& moves, int* scores, int ply,
                    const Move& ttMove) const;
    int quietScore(const Board& board, const Move& move, int ply) const;
    void updateQuietStats(const Board& board, const Move& best, const MoveList& tried, int ply,
                          int depth);
};

// Static exchange evaluation: does the capture sequence on move.to gain at
// least `threshold` centipawns for the side to move?
bool seeAtLeast(const Board& board, const Move& move, int threshold);
