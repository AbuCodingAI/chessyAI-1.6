// Chessy for the browser: the engine behind a few plain C functions, built to
// WebAssembly by build.sh. All text passes through one shared buffer.

#include "../src/chess/bitboard.h"
#include "../src/chess/board.h"
#include "../src/chess/moves.h"
#include "../src/engine/search.h"
#include "../src/neural/nnue.h"

#include <cstring>
#include <memory>
#include <sstream>
#include <string>

namespace {

char buffer[1 << 20];
nnue::Network network;
std::unique_ptr<Search> search;

int reply(const std::string& text) {
    std::memcpy(buffer, text.data(), text.size());
    return static_cast<int>(text.size());
}

}  // namespace

#define EXPORT(name) extern "C" __attribute__((export_name(#name)))

EXPORT(buffer_address) char* bufferAddress() { return buffer; }

// The buffer holds a network file of `length` bytes. Returns 1 on success.
EXPORT(load_network) int loadNetwork(int length) {
    attacks::init();
    std::istringstream stream(std::string(buffer, length), std::ios::binary);
    if (!network.load(stream)) return 0;
    search = std::make_unique<Search>(&network, 16);
    return 1;
}

EXPORT(new_game) void newGame() {
    if (search) search->newGame();
}

// The buffer holds a FEN (or "startpos") on the first line and the moves played
// since, in UCI notation, on the second. An optional third line lists moves the
// search must not choose, to find the best alternative. Writes "move score" (centipawns for the
// side to move), or "none" when there is no legal move, and returns its length.
// A limit of 0 means no limit.
EXPORT(search_position) int searchPosition(int length, int depth, int nodes, int milliseconds) {
    if (!search) return reply("error no network");
    std::istringstream input(std::string(buffer, length));
    std::string fen, moves, excluded, text;
    std::getline(input, fen);
    std::getline(input, moves);
    std::getline(input, excluded);

    Board board;
    if (fen != "startpos" && !board.fromFEN(fen)) return reply("error bad position");
    std::istringstream list(moves);
    while (list >> text) {
        Move move;
        if (!movegen::parseUci(board, text, move)) return reply("error illegal move " + text);
        board.makeMove(move);
    }

    SearchLimits limits;
    std::istringstream skip(excluded);
    while (skip >> text) {
        Move move;
        if (!movegen::parseUci(board, text, move)) return reply("error illegal move " + text);
        limits.excludeRoot.push_back(move);
    }
    if (depth > 0) limits.depth = depth;
    if (nodes > 0) limits.nodes = nodes;
    if (milliseconds > 0) limits.softTimeMs = limits.hardTimeMs = milliseconds;
    SearchResult result = search->think(board, limits);
    if (result.bestMove.isNull()) return reply("none");
    return reply(movegen::toUci(result.bestMove) + " " + std::to_string(result.score));
}
