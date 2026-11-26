#pragma once

#include "../chess/board.h"

#include <cstddef>
#include <cstdint>
#include <vector>

enum class TTFlag : uint8_t { NONE = 0, EXACT = 1, LOWER_BOUND = 2, UPPER_BOUND = 3 };

struct TranspositionEntry {
    uint64_t key = 0;
    uint16_t move = 0;
    int16_t score = 0;
    int16_t eval = 0;
    int8_t depth = 0;
    uint8_t flagAndAge = 0;

    TTFlag flag() const { return static_cast<TTFlag>(flagAndAge & 3); }
    uint8_t age() const { return flagAndAge >> 2; }

    Move bestMove() const {
        return Move(move & 63, (move >> 6) & 63, static_cast<PieceType>(move >> 12));
    }
};

static_assert(sizeof(TranspositionEntry) == 16, "keep entries compact");

// Fixed-size hash table: one entry per slot, preferring deeper results from
// the current search.
class TranspositionTable {
public:
    explicit TranspositionTable(size_t megabytes = 16) { resize(megabytes); }

    void resize(size_t megabytes);
    void clear();
    void newSearch() { age = (age + 1) & 63; }

    // Returns the matching entry, or nullptr
    const TranspositionEntry* probe(uint64_t hash) const {
        const TranspositionEntry& e = table[index(hash)];
        return e.key == hash && e.flag() != TTFlag::NONE ? &e : nullptr;
    }

    void store(uint64_t hash, int score, int eval, int depth, TTFlag flag, const Move& move);

    // Approximate fill level in permille, for UCI "hashfull"
    int hashfull() const;

private:
    std::vector<TranspositionEntry> table;
    size_t mask = 0;
    uint8_t age = 0;

    size_t index(uint64_t hash) const { return static_cast<size_t>(hash) & mask; }
};
