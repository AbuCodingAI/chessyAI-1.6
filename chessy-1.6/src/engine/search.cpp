#include "search.h"
#include "tablebase.h"
#include "evaluator.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <iostream>

namespace {

constexpr int SEE_VALUE[7] = {0, 100, 320, 330, 500, 950, 20000};

constexpr int HISTORY_MAX = 16384;

// A position the tablebase knows to be won is worth this much, less the distance to it. That is above any
// evaluation and below a mate score.
constexpr int TB_WIN_SCORE = 20000;

// Looks the position up when it is in the tablebase. Only right after a capture or a pawn move
// (the 50-move counter is zero), which is when positions enter the tables.
bool tablebaseScore(const Board& board, int ply, int& score) {
    if (board.getHalfmoveClock() != 0 || !tablebase::covers(board)) return false;
    int wdl;
    if (!tablebase::probeWdl(board, wdl)) return false;
    score = wdl == 2 ? TB_WIN_SCORE - ply : wdl == -2 ? -TB_WIN_SCORE + ply : 0;
    return true;
}

// Ordering bands, highest first
constexpr int ORDER_TT = 10000000;
constexpr int ORDER_GOOD_NOISY = 8000000;
constexpr int ORDER_KILLER = 7000000;
constexpr int ORDER_BAD_NOISY = -8000000;

// Late move reductions grow with depth and move number
struct Reductions {
    int table[64][64];
    Reductions() {
        for (int d = 0; d < 64; d++)
            for (int m = 0; m < 64; m++)
                table[d][m] = d && m ? static_cast<int>(0.8 + std::log(d) * std::log(m) / 2.4) : 0;
    }
    int operator()(int depth, int moveNumber) const {
        return table[std::min(depth, 63)][std::min(moveNumber, 63)];
    }
};

const Reductions REDUCTIONS;

void updateHistory(int16_t& entry, int bonus) {
    // Moves towards +/-HISTORY_MAX, saturating naturally
    entry = static_cast<int16_t>(entry + bonus - entry * std::abs(bonus) / HISTORY_MAX);
}

// Mate scores are stored relative to the node, not the root
int scoreToTT(int score, int ply) {
    if (score >= SCORE_MATE_BOUND) return score + ply;
    if (score <= -SCORE_MATE_BOUND) return score - ply;
    return score;
}

int scoreFromTT(int score, int ply) {
    if (score >= SCORE_MATE_BOUND) return score - ply;
    if (score <= -SCORE_MATE_BOUND) return score + ply;
    return score;
}

// Selection sort step: bring the best remaining move to position i
void pickMove(MoveList& moves, int* scores, int i) {
    int best = i;
    for (int j = i + 1; j < moves.size(); j++)
        if (scores[j] > scores[best]) best = j;
    std::swap(moves[i], moves[best]);
    std::swap(scores[i], scores[best]);
}

}  // namespace

bool seeAtLeast(const Board& board, const Move& move, int threshold) {
    // Castling, promotion and en passant are treated as roughly even
    if (move.promotion != PieceType::NONE || board.isEnPassant(move)) return threshold <= 0;

    const Square to = move.to;
    int swap = SEE_VALUE[idx(board.getPieceAt(to))] - threshold;
    if (swap < 0) return false;
    swap = SEE_VALUE[idx(board.getPieceAt(move.from))] - swap;
    if (swap <= 0) return true;

    Bitboard occ = board.getOccupancy() ^ bit(move.from);
    occ |= bit(to);
    Bitboard attackers = board.attackersTo(to, occ);
    Color side = board.getColorAt(move.from);
    int result = 1;

    const Bitboard diagonal = board.getPieces(PieceType::BISHOP) | board.getPieces(PieceType::QUEEN);
    const Bitboard straight = board.getPieces(PieceType::ROOK) | board.getPieces(PieceType::QUEEN);

    while (true) {
        side = ~side;
        attackers &= occ;
        Bitboard ours = attackers & board.getOccupancy(side);
        if (!ours) break;
        result ^= 1;

        // Recapture with the least valuable piece
        int type = idx(PieceType::PAWN);
        Bitboard candidates = 0;
        for (; type <= idx(PieceType::KING); type++) {
            candidates = ours & board.getPieces(side, static_cast<PieceType>(type));
            if (candidates) break;
        }
        if (type == idx(PieceType::KING)) {
            // The king may only recapture if nothing defends the square
            return (attackers & ~board.getOccupancy(side) & occ) ? result ^ 1 : result;
        }

        swap = SEE_VALUE[type] - swap;
        if (swap < result) break;
        occ ^= candidates & (~candidates + 1);

        // Reveal sliders lined up behind the capturing piece
        if (type == idx(PieceType::PAWN) || type == idx(PieceType::BISHOP) ||
            type == idx(PieceType::QUEEN))
            attackers |= attacks::bishop(to, occ) & diagonal;
        if (type == idx(PieceType::ROOK) || type == idx(PieceType::QUEEN))
            attackers |= attacks::rook(to, occ) & straight;
    }
    return result;
}

