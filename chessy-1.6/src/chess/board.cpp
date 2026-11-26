#include "board.h"

#include <algorithm>
#include <cctype>
#include <cstdlib>
#include <iostream>
#include <random>
#include <sstream>

namespace {

// Fixed-seed Zobrist keys: deterministic across runs.
struct ZobristKeys {
    uint64_t pieceSquare[2][7][64];
    uint64_t sideToMove;
    uint64_t castling[16];
    uint64_t enPassantFile[8];

    ZobristKeys() {
        std::mt19937_64 rng(0x9E3779B97F4A7C15ULL);
        for (auto& color : pieceSquare)
            for (auto& piece : color)
                for (auto& key : piece) key = rng();
        sideToMove = rng();
        for (auto& key : castling) key = rng();
        for (auto& key : enPassantFile) key = rng();
    }
};

const ZobristKeys ZOBRIST;

// Castling rights that survive a move touching a given square.
int castlingMask(Square sq) {
    switch (sq) {
        case 0:  return 15 & ~WHITE_OOO;               // a1
        case 4:  return 15 & ~(WHITE_OO | WHITE_OOO);  // e1
        case 7:  return 15 & ~WHITE_OO;                // h1
        case 56: return 15 & ~BLACK_OOO;               // a8
        case 60: return 15 & ~(BLACK_OO | BLACK_OOO);  // e8
        case 63: return 15 & ~BLACK_OO;                // h8
        default: return 15;
    }
}

const char* const PIECE_CHARS = " pnbrqk";

}  // namespace

const char* const Board::START_FEN =
    "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

Board::Board() {
    history.reserve(256);
    clearBoard();
    fromFEN(START_FEN);
}

void Board::clearBoard() {
    for (int c = 0; c < 2; c++) {
        occupancy[c] = 0;
        for (int p = 0; p < 7; p++) pieces[c][p] = 0;
    }
    for (int sq = 0; sq < 64; sq++) {
        mailboxPiece[sq] = PieceType::NONE;
        mailboxColor[sq] = Color::WHITE;
    }
    turn = Color::WHITE;
    castling = 0;
    enPassantSquare = NO_SQUARE;
    halfmoveClock = 0;
    fullmoveNumber = 1;
    hash = 0;
    history.clear();
}

void Board::setSquare(Square sq, Color color, PieceType type) {
    pieces[idx(color)][idx(type)] |= bit(sq);
    occupancy[idx(color)] |= bit(sq);
    mailboxPiece[sq] = type;
    mailboxColor[sq] = color;
    hash ^= ZOBRIST.pieceSquare[idx(color)][idx(type)][sq];
}

void Board::clearSquare(Square sq) {
    PieceType type = mailboxPiece[sq];
    Color color = mailboxColor[sq];
    pieces[idx(color)][idx(type)] &= ~bit(sq);
    occupancy[idx(color)] &= ~bit(sq);
    hash ^= ZOBRIST.pieceSquare[idx(color)][idx(type)][sq];
    mailboxPiece[sq] = PieceType::NONE;
}

void Board::movePiece(Square from, Square to) {
    PieceType type = mailboxPiece[from];
    Color color = mailboxColor[from];
    clearSquare(from);
    setSquare(to, color, type);
}

