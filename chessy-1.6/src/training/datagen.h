#pragma once

#include "../chess/board.h"
#include "trainer_config.h"

#include <cstdint>
#include <random>
#include <string>
#include <vector>

// Game result from White's point of view
enum class GameResult : uint8_t { BLACK_WINS = 0, DRAW = 1, WHITE_WINS = 2, UNKNOWN = 3 };

// One labelled position, 32 bytes on disk
struct PackedPosition {
    uint64_t occupancy;
    uint8_t pieces[16];  // 4 bits per occupied square, in ascending order:
                         // piece type, plus 8 for Black
    int16_t score;       // Stockfish centipawns, White's point of view
    uint8_t result;      // GameResult
    uint8_t sideToMove;
    uint8_t reserved[4];
};

static_assert(sizeof(PackedPosition) == 32, "on-disk format");

PackedPosition packPosition(const Board& board, int whiteScore, GameResult result);

// Starting positions
Board randomOpening(std::mt19937_64& rng);
Board imbalancedPosition(std::mt19937_64& rng);
Board randomEndgame(std::mt19937_64& rng);

// Reads one FEN per line (blank lines and # comments skipped). Invalid lines
// are reported and ignored.
std::vector<std::string> loadPositionsFile(const std::string& path);

// Plays config.numGames games on config.threads threads and appends the
// positions to config.dataPath. The player is Chessy itself when
// config.selfPlayNetwork is set, otherwise the Stockfish at `stockfishPath`.
// Stops early after `timeLimitSeconds` (0 = no limit). Returns the number of
// positions written.
size_t generateData(const TrainingConfig& config, const std::string& stockfishPath,
                    double timeLimitSeconds);