SearchLimits SearchLimits::fromClock(int64_t remainingMs, int64_t incrementMs, int movesToGo,
                                     int64_t overheadMs) {
    int64_t available = std::max<int64_t>(1, remainingMs - overheadMs);
    int moves = movesToGo > 0 ? std::min(movesToGo, 40) : 25;
    int64_t target = available / moves + incrementMs * 3 / 4;

    SearchLimits limits;
    limits.softTimeMs = std::max<int64_t>(1, std::min(target * 7 / 10, available / 2));
    limits.hardTimeMs = std::max<int64_t>(
        1, std::min(target * 3, movesToGo == 1 ? available * 9 / 10 : available * 7 / 10));
    return limits;
}

Search::Search(const nnue::Network* network, size_t hashMb)
    : network(network), tt(hashMb), accumulators(MAX_PLY + 4) {
    newGame();
}

void Search::newGame() {
    tt.clear();
    std::memset(history, 0, sizeof(history));
    std::memset(continuation, 0, sizeof(continuation));
    for (StackEntry& e : stack) e = StackEntry();
}

int Search::evaluate(const Board& board) {
    if (network) network->refresh(board, accumulators[0]);
    return evaluateAt(board, 0);
}

int Search::evaluateAt(const Board& board, int ply) {
    int score = network ? network->evaluate(accumulators[ply], board.getTurn(),
                                            popcount(board.getOccupancy()))
                        : evaluator::classical(board);
    // Fade towards a draw as the fifty-move counter climbs
    score = score * (200 - std::min(board.getHalfmoveClock(), 100)) / 200;
    return std::max(-SCORE_MATE_BOUND + 1, std::min(SCORE_MATE_BOUND - 1, score));
}

void Search::makeMove(Board& board, const Move& move, int ply) {
    // The caller has already made the move on the board
    stack[ply].move = move;
    stack[ply].piece = board.getPieceAt(move.to);
    if (network)
        network->update(accumulators[ply], accumulators[ply + 1], board.lastDirtyPieces());
}

int64_t Search::elapsedMs() const {
    return std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::steady_clock::now() - startTime).count();
}

void Search::checkLimits() {
    if (!canAbort) return;
    if (limits.nodes && nodes >= limits.nodes) {
        aborted = true;
    } else if ((nodes & 1023) == 0) {
        if (stopRequested.load(std::memory_order_relaxed) ||
            (limits.hardTimeMs && elapsedMs() >= limits.hardTimeMs))
            aborted = true;
    }
}

int Search::quietScore(const Board& board, const Move& move, int ply) const {
    const int piece = idx(board.getPieceAt(move.from));
    int score = history[idx(board.getTurn())][move.from][move.to];
    if (ply >= 1 && stack[ply - 1].piece != PieceType::NONE)
        score += continuation[idx(stack[ply - 1].piece)][stack[ply - 1].move.to][piece][move.to];
    if (ply >= 2 && stack[ply - 2].piece != PieceType::NONE)
        score += continuation[idx(stack[ply - 2].piece)][stack[ply - 2].move.to][piece][move.to];
    return score;
}