bool Board::fromFEN(const std::string& fen) {
    std::istringstream ss(fen);
    std::string placement, turnStr, castlingStr = "-", epStr = "-";
    int halfmove = 0, fullmove = 1;
    if (!(ss >> placement >> turnStr)) return false;
    if (ss >> castlingStr) {
        if (ss >> epStr) {
            if (ss >> halfmove) ss >> fullmove;
        }
    }
    if (turnStr != "w" && turnStr != "b") return false;

    // Build into a scratch board so failures leave this one untouched.
    Board next(*this);
    next.clearBoard();

    int file = 0, rank = 7;
    for (char c : placement) {
        if (c == '/') {
            if (file != 8 || rank == 0) return false;
            file = 0;
            rank--;
        } else if (c >= '1' && c <= '8') {
            file += c - '0';
            if (file > 8) return false;
        } else {
            const std::string chars = PIECE_CHARS;
            size_t type = chars.find(static_cast<char>(std::tolower(static_cast<unsigned char>(c))));
            if (type == std::string::npos || type == 0 || file > 7) return false;
            Color color = std::isupper(static_cast<unsigned char>(c)) ? Color::WHITE : Color::BLACK;
            if (static_cast<PieceType>(type) == PieceType::PAWN && (rank == 0 || rank == 7))
                return false;
            next.setSquare(static_cast<Square>(rank * 8 + file), color,
                           static_cast<PieceType>(type));
            file++;
        }
    }
    if (rank != 0 || file != 8) return false;

    for (Color c : {Color::WHITE, Color::BLACK}) {
        if (popcount(next.getPieces(c, PieceType::KING)) != 1) return false;
        if (popcount(next.getOccupancy(c)) > 16) return false;
    }

    next.turn = turnStr == "w" ? Color::WHITE : Color::BLACK;
    if (next.isInCheck(~next.turn)) return false;  // king could be captured

    // Only keep castling rights that match the piece placement.
    auto has = [&next](Square sq, Color c, PieceType t) {
        return next.mailboxPiece[sq] == t && next.mailboxColor[sq] == c;
    };
    for (char c : castlingStr) {
        if (c == 'K' && has(4, Color::WHITE, PieceType::KING) && has(7, Color::WHITE, PieceType::ROOK))
            next.castling |= WHITE_OO;
        if (c == 'Q' && has(4, Color::WHITE, PieceType::KING) && has(0, Color::WHITE, PieceType::ROOK))
            next.castling |= WHITE_OOO;
        if (c == 'k' && has(60, Color::BLACK, PieceType::KING) && has(63, Color::BLACK, PieceType::ROOK))
            next.castling |= BLACK_OO;
        if (c == 'q' && has(60, Color::BLACK, PieceType::KING) && has(56, Color::BLACK, PieceType::ROOK))
            next.castling |= BLACK_OOO;
    }

    if (epStr.size() == 2 && epStr[0] >= 'a' && epStr[0] <= 'h' &&
        epStr[1] == (next.turn == Color::WHITE ? '6' : '3')) {
        Square ep = static_cast<Square>((epStr[1] - '1') * 8 + (epStr[0] - 'a'));
        Square pawnSq = static_cast<Square>(next.turn == Color::WHITE ? ep - 8 : ep + 8);
        if (has(pawnSq, ~next.turn, PieceType::PAWN) &&
            next.mailboxPiece[ep] == PieceType::NONE &&
            (attacks::pawn(idx(~next.turn), ep) & next.getPieces(next.turn, PieceType::PAWN))) {
            next.enPassantSquare = ep;
        }
    }

    next.halfmoveClock = std::max(0, halfmove);
    next.fullmoveNumber = std::max(1, fullmove);

    // setSquare() already folded in the pieces.
    if (next.turn == Color::BLACK) next.hash ^= ZOBRIST.sideToMove;
    next.hash ^= ZOBRIST.castling[next.castling];
    if (next.enPassantSquare != NO_SQUARE)
        next.hash ^= ZOBRIST.enPassantFile[next.enPassantSquare % 8];

    *this = next;
    return true;
}

std::string Board::toFEN() const {
    std::string fen;

    for (int rank = 7; rank >= 0; rank--) {
        int empty = 0;
        for (int file = 0; file < 8; file++) {
            Square sq = static_cast<Square>(rank * 8 + file);
            PieceType type = getPieceAt(sq);
            if (type == PieceType::NONE) {
                empty++;
                continue;
            }
            if (empty > 0) {
                fen += std::to_string(empty);
                empty = 0;
            }
            char piece = PIECE_CHARS[idx(type)];
            if (getColorAt(sq) == Color::WHITE)
                piece = static_cast<char>(std::toupper(static_cast<unsigned char>(piece)));
            fen += piece;
        }
        if (empty > 0) fen += std::to_string(empty);
        if (rank > 0) fen += '/';
    }

    fen += turn == Color::WHITE ? " w " : " b ";

    if (castling & WHITE_OO) fen += 'K';
    if (castling & WHITE_OOO) fen += 'Q';
    if (castling & BLACK_OO) fen += 'k';
    if (castling & BLACK_OOO) fen += 'q';
    if (!castling) fen += '-';

    fen += ' ';
    if (enPassantSquare != NO_SQUARE) {
        fen += static_cast<char>('a' + enPassantSquare % 8);
        fen += static_cast<char>('1' + enPassantSquare / 8);
    } else {
        fen += '-';
    }

    fen += ' ' + std::to_string(halfmoveClock);
    fen += ' ' + std::to_string(fullmoveNumber);
    return fen;
}

