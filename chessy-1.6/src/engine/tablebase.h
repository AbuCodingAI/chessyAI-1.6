#pragma once

// Syzygy endgame tablebases, read from local files with the Fathom library
// (third_party/fathom). With the files for up to N pieces on disk, the engine
// plays every ending of N pieces or fewer perfectly: the root move comes from
// the DTZ tables and the search stops at any position it can look up.
//
// Not available in the WebAssembly build (it has no files); there the site asks the
// Lichess tablebase service instead.

#include "../chess/board.h"
#include "../chess/moves.h"

#include <string>
#include <vector>

namespace tablebase {

// Reads the tables in `path` (directories separated by ':' or ';'). Returns the
// largest number of pieces they cover, 0 when none were found. Safe to call again.
int init(const std::string& path);
int largest();

// Can this position be looked up?
bool covers(const Board& board);

// Win, draw or loss for the side to move: 2 win, 1 win only by breaking the 50-move
// rule, 0 draw, -1 loss that the 50-move rule turns into a draw, -2 loss.
// False when the position is not in the tables.
bool probeWdl(const Board& board, int& wdl);

struct RootResult {
    int wdl = 0;                // of the best moves
    std::vector<Move> best;     // the moves that keep that result, the fastest win first
};
// All the moves that keep the best result. False when the position is not in the tables.
bool probeRoot(const Board& board, RootResult& result);

}  // namespace tablebase
