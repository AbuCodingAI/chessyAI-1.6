#include "evaluator.h"

#include <algorithm>
#include <cstdlib>

namespace evaluator {

namespace {

// Midgame / endgame values, indexed by PieceType
constexpr int VALUE_MG[7] = {0, 90, 320, 335, 480, 960, 0};
constexpr int VALUE_EG[7] = {0, 120, 300, 320, 520, 950, 0};
// How much each piece counts towards the "middlegame" phase (max 24)
constexpr int PHASE[7] = {0, 0, 1, 1, 2, 4, 0};

constexpr int PASSED_MG[8] = {0, 5, 10, 15, 30, 55, 90, 0};
constexpr int PASSED_EG[8] = {0, 15, 25, 40, 65, 110, 180, 0};

// Simple placement bonuses derived from geometry
void placement(PieceType type, int file, int rank, int& mg, int& eg) {
    // 0 on the rim, 3 in the middle
    int cf = std::min(file, 7 - file);
    int cr = std::min(rank, 7 - rank);
    switch (type) {
        case PieceType::PAWN:
            mg = (rank - 1) * 4 + (cf == 3 ? rank * 4 : cf * 2);
            eg = (rank - 1) * 8;
            break;
        case PieceType::KNIGHT:
            mg = (cf + cr) * 10 - 28;
            eg = (cf + cr) * 7 - 20;
            break;
        case PieceType::BISHOP:
            mg = (cf + cr) * 5 - 12 - (rank == 0 ? 12 : 0);
            eg = (cf + cr) * 3 - 8;
            break;
        case PieceType::ROOK:
            mg = (rank == 6 ? 20 : 0) + cf * 4 - 6;
            eg = rank == 6 ? 15 : 0;
            break;
        case PieceType::QUEEN:
            mg = (cf + cr) * 2 - 5;
            eg = (cf + cr) * 5 - 15;
            break;
        case PieceType::KING:
            // Tucked away in the middlegame, centralized in the endgame
            mg = (rank == 0 ? 15 : -15 * rank) + (cf <= 1 ? 20 : -15);
            eg = (cf + cr) * 12 - 36;
            break;
        default:
            mg = eg = 0;
    }
}

Bitboard adjacentFiles(int file) {
    Bitboard result = 0;
    if (file > 0) result |= FILE_A << (file - 1);
    if (file < 7) result |= FILE_A << (file + 1);
    return result;
}

}  // namespace

int classical(const Board& board) {
    int mg[2] = {0, 0}, eg[2] = {0, 0};
    int phase = 0;
    const Bitboard occ = board.getOccupancy();

    for (Color color : {Color::WHITE, Color::BLACK}) {
        const int c = idx(color);
        const Bitboard own = board.getOccupancy(color);
        const Bitboard ownPawns = board.getPieces(color, PieceType::PAWN);
        const Bitboard enemyPawns = board.getPieces(~color, PieceType::PAWN);

        Bitboard enemyPawnAttacks = 0;
        for (Bitboard p = enemyPawns; p;) enemyPawnAttacks |= attacks::pawn(idx(~color), popLsb(p));

        const Bitboard enemyKingZone = attacks::king(board.kingSquare(~color));

        for (Bitboard pieces = own; pieces;) {
            int sq = popLsb(pieces);
            PieceType type = board.getPieceAt(static_cast<Square>(sq));
            int file = sq % 8;
            int rank = color == Color::WHITE ? sq / 8 : 7 - sq / 8;

            int pmg, peg;
            placement(type, file, rank, pmg, peg);
            mg[c] += VALUE_MG[idx(type)] + pmg;
            eg[c] += VALUE_EG[idx(type)] + peg;
            phase += PHASE[idx(type)];

            Bitboard moves = 0;
            switch (type) {
                case PieceType::KNIGHT: moves = attacks::knight(sq); break;
                case PieceType::BISHOP: moves = attacks::bishop(sq, occ); break;
                case PieceType::ROOK:   moves = attacks::rook(sq, occ); break;
                case PieceType::QUEEN:  moves = attacks::queen(sq, occ); break;
                case PieceType::PAWN: {
                    Bitboard ahead = 0;
                    for (int r = rank + 1; r < 8; r++)
                        ahead |= RANK_1 << (8 * (color == Color::WHITE ? r : 7 - r));
                    Bitboard span = (FILE_A << file) | adjacentFiles(file);
                    if (!(enemyPawns & ahead & span)) {
                        mg[c] += PASSED_MG[rank];
                        eg[c] += PASSED_EG[rank];
                    }
                    if (!(ownPawns & adjacentFiles(file))) {
                        mg[c] -= 12;
                        eg[c] -= 15;
                    }
                    if (ownPawns & ahead & (FILE_A << file)) {
                        mg[c] -= 8;
                        eg[c] -= 18;
                    }
                    continue;
                }
                default: continue;
            }

            // Mobility and pressure on the enemy king
            int mobility = popcount(moves & ~own & ~enemyPawnAttacks);
            int weight = type == PieceType::QUEEN ? 1 : type == PieceType::ROOK ? 2 : 4;
            mg[c] += weight * mobility;
            eg[c] += weight * mobility;
            mg[c] += popcount(moves & enemyKingZone) * (type == PieceType::QUEEN ? 14 : 9);

            if (type == PieceType::ROOK && !(ownPawns & (FILE_A << file)))
                mg[c] += (enemyPawns & (FILE_A << file)) ? 12 : 28;
        }

        if (popcount(board.getPieces(color, PieceType::BISHOP)) >= 2) {
            mg[c] += 28;
            eg[c] += 50;
        }
        // Pawn shield in front of the king
        mg[c] += 10 * popcount(attacks::king(board.kingSquare(color)) & ownPawns);
    }

    const int us = idx(board.getTurn()), them = us ^ 1;
    phase = std::min(phase, 24);
    int score = ((mg[us] - mg[them]) * phase + (eg[us] - eg[them]) * (24 - phase)) / 24;
    return score + 12;  // tempo
}

}  // namespace evaluator