void Search::scoreMoves(const Board& board, const MoveList& moves, int* scores, int ply,
                        const Move& ttMove) const {
    for (int i = 0; i < moves.size(); i++) {
        const Move& m = moves[i];
        if (m == ttMove) {
            scores[i] = ORDER_TT;
        } else if (board.isCapture(m) || m.promotion != PieceType::NONE) {
            // Most valuable victim, least valuable attacker; losing trades last
            int victim = board.isEnPassant(m) ? idx(PieceType::PAWN) : idx(board.getPieceAt(m.to));
            int mvvLva = SEE_VALUE[victim] * 10 - idx(board.getPieceAt(m.from));
            if (m.promotion != PieceType::NONE && m.promotion != PieceType::QUEEN)
                scores[i] = ORDER_BAD_NOISY - 100000 + mvvLva;
            else if (seeAtLeast(board, m, 0))
                scores[i] = ORDER_GOOD_NOISY + mvvLva + (m.promotion != PieceType::NONE ? 9000 : 0);
            else
                scores[i] = ORDER_BAD_NOISY + mvvLva;
        } else if (m == stack[ply].killers[0]) {
            scores[i] = ORDER_KILLER + 1;
        } else if (m == stack[ply].killers[1]) {
            scores[i] = ORDER_KILLER;
        } else {
            scores[i] = quietScore(board, m, ply);
        }
    }
}

void Search::updateQuietStats(const Board& board, const Move& best, const MoveList& tried,
                              int ply, int depth) {
    if (stack[ply].killers[0] != best) {
        stack[ply].killers[1] = stack[ply].killers[0];
        stack[ply].killers[0] = best;
    }

    const int bonus = std::min(16 * depth * depth + 32 * depth, 1600);
    const int side = idx(board.getTurn());

    auto apply = [&](const Move& m, int delta) {
        const int piece = idx(board.getPieceAt(m.from));
        updateHistory(history[side][m.from][m.to], delta);
        for (int back = 1; back <= 2; back++) {
            if (ply >= back && stack[ply - back].piece != PieceType::NONE) {
                updateHistory(continuation[idx(stack[ply - back].piece)]
                                          [stack[ply - back].move.to][piece][m.to],
                              delta);
            }
        }
    };

    apply(best, bonus);
    for (const Move& m : tried)
        if (m != best) apply(m, -bonus);
}

SearchResult Search::think(Board& board, const SearchLimits& newLimits, bool verbose) {
    limits = newLimits;
    startTime = std::chrono::steady_clock::now();
    nodes = 0;
    aborted = false;
    canAbort = false;
    tt.newSearch();
    for (StackEntry& e : stack) e = StackEntry();
    if (network) network->refresh(board, accumulators[0]);

    SearchResult result;
    MoveList rootMoves = movegen::legal(board);
    if (rootMoves.empty()) {
        result.score = board.inCheck() ? -SCORE_MATE : 0;
        return result;
    }
    result.bestMove = rootMoves[0];
    rootBestMove = Move();

    // An ending in the tablebase: a win is played straight out, otherwise the search chooses
    // between the moves that keep the result (so a draw is still played for the opponent's mistakes)
    tablebase::RootResult tb;
    if (limits.excludeRoot.empty() && tablebase::probeRoot(board, tb) && !tb.best.empty()) {
        if (tb.wdl >= 1 || tb.wdl <= -2) {
            result.bestMove = tb.best.front();
            result.score = tb.wdl >= 1 ? (tb.wdl == 2 ? TB_WIN_SCORE : 1) : -TB_WIN_SCORE;
            result.depth = 1;
            if (verbose) {
                std::cout << "info depth 1 score cp " << result.score << " nodes 0 pv "
                          << movegen::toUci(result.bestMove) << " string tablebase" << std::endl;
            }
            return result;
        }
        for (const Move& m : rootMoves) {
            if (std::find(tb.best.begin(), tb.best.end(), m) == tb.best.end()) limits.excludeRoot.push_back(m);
        }
    }

    const int maxDepth = std::max(1, std::min(limits.depth, MAX_PLY - 1));
    int score = 0;

    for (int depth = 1; depth <= maxDepth; depth++) {
        // Search a narrow window around the previous score, widening on failure
        int delta = 20;
        int alpha = -SCORE_INFINITE, beta = SCORE_INFINITE;
        if (depth >= 5) {
            alpha = std::max(score - delta, -SCORE_INFINITE);
            beta = std::min(score + delta, SCORE_INFINITE);
        }

        while (true) {
            int value = negamax(board, depth, 0, alpha, beta, false);
            if (aborted) break;
            if (value <= alpha) {
                beta = (alpha + beta) / 2;
                alpha = std::max(value - delta, -SCORE_INFINITE);
            } else if (value >= beta) {
                beta = std::min(value + delta, SCORE_INFINITE);
            } else {
                score = value;
                break;
            }
            delta += delta / 2;
        }

        // A move found by an unfinished iteration was searched after the
        // previous best, so it is safe to prefer it.
        if (!rootBestMove.isNull()) result.bestMove = rootBestMove;
        if (aborted) break;

        result.score = score;
        result.depth = depth;
        canAbort = true;

        if (verbose) {
            int64_t ms = elapsedMs();
            std::cout << "info depth " << depth << " score ";
            if (std::abs(score) >= SCORE_MATE_BOUND) {
                int mateIn = (SCORE_MATE - std::abs(score) + 1) / 2;
                std::cout << "mate " << (score > 0 ? mateIn : -mateIn);
            } else {
                std::cout << "cp " << score;
            }
            std::cout << " nodes " << nodes << " nps " << nodes * 1000 / std::max<int64_t>(1, ms)
                      << " hashfull " << tt.hashfull() << " time " << ms << " pv";
            for (int i = 0; i < pvLength[0]; i++)
                std::cout << ' ' << movegen::toUci(pvTable[0][i]);
            std::cout << std::endl;
        }

        if (stopRequested.load()) break;
        if (limits.softTimeMs && elapsedMs() >= limits.softTimeMs) break;
        if (limits.nodes && nodes >= limits.nodes) break;
        // Nothing to think about when the move is forced and the clock runs
        if (limits.softTimeMs && rootMoves.size() == 1) break;
    }

    result.nodes = nodes;
    return result;
}

