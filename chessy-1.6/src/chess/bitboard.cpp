#include "bitboard.h"

#include <random>
#include <vector>

namespace attacks {

Bitboard knightTable[64];
Bitboard kingTable[64];
Bitboard pawnTable[2][64];
Magic bishopMagics[64];
Magic rookMagics[64];

namespace {

Bitboard bishopStorage[5248];
Bitboard rookStorage[102400];

const int BISHOP_DIRS[4][2] = {{1, 1}, {1, -1}, {-1, 1}, {-1, -1}};
const int ROOK_DIRS[4][2] = {{1, 0}, {-1, 0}, {0, 1}, {0, -1}};

// Reference implementation: walk each ray until it hits a blocker.
Bitboard slideSlow(int sq, Bitboard occupancy, const int (&dirs)[4][2]) {
    Bitboard result = 0;
    for (const auto& d : dirs) {
        int f = sq % 8 + d[0], r = sq / 8 + d[1];
        while (f >= 0 && f < 8 && r >= 0 && r < 8) {
            result |= bit(r * 8 + f);
            if (occupancy & bit(r * 8 + f)) break;
            f += d[0];
            r += d[1];
        }
    }
    return result;
}

void initMagics(Magic (&magics)[64], Bitboard* storage, const int (&dirs)[4][2]) {
    // Fixed seed: the search for magic numbers is deterministic.
    std::mt19937_64 rng(0x2545F4914F6CDD1DULL);
    std::vector<Bitboard> occupancies, references;
    std::vector<int> epoch(4096, 0);
    Bitboard* next = storage;
    int attempt = 0;

    for (int sq = 0; sq < 64; sq++) {
        // Edge squares never block anything further, so they are not part of
        // the relevant occupancy (unless the slider is on that edge).
        Bitboard edges =
            ((RANK_1 | (RANK_1 << 56)) & ~(RANK_1 << (8 * (sq / 8)))) |
            ((FILE_A | FILE_H) & ~(FILE_A << (sq % 8)));

        Magic& m = magics[sq];
        m.mask = slideSlow(sq, 0, dirs) & ~edges;
        int bits = popcount(m.mask);
        m.shift = 64 - bits;
        m.table = next;
        next += 1ULL << bits;

        occupancies.clear();
        references.clear();
        Bitboard subset = 0;
        do {
            occupancies.push_back(subset);
            references.push_back(slideSlow(sq, subset, dirs));
            subset = (subset - m.mask) & m.mask;  // enumerate all subsets
        } while (subset);

        // Try sparse random multipliers until one maps every subset without a
        // destructive collision.
        for (bool found = false; !found;) {
            do {
                m.magic = rng() & rng() & rng();
            } while (popcount((m.magic * m.mask) >> 56) < 6);

            attempt++;
            found = true;
            for (size_t i = 0; i < occupancies.size(); i++) {
                unsigned idx = m.index(occupancies[i]);
                if (epoch[idx] < attempt) {
                    epoch[idx] = attempt;
                    m.table[idx] = references[i];
                } else if (m.table[idx] != references[i]) {
                    found = false;
                    break;
                }
            }
        }
    }
}

Bitboard leaper(int sq, const int (&deltas)[8][2]) {
    Bitboard result = 0;
    for (const auto& d : deltas) {
        int f = sq % 8 + d[0], r = sq / 8 + d[1];
        if (f >= 0 && f < 8 && r >= 0 && r < 8) result |= bit(r * 8 + f);
    }
    return result;
}

}  // namespace

void init() {
    static bool done = false;
    if (done) return;
    done = true;

    const int knightDeltas[8][2] = {{1, 2},   {2, 1},   {2, -1}, {1, -2},
                                    {-1, -2}, {-2, -1}, {-2, 1}, {-1, 2}};
    const int kingDeltas[8][2] = {{1, 0},  {1, 1},   {0, 1},  {-1, 1},
                                  {-1, 0}, {-1, -1}, {0, -1}, {1, -1}};

    for (int sq = 0; sq < 64; sq++) {
        knightTable[sq] = leaper(sq, knightDeltas);
        kingTable[sq] = leaper(sq, kingDeltas);

        Bitboard b = bit(sq);
        pawnTable[0][sq] = ((b & ~FILE_A) << 7) | ((b & ~FILE_H) << 9);
        pawnTable[1][sq] = ((b & ~FILE_A) >> 9) | ((b & ~FILE_H) >> 7);
    }

    initMagics(bishopMagics, bishopStorage, BISHOP_DIRS);
    initMagics(rookMagics, rookStorage, ROOK_DIRS);
}

}  // namespace attacks
