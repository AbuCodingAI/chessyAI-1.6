#pragma once

#include "board.h"

#include <string>

// Fixed-capacity move list: no heap allocation during search. No legal chess
// position has more than 218 moves.
struct MoveList {
    static constexpr int CAPACITY = 256;
    Move moves[CAPACITY];
    int count = 0;

    void push(const Move& m) {
        if (count < CAPACITY) moves[count++] = m;
    }
    Move* begin() { return moves; }
    Move* end() { return moves + count; }
    const Move* begin() const { return moves; }
    const Move* end() const { return moves + count; }
    int size() const { return count; }
    bool empty() const { return count == 0; }
    Move& operator[](int i) { return moves[i]; }
    const Move& operator[](int i) const { return moves[i]; }
    bool contains(const Move& m) const {
        for (const Move& other : *this)
            if (other == m) return true;
        return false;
    }
};

namespace movegen {

// Pseudo-legal moves (may leave the king in check). With `noisyOnly`, only
// captures and queen promotions.
void generate(const Board& board, MoveList& list, bool noisyOnly = false);

// Fully legal moves
MoveList legal(Board& board);

bool hasLegalMove(Board& board);

// Make `move` if it does not leave the mover's king in check.
inline bool tryMove(Board& board, const Move& move) {
    Color us = board.getTurn();
    board.makeMove(move);
    if (board.isInCheck(us)) {
        board.unmakeMove();
        return false;
    }
    return true;
}

// UCI notation (e2e4, e7e8q). parseUci only accepts legal moves.
std::string toUci(const Move& move);
bool parseUci(Board& board, const std::string& text, Move& out);

// Count leaf positions at `depth` (move generator verification)
uint64_t perft(Board& board, int depth);

}  // namespace movegen