int Search::negamax(Board& board, int depth, int ply, int alpha, int beta, bool cutNode) {
    pvLength[ply] = 0;
    if (depth <= 0) return quiescence(board, ply, alpha, beta);

    nodes++;
    checkLimits();
    if (aborted) return 0;

    const bool root = ply == 0;
    const bool pvNode = beta - alpha > 1;
    const bool inCheck = board.inCheck();
    // A position that has occurred before may be about to become a draw by
    // repetition. The shortcuts below can overlook that, so none are taken.
    const bool seenBefore = board.seenBefore();

    if (!root) {
        if (board.getHalfmoveClock() >= 100 && (!inCheck || movegen::hasLegalMove(board))) return 0;
        if (board.isRepetition(ply) || board.isInsufficientMaterial()) return 0;
        if (ply >= MAX_PLY - 1) return inCheck ? 0 : evaluateAt(board, ply);
        int tbValue;
        if (tablebaseScore(board, ply, tbValue)) return tbValue;

        // Mate distance pruning: a shorter mate is already known
        alpha = std::max(alpha, -SCORE_MATE + ply);
        beta = std::min(beta, SCORE_MATE - ply - 1);
        if (alpha >= beta) return alpha;
    }

    const uint64_t hash = board.getHash();
    const TranspositionEntry* entry = tt.probe(hash);
    Move ttMove;
    int ttScore = 0, ttDepth = -1;
    TTFlag ttFlag = TTFlag::NONE;
    if (entry) {
        ttMove = entry->bestMove();
        ttScore = scoreFromTT(entry->score, ply);
        ttDepth = entry->depth;
        ttFlag = entry->flag();
    }
    if (root && !rootBestMove.isNull()) ttMove = rootBestMove;

    // Stored scores do not know how a position was reached
    if (!pvNode && !seenBefore && ttDepth >= depth &&
        (ttFlag == TTFlag::EXACT || (ttFlag == TTFlag::LOWER_BOUND && ttScore >= beta) ||
         (ttFlag == TTFlag::UPPER_BOUND && ttScore <= alpha))) {
        return ttScore;
    }

    int staticEval = 0, eval = 0;
    bool improving = false;
    if (!inCheck) {
        staticEval = entry ? entry->eval : evaluateAt(board, ply);
        eval = staticEval;
        // A search score is a better estimate than the raw evaluation
        if (entry && ((ttFlag == TTFlag::LOWER_BOUND && ttScore > eval) ||
                      (ttFlag == TTFlag::UPPER_BOUND && ttScore < eval) ||
                      ttFlag == TTFlag::EXACT))
            eval = ttScore;
        stack[ply].staticEval = staticEval;
        improving = ply >= 2 && staticEval > stack[ply - 2].staticEval;
    } else {
        stack[ply].staticEval = ply >= 2 ? stack[ply - 2].staticEval : 0;
    }

    stack[ply + 1].killers[0] = stack[ply + 1].killers[1] = Move();

    if (!pvNode && !inCheck && !seenBefore) {
        // Reverse futility: so far ahead that a shallow search will not matter
        if (depth <= 8 && eval - 75 * (depth - improving) >= beta &&
            std::abs(beta) < SCORE_MATE_BOUND)
            return eval;

        // Razoring: so far behind that only captures could help
        if (depth <= 3 && eval + 250 * depth <= alpha) {
            int value = quiescence(board, ply, alpha, alpha + 1);
            if (value <= alpha) return value;
        }

        // Null move: if passing still fails high, a real move will too.
        // Skipped in pawn endings, where passing can be an advantage.
        if (depth >= 3 && eval >= beta && staticEval >= beta &&
            ply >= 1 && stack[ply - 1].piece != PieceType::NONE &&
            board.hasNonPawnMaterial(board.getTurn()) && std::abs(beta) < SCORE_MATE_BOUND) {
            int reduction = 3 + depth / 4 + std::min((eval - beta) / 200, 3);
            stack[ply].move = Move();
            stack[ply].piece = PieceType::NONE;
            if (network) accumulators[ply + 1] = accumulators[ply];
            board.makeNullMove();
            int value = -negamax(board, depth - reduction, ply + 1, -beta, -beta + 1, !cutNode);
            board.unmakeNullMove();
            if (aborted) return 0;
            if (value >= beta) return value >= SCORE_MATE_BOUND ? beta : value;
        }
    }

    // Without a hash move, a shallower search is cheap and fills the table
    if (depth >= 4 && ttMove.isNull() && (pvNode || cutNode)) depth--;

    MoveList moves;
    movegen::generate(board, moves);
    int scores[MoveList::CAPACITY];
    scoreMoves(board, moves, scores, ply, ttMove);

    const int originalAlpha = alpha;
    int best = -SCORE_INFINITE;
    Move bestMove;
    MoveList quietsTried;
    int moveNumber = 0;

    for (int i = 0; i < moves.size(); i++) {
        pickMove(moves, scores, i);
        const Move move = moves[i];
        const bool quiet = !board.isCapture(move) && move.promotion == PieceType::NONE;
        const int moveHistory = quiet ? quietScore(board, move, ply) : 0;

        if (root && std::find(limits.excludeRoot.begin(), limits.excludeRoot.end(), move) != limits.excludeRoot.end()) {
            continue;
        }

        // Shallow pruning, once a non-losing line exists
        if (!root && !seenBefore && best > -SCORE_MATE_BOUND) {
            if (quiet) {
                // Late move pruning
                if (depth <= 8 && quietsTried.size() >= (3 + depth * depth) / (improving ? 1 : 2))
                    continue;
                // Futility pruning
                if (!inCheck && depth <= 8 && scores[i] < ORDER_KILLER &&
                    staticEval + 120 + 90 * depth <= alpha)
                    continue;
                if (depth <= 8 && !seeAtLeast(board, move, -60 * depth)) continue;
            } else if (depth <= 6 && scores[i] < 0 && !seeAtLeast(board, move, -25 * depth * depth)) {
                continue;
            }
        }

        if (!movegen::tryMove(board, move)) continue;
        moveNumber++;
        makeMove(board, move, ply);

        const bool givesCheck = board.inCheck();
        // Check extension
        const int newDepth = depth - 1 + (givesCheck && ply < MAX_PLY / 2 ? 1 : 0);

        int value;
        if (moveNumber == 1) {
            value = -negamax(board, newDepth, ply + 1, -beta, -alpha, !pvNode && !cutNode);
        } else {
            int reduction = 0;
            if (depth >= 3 && moveNumber > 1 + root && (quiet || scores[i] < 0) &&
                !board.seenBefore()) {
                reduction = REDUCTIONS(depth, moveNumber);
                if (pvNode) reduction--;
                if (!improving) reduction++;
                if (cutNode) reduction++;
                if (givesCheck) reduction--;
                if (scores[i] >= ORDER_KILLER && scores[i] < ORDER_GOOD_NOISY) reduction--;
                if (quiet) reduction -= moveHistory / 8192;
                reduction = std::max(0, std::min(reduction, newDepth - 1));
            }
            // Null-window search first; re-search only if it looks better
            value = -negamax(board, newDepth - reduction, ply + 1, -alpha - 1, -alpha, true);
            if (value > alpha && reduction > 0)
                value = -negamax(board, newDepth, ply + 1, -alpha - 1, -alpha, !cutNode);
            if (value > alpha && value < beta)
                value = -negamax(board, newDepth, ply + 1, -beta, -alpha, false);
        }

        board.unmakeMove();
        if (aborted) return 0;

        if (quiet) quietsTried.push(move);

        if (value > best) {
            best = value;
            if (value > alpha) {
                alpha = value;
                bestMove = move;
                if (root) rootBestMove = move;
                if (pvNode) {
                    pvTable[ply][0] = move;
                    std::copy(pvTable[ply + 1], pvTable[ply + 1] + pvLength[ply + 1],
                              pvTable[ply] + 1);
                    pvLength[ply] = pvLength[ply + 1] + 1;
                }
                if (alpha >= beta) {
                    if (quiet) updateQuietStats(board, move, quietsTried, ply, depth);
                    break;
                }
            }
        }
    }

    if (moveNumber == 0) {
        // Every legal move may have been pruned only after one was searched,
        // so zero searched moves means there are none.
        return inCheck ? -SCORE_MATE + ply : 0;
    }

    TTFlag flag = best >= beta ? TTFlag::LOWER_BOUND
                : best > originalAlpha ? TTFlag::EXACT
                                       : TTFlag::UPPER_BOUND;
    tt.store(hash, scoreToTT(best, ply), staticEval, depth, flag, bestMove);
    return best;
}

