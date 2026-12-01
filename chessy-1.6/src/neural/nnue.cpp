#include "nnue.h"

#include <algorithm>
#include <cstring>
#include <fstream>

#ifdef __AVX2__
#include <immintrin.h>
#elif defined(__wasm_simd128__)
#include <wasm_simd128.h>
#endif

namespace nnue {

namespace {

constexpr char MAGIC[4] = {'C', 'H', 'N', 'N'};
constexpr uint32_t VERSION = 1;

inline void addColumn(int16_t* acc, const int16_t* column) {
    for (int i = 0; i < HIDDEN; i++) acc[i] = static_cast<int16_t>(acc[i] + column[i]);
}

inline void subColumn(int16_t* acc, const int16_t* column) {
    for (int i = 0; i < HIDDEN; i++) acc[i] = static_cast<int16_t>(acc[i] - column[i]);
}

// Sum of clippedRelu(acc[i]) * weights[i] over one side's half of the layer
inline int32_t activateAndSum(const int16_t* acc, const int16_t* weights) {
#ifdef __AVX2__
    static_assert(HIDDEN % 16 == 0, "one AVX2 register holds 16 values");
    const __m256i zero = _mm256_setzero_si256();
    const __m256i one = _mm256_set1_epi16(QA);
    __m256i sum = zero;
    for (int i = 0; i < HIDDEN; i += 16) {
        __m256i v = _mm256_load_si256(reinterpret_cast<const __m256i*>(acc + i));
        __m256i w = _mm256_load_si256(reinterpret_cast<const __m256i*>(weights + i));
        v = _mm256_min_epi16(_mm256_max_epi16(v, zero), one);
        sum = _mm256_add_epi32(sum, _mm256_madd_epi16(v, w));
    }
    __m128i half = _mm_add_epi32(_mm256_castsi256_si128(sum), _mm256_extracti128_si256(sum, 1));
    half = _mm_add_epi32(half, _mm_shuffle_epi32(half, 0x4E));
    half = _mm_add_epi32(half, _mm_shuffle_epi32(half, 0xB1));
    return _mm_cvtsi128_si32(half);
#elif defined(__wasm_simd128__)
    const v128_t zero = wasm_i16x8_splat(0);
    const v128_t one = wasm_i16x8_splat(QA);
    v128_t sum = wasm_i32x4_splat(0);
    for (int i = 0; i < HIDDEN; i += 8) {
        v128_t v = wasm_v128_load(acc + i);
        v = wasm_i16x8_min(wasm_i16x8_max(v, zero), one);
        sum = wasm_i32x4_add(sum, wasm_i32x4_dot_i16x8(v, wasm_v128_load(weights + i)));
    }
    return wasm_i32x4_extract_lane(sum, 0) + wasm_i32x4_extract_lane(sum, 1) +
           wasm_i32x4_extract_lane(sum, 2) + wasm_i32x4_extract_lane(sum, 3);
#else
    int32_t sum = 0;
    for (int i = 0; i < HIDDEN; i++) {
        int16_t v = std::min<int16_t>(std::max<int16_t>(acc[i], 0), QA);
        sum += v * weights[i];
    }
    return sum;
#endif
}

}  // namespace

#ifndef __wasm__  // the browser build has no file system
bool Network::load(const std::string& path) {
    std::ifstream file(path, std::ios::binary);
    return file && load(file);
}
#endif

bool Network::load(std::istream& file) {
    char magic[4];
    uint32_t header[3];
    file.read(magic, sizeof(magic));
    file.read(reinterpret_cast<char*>(header), sizeof(header));
    if (!file || std::memcmp(magic, MAGIC, 4) != 0 || header[0] != VERSION ||
        header[1] != HIDDEN || header[2] != BUCKETS) {
        return false;
    }

    file.read(reinterpret_cast<char*>(featureWeights), sizeof(featureWeights));
    file.read(reinterpret_cast<char*>(featureBias), sizeof(featureBias));
    file.read(reinterpret_cast<char*>(outputWeights), sizeof(outputWeights));
    file.read(reinterpret_cast<char*>(outputBias), sizeof(outputBias));
    return file.good();
}

#ifndef __wasm__
bool Network::save(const std::string& path) const {
    std::ofstream file(path, std::ios::binary);
    if (!file) return false;

    const uint32_t header[3] = {VERSION, HIDDEN, BUCKETS};
    file.write(MAGIC, sizeof(MAGIC));
    file.write(reinterpret_cast<const char*>(header), sizeof(header));
    file.write(reinterpret_cast<const char*>(featureWeights), sizeof(featureWeights));
    file.write(reinterpret_cast<const char*>(featureBias), sizeof(featureBias));
    file.write(reinterpret_cast<const char*>(outputWeights), sizeof(outputWeights));
    file.write(reinterpret_cast<const char*>(outputBias), sizeof(outputBias));
    return file.good();
}
#endif

void Network::refresh(const Board& board, Accumulator& acc) const {
    for (Color perspective : {Color::WHITE, Color::BLACK}) {
        int16_t* values = acc.values[idx(perspective)];
        std::memcpy(values, featureBias, sizeof(featureBias));
        Bitboard occ = board.getOccupancy();
        while (occ) {
            Square sq = static_cast<Square>(popLsb(occ));
            int feature = featureIndex(perspective, board.getColorAt(sq),
                                       board.getPieceAt(sq), sq);
            addColumn(values, featureWeights[feature]);
        }
    }
}

void Network::update(const Accumulator& prev, Accumulator& next,
                     const DirtyPieces& dirty) const {
    for (Color perspective : {Color::WHITE, Color::BLACK}) {
        int16_t* values = next.values[idx(perspective)];
        std::memcpy(values, prev.values[idx(perspective)], sizeof(next.values[0]));
        for (int i = 0; i < dirty.count; i++) {
            const DirtyPiece& d = dirty.piece[i];
            if (d.from != NO_SQUARE)
                subColumn(values, featureWeights[featureIndex(perspective, d.color, d.type, d.from)]);
            if (d.to != NO_SQUARE)
                addColumn(values, featureWeights[featureIndex(perspective, d.color, d.type, d.to)]);
        }
    }
}

int Network::evaluate(const Accumulator& acc, Color sideToMove, int pieceCount) const {
    const int bucket = outputBucket(pieceCount);
    const int16_t* us = acc.values[idx(sideToMove)];
    const int16_t* them = acc.values[idx(~sideToMove)];
    const int16_t* weights = outputWeights[bucket];

    // Clipped ReLU, then the output layer
    const int32_t sum = outputBias[bucket] + activateAndSum(us, weights) +
                        activateAndSum(them, weights + HIDDEN);
    return static_cast<int>(static_cast<int64_t>(sum) * SCALE / (QA * QB));
}

}  // namespace nnue
