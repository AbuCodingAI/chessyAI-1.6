#include "transposition.h"

#include <algorithm>

void TranspositionTable::resize(size_t megabytes) {
    size_t bytes = std::max<size_t>(1, megabytes) * 1024 * 1024;
    size_t entries = 1;
    while (entries * 2 * sizeof(TranspositionEntry) <= bytes) entries *= 2;
    table.assign(entries, TranspositionEntry());
    mask = entries - 1;
    age = 0;
}

void TranspositionTable::clear() {
    std::fill(table.begin(), table.end(), TranspositionEntry());
    age = 0;
}

void TranspositionTable::store(uint64_t hash, int score, int eval, int depth, TTFlag flag,
                               const Move& move) {
    TranspositionEntry& e = table[index(hash)];
    const bool samePosition = e.key == hash;

    // Keep a much deeper result for the same position unless this is exact
    if (samePosition && flag != TTFlag::EXACT && e.age() == age && depth + 4 < e.depth) return;
    // Do not let a shallow search evict a deeper one from this search
    if (!samePosition && e.age() == age && e.flag() != TTFlag::NONE && depth + 2 < e.depth) return;

    if (!move.isNull() || !samePosition) {
        e.move = static_cast<uint16_t>(move.from | (move.to << 6) | (idx(move.promotion) << 12));
    }
    e.key = hash;
    e.score = static_cast<int16_t>(score);
    e.eval = static_cast<int16_t>(eval);
    e.depth = static_cast<int8_t>(std::min(depth, 127));
    e.flagAndAge = static_cast<uint8_t>(static_cast<uint8_t>(flag) | (age << 2));
}

int TranspositionTable::hashfull() const {
    size_t sample = std::min<size_t>(1000, table.size());
    size_t used = 0;
    for (size_t i = 0; i < sample; i++)
        if (table[i].flag() != TTFlag::NONE && table[i].age() == age) used++;
    return static_cast<int>(used * 1000 / sample);
}
