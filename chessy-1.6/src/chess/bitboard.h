#pragma once

#include <cstdint>

#ifdef _MSC_VER
#include <intrin.h>
#endif

// Bitboard (64-bit representation of the board, a1 = bit 0, h8 = bit 63)
using Bitboard = uint64_t;

inline int popcount(Bitboard b) {
#ifdef _MSC_VER
    return static_cast<int>(__popcnt64(b));
#else
    return __builtin_popcountll(b);
#endif
}

// Index of the least significant set bit. `b` must be non-zero.
inline int lsb(Bitboard b) {
#ifdef _MSC_VER
    unsigned long index;
    _BitScanForward64(&index, b);
    return static_cast<int>(index);
#else
    return __builtin_ctzll(b);
#endif
}

inline int popLsb(Bitboard& b) {
    int sq = lsb(b);
    b &= b - 1;
    return sq;
}

constexpr Bitboard bit(int sq) { return 1ULL << sq; }

constexpr Bitboard FILE_A = 0x0101010101010101ULL;
constexpr Bitboard FILE_H = FILE_A << 7;
constexpr Bitboard RANK_1 = 0xFFULL;

namespace attacks {

// Slider lookup ("fancy magic" bitboards). Tables are built once at startup.
struct Magic {
    Bitboard mask;
    Bitboard magic;
    Bitboard* table;
    int shift;

    unsigned index(Bitboard occupancy) const {
        return static_cast<unsigned>(((occupancy & mask) * magic) >> shift);
    }
};

extern Bitboard knightTable[64];
extern Bitboard kingTable[64];
extern Bitboard pawnTable[2][64];  // squares attacked BY a pawn of [color] on sq
extern Magic bishopMagics[64];
extern Magic rookMagics[64];

inline Bitboard knight(int sq) { return knightTable[sq]; }
inline Bitboard king(int sq) { return kingTable[sq]; }
inline Bitboard pawn(int color, int sq) { return pawnTable[color][sq]; }

inline Bitboard bishop(int sq, Bitboard occupancy) {
    const Magic& m = bishopMagics[sq];
    return m.table[m.index(occupancy)];
}

inline Bitboard rook(int sq, Bitboard occupancy) {
    const Magic& m = rookMagics[sq];
    return m.table[m.index(occupancy)];
}

inline Bitboard queen(int sq, Bitboard occupancy) {
    return bishop(sq, occupancy) | rook(sq, occupancy);
}

// Must be called once before any attack lookup (main() does this).
void init();

}  // namespace attacks