void Board::makeMove(const Move& move) {
    State state;
    state.hash = hash;
    state.move = move;
    state.captured = PieceType::NONE;
    state.castling = castling;
    state.enPassantSquare = enPassantSquare;
    state.halfmoveClock = halfmoveClock;

    const Color us = turn;
    const Color them = ~us;
    const PieceType piece = mailboxPiece[move.from];
    const bool enPassant = isEnPassant(move);

    halfmoveClock++;
    if (enPassantSquare != NO_SQUARE) {
        hash ^= ZOBRIST.enPassantFile[enPassantSquare % 8];
        enPassantSquare = NO_SQUARE;
    }

    // Capture (en passant takes the pawn behind the destination square)
    Square captureSq = move.to;
    if (enPassant) captureSq = static_cast<Square>(us == Color::WHITE ? move.to - 8 : move.to + 8);
    if (mailboxPiece[captureSq] != PieceType::NONE) {
        state.captured = mailboxPiece[captureSq];
        state.dirty.add(them, state.captured, captureSq, NO_SQUARE);
        clearSquare(captureSq);
        halfmoveClock = 0;
    }

    if (move.promotion != PieceType::NONE) {
        clearSquare(move.from);
        setSquare(move.to, us, move.promotion);
        state.dirty.add(us, piece, move.from, NO_SQUARE);
        state.dirty.add(us, move.promotion, NO_SQUARE, move.to);
    } else {
        movePiece(move.from, move.to);
        state.dirty.add(us, piece, move.from, move.to);
    }

    if (piece == PieceType::PAWN) {
        halfmoveClock = 0;
        if (std::abs(static_cast<int>(move.to) - static_cast<int>(move.from)) == 16) {
            Square ep = static_cast<Square>((move.from + move.to) / 2);
            if (attacks::pawn(idx(us), ep) & getPieces(them, PieceType::PAWN)) {
                enPassantSquare = ep;
                hash ^= ZOBRIST.enPassantFile[ep % 8];
            }
        }
    } else if (piece == PieceType::KING &&
               std::abs(static_cast<int>(move.to) - static_cast<int>(move.from)) == 2) {
        // Castling: move the rook too
        bool kingside = move.to > move.from;
        Square rookFrom = static_cast<Square>(kingside ? move.from + 3 : move.from - 4);
        Square rookTo = static_cast<Square>(kingside ? move.from + 1 : move.from - 1);
        movePiece(rookFrom, rookTo);
        state.dirty.add(us, PieceType::ROOK, rookFrom, rookTo);
    }

    hash ^= ZOBRIST.castling[castling];
    castling &= castlingMask(move.from) & castlingMask(move.to);
    hash ^= ZOBRIST.castling[castling];

    turn = them;
    hash ^= ZOBRIST.sideToMove;
    if (turn == Color::WHITE) fullmoveNumber++;

    history.push_back(state);
}

void Board::unmakeMove() {
    const State state = history.back();
    history.pop_back();

    turn = ~turn;
    const Color us = turn;  // side that made the move
    if (us == Color::BLACK) fullmoveNumber--;

    const Move move = state.move;

    if (move.promotion != PieceType::NONE) {
        clearSquare(move.to);
        setSquare(move.from, us, PieceType::PAWN);
    } else {
        movePiece(move.to, move.from);
    }

    if (mailboxPiece[move.from] == PieceType::KING &&
        std::abs(static_cast<int>(move.to) - static_cast<int>(move.from)) == 2) {
        bool kingside = move.to > move.from;
        Square rookFrom = static_cast<Square>(kingside ? move.from + 3 : move.from - 4);
        Square rookTo = static_cast<Square>(kingside ? move.from + 1 : move.from - 1);
        movePiece(rookTo, rookFrom);
    }

    if (state.captured != PieceType::NONE) {
        // The dirty list records where the captured piece stood.
        setSquare(state.dirty.piece[0].from, ~us, state.captured);
    }

    castling = state.castling;
    enPassantSquare = state.enPassantSquare;
    halfmoveClock = state.halfmoveClock;
    hash = state.hash;
}

