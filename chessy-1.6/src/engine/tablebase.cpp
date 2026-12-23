#include "tablebase.h"

#include <algorithm>

#ifdef __EMSCRIPTEN__
// The WebAssembly build has no files to read: the tables are never there
namespace tablebase {
int init(const std::string&) { return 0; }
int largest() { return 0; }
bool covers(const Board&) { return false; }
bool probeWdl(const Board&, int&) { return false; }
bool probeRoot(const Board&, RootResult&) { return false; }
}  // namespace tablebase
#else

extern "C" {
#include "../../third_party/fathom/tbprobe.h"
}

namespace tablebase {
namespace {

struct Inputs {
    uint64_t white, black, kings, queens, rooks, bishops, knights, pawns;
    unsigned rule50, castling, ep;
    bool turn;
};

Inputs inputsFor(const Board& board) {
    Inputs in;
    in.white = board.getOccupancy(Color::WHITE);
    in.black = board.getOccupancy(Color::BLACK);
    in.kings = board.getPieces(PieceType::KING);
    in.queens = board.getPieces(PieceType::QUEEN);
    in.rooks = board.getPieces(PieceType::ROOK);
    in.bishops = board.getPieces(PieceType::BISHOP);
    in.knights = board.getPieces(PieceType::KNIGHT);
    in.pawns = board.getPieces(PieceType::PAWN);
    in.rule50 = static_cast<unsigned>(board.getHalfmoveClock());
    in.castling = (board.canCastleKingside(Color::WHITE) ? TB_CASTLING_K : 0) |
                  (board.canCastleQueenside(Color::WHITE) ? TB_CASTLING_Q : 0) |
                  (board.canCastleKingside(Color::BLACK) ? TB_CASTLING_k : 0) |
                  (board.canCastleQueenside(Color::BLACK) ? TB_CASTLING_q : 0);
    in.ep = board.getEnPassantSquare() == NO_SQUARE ? 0 : board.getEnPassantSquare();
    in.turn = board.getTurn() == Color::WHITE;
    return in;
}

int fromFathom(unsigned wdl) {
    switch (wdl) {
        case TB_WIN: return 2;
        case TB_CURSED_WIN: return 1;
        case TB_BLESSED_LOSS: return -1;
        case TB_LOSS: return -2;
        default: return 0;
    }
}

bool ready = false;

}  // namespace

int init(const std::string& path) {
    if (ready) tb_free();
    ready = false;
    if (path.empty() || !tb_init(path.c_str())) return 0;
    ready = true;
    return static_cast<int>(TB_LARGEST);
}

int largest() { return ready ? static_cast<int>(TB_LARGEST) : 0; }

bool covers(const Board& board) {
    if (!ready || TB_LARGEST == 0) return false;
    return popcount(board.getOccupancy()) <= static_cast<int>(TB_LARGEST);
}

bool probeWdl(const Board& board, int& wdl) {
    if (!covers(board)) return false;
    const Inputs in = inputsFor(board);
    if (in.castling) return false;  // the tables know nothing of castling
    const unsigned result = tb_probe_wdl_impl(in.white, in.black, in.kings, in.queens, in.rooks,
                                              in.bishops, in.knights, in.pawns, in.ep, in.turn);
    if (result == TB_RESULT_FAILED) return false;
    wdl = fromFathom(result);
    return true;
}

bool probeRoot(const Board& board, RootResult& out) {
    if (!covers(board)) return false;
    const Inputs in = inputsFor(board);
    if (in.castling) return false;
    unsigned results[TB_MAX_MOVES];
    const unsigned best = tb_probe_root(in.white, in.black, in.kings, in.queens, in.rooks, in.bishops,
                                        in.knights, in.pawns, in.rule50, in.castling, in.ep, in.turn, results);
    if (best == TB_RESULT_FAILED || best == TB_RESULT_CHECKMATE || best == TB_RESULT_STALEMATE) return false;

    // `results` lists every legal move with its result; the first is the one Fathom likes most
    out.wdl = fromFathom(TB_GET_WDL(best));
    out.best.clear();
    auto toMove = [](unsigned r) {
        static const PieceType promotions[] = {PieceType::NONE, PieceType::QUEEN, PieceType::ROOK,
                                               PieceType::BISHOP, PieceType::KNIGHT};
        return Move(static_cast<Square>(TB_GET_FROM(r)), static_cast<Square>(TB_GET_TO(r)),
                    promotions[TB_GET_PROMOTES(r)]);
    };
    out.best.push_back(toMove(best));
    for (unsigned i = 0; i < TB_MAX_MOVES && results[i] != TB_RESULT_FAILED; i++) {
        if (fromFathom(TB_GET_WDL(results[i])) != out.wdl) continue;
        const Move m = toMove(results[i]);
        if (m != out.best.front()) out.best.push_back(m);
    }
    return true;
}

}  // namespace tablebase

#endif  // __EMSCRIPTEN__
