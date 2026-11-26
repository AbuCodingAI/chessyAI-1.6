#pragma once

#include "bitboard.h"

#include <cstdint>
#include <string>
#include <vector>

// Piece types
enum class PieceType : uint8_t {
    NONE = 0,
    PAWN = 1,
    KNIGHT = 2,
    BISHOP = 3,
    ROOK = 4,
    QUEEN = 5,
    KING = 6
};

// Colors
enum class Color : uint8_t {
    WHITE = 0,
    BLACK = 1
};

inline Color operator~(Color c) {
    return static_cast<Color>(static_cast<uint8_t>(c) ^ 1);
}

inline int idx(Color c) { return static_cast<int>(c); }
inline int idx(PieceType t) { return static_cast<int>(t); }

// Squares (0-63, a1=0, h8=63)
using Square = uint8_t;

constexpr Square NO_SQUARE = 64;

// Move representation
struct Move {
    Square from;
    Square to;
    PieceType promotion;  // For pawn promotion

    Move() : from(0), to(0), promotion(PieceType::NONE) {}
    Move(Square f, Square t, PieceType p = PieceType::NONE)
        : from(f), to(t), promotion(p) {}

    // The default-constructed move (a1a1) means "no move".
    bool isNull() const { return from == to; }

    bool operator==(const Move& other) const {
        return from == other.from && to == other.to && promotion == other.promotion;
    }
    bool operator!=(const Move& other) const { return !(*this == other); }
};

// Which pieces a move added, removed or relocated. The neural network uses
// this to update its first layer incrementally instead of recomputing it.
struct DirtyPiece {
    Color color;
    PieceType type;
    Square from;  // NO_SQUARE if the piece appeared
    Square to;    // NO_SQUARE if the piece disappeared
};

struct DirtyPieces {
    DirtyPiece piece[3];
    int count = 0;

    void add(Color c, PieceType t, Square from, Square to) {
        piece[count++] = {c, t, from, to};
    }
};

// Castling right bits
constexpr int WHITE_OO = 1, WHITE_OOO = 2, BLACK_OO = 4, BLACK_OOO = 8;

class Board {
public:
    static const char* const START_FEN;

    Board();  // standard starting position

    // Initialize from FEN. Returns false (leaving the board unchanged) if the
    // string does not describe a playable position.
    bool fromFEN(const std::string& fen);
    std::string toFEN() const;

    // Board state
    Bitboard getPieces(Color color, PieceType type) const {
        return pieces[idx(color)][idx(type)];
    }
    Bitboard getPieces(PieceType type) const {
        return pieces[0][idx(type)] | pieces[1][idx(type)];
    }
    Bitboard getOccupancy(Color color) const { return occupancy[idx(color)]; }
    Bitboard getOccupancy() const { return occupancy[0] | occupancy[1]; }

    PieceType getPieceAt(Square sq) const { return mailboxPiece[sq]; }
    Color getColorAt(Square sq) const { return mailboxColor[sq]; }
    Square kingSquare(Color color) const {
        return static_cast<Square>(lsb(pieces[idx(color)][idx(PieceType::KING)]));
    }

    // Move operations. `makeMove` expects a pseudo-legal move; the caller is
    // responsible for rejecting moves that leave its own king in check.
    void makeMove(const Move& move);
    void unmakeMove();
    void makeNullMove();
    void unmakeNullMove();
    const DirtyPieces& lastDirtyPieces() const { return history.back().dirty; }

    // Game state
    Color getTurn() const { return turn; }
    bool canCastleKingside(Color color) const {
        return castling & (color == Color::WHITE ? WHITE_OO : BLACK_OO);
    }
    bool canCastleQueenside(Color color) const {
        return castling & (color == Color::WHITE ? WHITE_OOO : BLACK_OOO);
    }
    // Set only when an enemy pawn can actually make the capture.
    Square getEnPassantSquare() const { return enPassantSquare; }
    int getHalfmoveClock() const { return halfmoveClock; }
    int getFullmoveNumber() const { return fullmoveNumber; }
    bool isCapture(const Move& move) const {
        return mailboxPiece[move.to] != PieceType::NONE || isEnPassant(move);
    }
    bool isEnPassant(const Move& move) const {
        return move.to == enPassantSquare &&
               mailboxPiece[move.from] == PieceType::PAWN;
    }

    // Checks
    Bitboard attackersTo(Square sq, Bitboard occ) const;  // both colours
    bool isSquareAttacked(Square sq, Color byColor) const;
    bool isInCheck(Color color) const {
        return isSquareAttacked(kingSquare(color), ~color);
    }
    bool inCheck() const { return isInCheck(turn); }

    // Draw detection. `ply` is the distance from the search root: one repeat
    // inside the search tree counts as a draw, while positions that only
    // occurred in the game before the root need to occur twice.
    bool isRepetition(int ply) const;
    // True when this position has occurred at least once before
    bool seenBefore() const;
    bool isInsufficientMaterial() const;
    bool hasNonPawnMaterial(Color color) const {
        return getOccupancy(color) &
               ~(getPieces(color, PieceType::PAWN) | getPieces(color, PieceType::KING));
    }

    // Zobrist hash of the position (pieces + side to move + castling rights +
    // en passant file), maintained incrementally.
    uint64_t getHash() const { return hash; }

    // Display
    void print() const;

private:
    Bitboard pieces[2][7];  // [color][piece_type]
    Bitboard occupancy[2];

    // Mailbox for O(1) piece lookup (kept in sync with bitboards)
    PieceType mailboxPiece[64];
    Color mailboxColor[64];

    // Game state
    Color turn;
    int castling;
    Square enPassantSquare;
    int halfmoveClock;
    int fullmoveNumber;
    uint64_t hash;

    // Undo information; `hash` also serves as the repetition history.
    struct State {
        uint64_t hash;
        Move move;
        PieceType captured;
        int castling;
        Square enPassantSquare;
        int halfmoveClock;
        DirtyPieces dirty;
    };
    std::vector<State> history;

    void clearBoard();
    void setSquare(Square sq, Color color, PieceType type);
    void clearSquare(Square sq);
    void movePiece(Square from, Square to);
};