void Board::makeNullMove() {
    State state;
    state.hash = hash;
    state.move = Move();
    state.captured = PieceType::NONE;
    state.castling = castling;
    state.enPassantSquare = enPassantSquare;
    state.halfmoveClock = halfmoveClock;

    if (enPassantSquare != NO_SQUARE) {
        hash ^= ZOBRIST.enPassantFile[enPassantSquare % 8];
        enPassantSquare = NO_SQUARE;
    }
    turn = ~turn;
    hash ^= ZOBRIST.sideToMove;
    halfmoveClock = 0;  // repetitions cannot span a null move

    history.push_back(state);
}

void Board::unmakeNullMove() {
    const State state = history.back();
    history.pop_back();
    turn = ~turn;
    enPassantSquare = state.enPassantSquare;
    halfmoveClock = state.halfmoveClock;
    hash = state.hash;
}

Bitboard Board::attackersTo(Square sq, Bitboard occ) const {
    return (attacks::pawn(1, sq) & getPieces(Color::WHITE, PieceType::PAWN)) |
           (attacks::pawn(0, sq) & getPieces(Color::BLACK, PieceType::PAWN)) |
           (attacks::knight(sq) & getPieces(PieceType::KNIGHT)) |
           (attacks::king(sq) & getPieces(PieceType::KING)) |
           (attacks::bishop(sq, occ) &
            (getPieces(PieceType::BISHOP) | getPieces(PieceType::QUEEN))) |
           (attacks::rook(sq, occ) &
            (getPieces(PieceType::ROOK) | getPieces(PieceType::QUEEN)));
}

bool Board::isSquareAttacked(Square sq, Color byColor) const {
    return attackersTo(sq, getOccupancy()) & getOccupancy(byColor);
}

bool Board::isRepetition(int ply) const {
    const int size = static_cast<int>(history.size());
    const int limit = std::min(halfmoveClock, size);
    int count = 0;
    // The same side is to move only every second ply, and a position cannot
    // recur sooner than four plies later.
    for (int back = 4; back <= limit; back += 2) {
        if (history[size - back].hash == hash) {
            if (back < ply) return true;
            if (++count >= 2) return true;
        }
    }
    return false;
}

bool Board::seenBefore() const {
    const int size = static_cast<int>(history.size());
    const int limit = std::min(halfmoveClock, size);
    for (int back = 4; back <= limit; back += 2)
        if (history[size - back].hash == hash) return true;
    return false;
}

bool Board::isInsufficientMaterial() const {
    if (getPieces(PieceType::PAWN) | getPieces(PieceType::ROOK) | getPieces(PieceType::QUEEN))
        return false;
    // Bare kings, or a single minor piece on the board
    return popcount(getPieces(PieceType::KNIGHT) | getPieces(PieceType::BISHOP)) <= 1;
}

void Board::print() const {
    std::cout << "\n  a b c d e f g h\n";
    for (int rank = 7; rank >= 0; rank--) {
        std::cout << rank + 1 << " ";
        for (int file = 0; file < 8; file++) {
            Square sq = static_cast<Square>(rank * 8 + file);
            PieceType type = getPieceAt(sq);
            if (type == PieceType::NONE) {
                std::cout << ". ";
            } else {
                char piece = PIECE_CHARS[idx(type)];
                if (getColorAt(sq) == Color::WHITE)
                    piece = static_cast<char>(std::toupper(static_cast<unsigned char>(piece)));
                std::cout << piece << " ";
            }
        }
        std::cout << rank + 1 << "\n";
    }
    std::cout << "  a b c d e f g h\n\n";
}
