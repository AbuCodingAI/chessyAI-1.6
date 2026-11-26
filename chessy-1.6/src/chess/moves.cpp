#include "moves.h"

namespace movegen {

namespace {

void addPawnMove(MoveList& list, int from, int to, bool noisyOnly) {
    if (to >= 56 || to < 8) {
        list.push(Move(from, to, PieceType::QUEEN));
        if (!noisyOnly) {
            list.push(Move(from, to, PieceType::ROOK));
            list.push(Move(from, to, PieceType::BISHOP));
            list.push(Move(from, to, PieceType::KNIGHT));
        }
    } else {
        list.push(Move(from, to));
    }
}

void generatePawnMoves(const Board& board, MoveList& list, bool noisyOnly) {
    const Color us = board.getTurn();
    const bool white = us == Color::WHITE;
    const int forward = white ? 8 : -8;
    const Bitboard occ = board.getOccupancy();
    const Bitboard enemies = board.getOccupancy(~us);
    const Square ep = board.getEnPassantSquare();
    const Bitboard targets = enemies | (ep != NO_SQUARE ? bit(ep) : 0);

    Bitboard pawns = board.getPieces(us, PieceType::PAWN);
    while (pawns) {
        int from = popLsb(pawns);

        Bitboard captures = attacks::pawn(idx(us), from) & targets;
        while (captures) addPawnMove(list, from, popLsb(captures), noisyOnly);

        int to = from + forward;
        if (occ & bit(to)) continue;
        bool promotion = to >= 56 || to < 8;
        if (noisyOnly && !promotion) continue;
        addPawnMove(list, from, to, noisyOnly);

        bool onStartRank = white ? from / 8 == 1 : from / 8 == 6;
        if (!noisyOnly && onStartRank && !(occ & bit(to + forward)))
            list.push(Move(from, to + forward));
    }
}

void generateCastling(const Board& board, MoveList& list) {
    const Color us = board.getTurn();
    const Color them = ~us;
    const Square home = us == Color::WHITE ? 4 : 60;
    const Bitboard occ = board.getOccupancy();

    const bool kingside = board.canCastleKingside(us);
    const bool queenside = board.canCastleQueenside(us);
    if ((!kingside && !queenside) || board.isSquareAttacked(home, them)) return;

    // The landing square is verified by the legality check.
    if (kingside && !(occ & (bit(home + 1) | bit(home + 2))) &&
        !board.isSquareAttacked(home + 1, them)) {
        list.push(Move(home, home + 2));
    }
    if (queenside && !(occ & (bit(home - 1) | bit(home - 2) | bit(home - 3))) &&
        !board.isSquareAttacked(home - 1, them)) {
        list.push(Move(home, home - 2));
    }
}

}  // namespace

void generate(const Board& board, MoveList& list, bool noisyOnly) {
    const Color us = board.getTurn();
    const Bitboard occ = board.getOccupancy();
    const Bitboard targets = noisyOnly ? board.getOccupancy(~us) : ~board.getOccupancy(us);

    generatePawnMoves(board, list, noisyOnly);

    for (PieceType type : {PieceType::KNIGHT, PieceType::BISHOP, PieceType::ROOK,
                           PieceType::QUEEN, PieceType::KING}) {
        Bitboard pieces = board.getPieces(us, type);
        while (pieces) {
            int from = popLsb(pieces);
            Bitboard moves = 0;
            switch (type) {
                case PieceType::KNIGHT: moves = attacks::knight(from); break;
                case PieceType::BISHOP: moves = attacks::bishop(from, occ); break;
                case PieceType::ROOK:   moves = attacks::rook(from, occ); break;
                case PieceType::QUEEN:  moves = attacks::queen(from, occ); break;
                default:                moves = attacks::king(from); break;
            }
            moves &= targets;
            while (moves) list.push(Move(from, popLsb(moves)));
        }
    }

    if (!noisyOnly) generateCastling(board, list);
}

MoveList legal(Board& board) {
    MoveList pseudo, result;
    generate(board, pseudo);
    for (const Move& move : pseudo) {
        if (tryMove(board, move)) {
            board.unmakeMove();
            result.push(move);
        }
    }
    return result;
}

bool hasLegalMove(Board& board) {
    MoveList pseudo;
    generate(board, pseudo);
    for (const Move& move : pseudo) {
        if (tryMove(board, move)) {
            board.unmakeMove();
            return true;
        }
    }
    return false;
}

std::string toUci(const Move& move) {
    if (move.isNull()) return "0000";
    std::string text;
    text += static_cast<char>('a' + move.from % 8);
    text += static_cast<char>('1' + move.from / 8);
    text += static_cast<char>('a' + move.to % 8);
    text += static_cast<char>('1' + move.to / 8);
    switch (move.promotion) {
        case PieceType::QUEEN: text += 'q'; break;
        case PieceType::ROOK: text += 'r'; break;
        case PieceType::BISHOP: text += 'b'; break;
        case PieceType::KNIGHT: text += 'n'; break;
        default: break;
    }
    return text;
}

bool parseUci(Board& board, const std::string& text, Move& out) {
    for (const Move& move : legal(board)) {
        if (toUci(move) == text) {
            out = move;
            return true;
        }
    }
    return false;
}

uint64_t perft(Board& board, int depth) {
    if (depth <= 0) return 1;
    MoveList moves;
    generate(board, moves);
    uint64_t nodes = 0;
    for (const Move& move : moves) {
        if (!tryMove(board, move)) continue;
        nodes += depth == 1 ? 1 : perft(board, depth - 1);
        board.unmakeMove();
    }
    return nodes;
}

}  // namespace movegen