int Search::quiescence(Board& board, int ply, int alpha, int beta) {
    pvLength[ply] = 0;
    nodes++;
    checkLimits();
    if (aborted) return 0;

    const bool inCheck = board.inCheck();
    if (board.isInsufficientMaterial() || board.isRepetition(ply)) return 0;
    if (ply >= MAX_PLY - 1) return inCheck ? 0 : evaluateAt(board, ply);
    int tbValue;
    if (tablebaseScore(board, ply, tbValue)) return tbValue;

    const bool pvNode = beta - alpha > 1;
    const uint64_t hash = board.getHash();
    const TranspositionEntry* entry = tt.probe(hash);
    Move ttMove;
    if (entry) {
        ttMove = entry->bestMove();
        int ttScore = scoreFromTT(entry->score, ply);
        TTFlag flag = entry->flag();
        if (!pvNode && (flag == TTFlag::EXACT ||
                        (flag == TTFlag::LOWER_BOUND && ttScore >= beta) ||
                        (flag == TTFlag::UPPER_BOUND && ttScore <= alpha)))
            return ttScore;
    }

    // Stand pat: the side to move may decline every capture (unless in check)
    int staticEval = 0;
    int best = -SCORE_INFINITE;
    if (!inCheck) {
        staticEval = entry ? entry->eval : evaluateAt(board, ply);
        best = staticEval;
        if (best >= beta) return best;
        alpha = std::max(alpha, best);
    }

    MoveList moves;
    movegen::generate(board, moves, !inCheck);  // all evasions when in check
    int scores[MoveList::CAPACITY];
    scoreMoves(board, moves, scores, ply, ttMove);

    const int originalAlpha = alpha;
    Move bestMove;
    int moveNumber = 0;

    for (int i = 0; i < moves.size(); i++) {
        pickMove(moves, scores, i);
        const Move move = moves[i];

        if (!inCheck) {
            if (!seeAtLeast(board, move, 0)) continue;
            // Delta pruning: even winning this piece cannot raise alpha
            int victim = board.isEnPassant(move) ? idx(PieceType::PAWN)
                                                 : idx(board.getPieceAt(move.to));
            if (move.promotion == PieceType::NONE && staticEval + SEE_VALUE[victim] + 200 <= alpha)
                continue;
        } else if (best > -SCORE_MATE_BOUND && !board.isCapture(move)) {
            continue;  // one quiet evasion is enough to rule out mate
        }

        if (!movegen::tryMove(board, move)) continue;
        moveNumber++;
        makeMove(board, move, ply);
        int value = -quiescence(board, ply + 1, -beta, -alpha);
        board.unmakeMove();
        if (aborted) return 0;

        if (value > best) {
            best = value;
            if (value > alpha) {
                alpha = value;
                bestMove = move;
                if (alpha >= beta) break;
            }
        }
    }

    if (inCheck && moveNumber == 0) return -SCORE_MATE + ply;

    TTFlag flag = best >= beta ? TTFlag::LOWER_BOUND
                : best > originalAlpha ? TTFlag::EXACT
                                       : TTFlag::UPPER_BOUND;
    tt.store(hash, scoreToTT(best, ply), staticEval, 0, flag, bestMove);
    return best;
}
