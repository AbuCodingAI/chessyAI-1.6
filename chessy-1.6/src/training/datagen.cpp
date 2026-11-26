#include "datagen.h"

#include "../chess/moves.h"
#include "../engine/search.h"
#include "../neural/nnue.h"
#include "stockfish_interface.h"

#include <algorithm>
#include <atomic>
#include <cctype>
#include <chrono>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <memory>
#include <mutex>
#include <thread>

namespace fs = std::filesystem;

namespace {

constexpr int MAX_GAME_PLIES = 300;
constexpr int MAX_RECORDED_SCORE = 3000;   // beyond this the game is decided
constexpr int MAX_START_SCORE = 1500;      // reject hopeless starting positions
constexpr int WIN_SCORE = 2000;            // adjudicate after several of these
constexpr int WIN_PLIES = 4;
constexpr int DRAW_SCORE = 10;
constexpr int DRAW_PLIES = 12;
constexpr int DRAW_MIN_PLY = 80;

int randomInt(std::mt19937_64& rng, int low, int high) {
    return std::uniform_int_distribution<int>(low, high)(rng);
}

float randomUnit(std::mt19937_64& rng) {
    return std::uniform_real_distribution<float>(0.0f, 1.0f)(rng);
}

// Play `plies` random legal moves; false if the game ended on the way
bool playRandomMoves(Board& board, std::mt19937_64& rng, int plies) {
    for (int i = 0; i < plies; i++) {
        MoveList moves = movegen::legal(board);
        if (moves.empty()) return false;
        board.makeMove(moves[randomInt(rng, 0, moves.size() - 1)]);
    }
    return movegen::hasLegalMove(board);
}

// Build a board from 64 piece characters ('.' = empty)
bool boardFromSquares(const std::string& squares, bool whiteToMove, Board& board) {
    std::string fen;
    for (int rank = 7; rank >= 0; rank--) {
        int empty = 0;
        for (int file = 0; file < 8; file++) {
            char c = squares[rank * 8 + file];
            if (c == '.') {
                empty++;
                continue;
            }
            if (empty) fen += std::to_string(empty);
            empty = 0;
            fen += c;
        }
        if (empty) fen += std::to_string(empty);
        if (rank) fen += '/';
    }
    // fromFEN drops any castling right the placement does not support
    fen += whiteToMove ? " w KQkq - 0 1" : " b KQkq - 0 1";
    return board.fromFEN(fen) && movegen::hasLegalMove(board);
}

char randomPiece(std::mt19937_64& rng) {
    // Pawns are the most common material
    static const char PIECES[] = "pppppnnbbrrq";
    return PIECES[randomInt(rng, 0, 11)];
}

// The legal move that loses the most material after the best reply
Move worstMove(Board& board, const MoveList& legal) {
    static const int VALUE[7] = {0, 1, 3, 3, 5, 9, 0};
    const Color us = board.getTurn();

    auto balance = [us](const Board& b) {
        int total = 0;
        for (int type = 1; type <= 5; type++) {
            PieceType t = static_cast<PieceType>(type);
            total += VALUE[type] * (popcount(b.getPieces(us, t)) - popcount(b.getPieces(~us, t)));
        }
        return total;
    };

    Move worst = legal[0];
    int worstScore = 1 << 20;
    for (const Move& move : legal) {
        board.makeMove(move);
        MoveList replies = movegen::legal(board);
        int score = replies.empty() ? (board.inCheck() ? 1000 : 0) : 1 << 20;
        for (const Move& reply : replies) {
            board.makeMove(reply);
            score = std::min(score, balance(board));
            board.unmakeMove();
        }
        board.unmakeMove();
        if (score < worstScore) {
            worstScore = score;
            worst = move;
        }
    }
    return worst;
}

// Whoever plays the games and judges the positions
class Player {
public:
    virtual ~Player() = default;
    virtual void newGame() = 0;
    // Best move and score (side to move, centipawns); false on failure
    virtual bool search(Board& board, Move& best, int& score) = 0;
    virtual bool isRunning() const { return true; }
};

class StockfishPlayer : public Player {
public:
    explicit StockfishPlayer(std::unique_ptr<StockfishInterface> engine)
        : engine(std::move(engine)) {}
    void newGame() override { engine->newGame(); }
    bool isRunning() const override { return engine->isRunning(); }
    bool search(Board& board, Move& best, int& score) override {
        StockfishInterface::SearchResult r = engine->search(board.toFEN());
        score = r.scoreCp;
        return r.hasMove && movegen::parseUci(board, r.bestMove, best);
    }

private:
    std::unique_ptr<StockfishInterface> engine;
};

class SelfPlayer : public Player {
public:
    SelfPlayer(const nnue::Network& network, uint64_t nodes) : engine(&network, 4), nodes(nodes) {}
    void newGame() override { engine.newGame(); }
    bool search(Board& board, Move& best, int& score) override {
        SearchResult r = engine.think(board, SearchLimits::fixedNodes(nodes));
        best = r.bestMove;
        // Mate scores use the same range Stockfish scores are mapped to
        score = std::max(-10000, std::min(10000, r.score));
        return !best.isNull();
    }

private:
    Search engine;
    uint64_t nodes;
};

struct GameStats {
    int blunders = 0;
    int punishPositions = 0;
};

// The player plays from `board` to the end. Returns false if it failed or the
// starting position was rejected.
bool playGame(Board board, bool filterStart, Player& engine,
              const TrainingConfig& config, std::mt19937_64& rng,
              std::vector<PackedPosition>& records, GameStats& stats) {
    records.clear();
    engine.newGame();

    GameResult result = GameResult::UNKNOWN;
    size_t beforeBlunder = 0;  // records whose game result a blunder spoiled
    int punishLeft = 0;
    int winStreak = 0, winSign = 0, drawStreak = 0;

    for (int ply = 0; ply < MAX_GAME_PLIES; ply++) {
        MoveList legal = movegen::legal(board);
        if (legal.empty()) {
            result = !board.inCheck() ? GameResult::DRAW
                   : board.getTurn() == Color::WHITE ? GameResult::BLACK_WINS
                                                     : GameResult::WHITE_WINS;
            break;
        }
        if (board.getHalfmoveClock() >= 100 || board.isInsufficientMaterial() ||
            board.isRepetition(0)) {
            result = GameResult::DRAW;
            break;
        }

        // Blunder injection. Not during a punishment window (the punisher must
        // be allowed to punish) and not before the position has been searched.
        if (ply >= 2 && punishLeft == 0 && legal.size() > 1 &&
            randomUnit(rng) < config.blunderRate) {
            Move blunder = randomUnit(rng) < 0.5f
                               ? worstMove(board, legal)
                               : legal[randomInt(rng, 0, legal.size() - 1)];
            // This position is never recorded: the network does not see the
            // blunder, only what follows it.
            board.makeMove(blunder);
            beforeBlunder = records.size();
            punishLeft = config.punishPlies;
            winStreak = drawStreak = 0;
            stats.blunders++;
            continue;
        }

        Move best;
        int score = 0;
        if (!engine.search(board, best, score)) return false;

        const int whiteScore = board.getTurn() == Color::WHITE ? score : -score;
        if (ply == 0 && filterStart && std::abs(whiteScore) > MAX_START_SCORE) return false;

        const bool punishing = punishLeft > 0;
        if (punishing) punishLeft--;

        // Normally only quiet positions are learned (the search resolves
        // captures itself). Punishment positions are always kept, captures
        // included, so the network learns what a blunder costs.
        const bool quiet = !board.isCapture(best) && best.promotion == PieceType::NONE;
        const bool decided = std::abs(whiteScore) > MAX_RECORDED_SCORE;
        if (!board.inCheck() && (punishing || (quiet && !decided))) {
            int clamped = std::max(-MAX_RECORDED_SCORE, std::min(MAX_RECORDED_SCORE, whiteScore));
            records.push_back(packPosition(board, clamped, GameResult::UNKNOWN));
            if (punishing) stats.punishPositions++;
        }

        // Adjudication, held back until any punishment has been shown
        if (std::abs(whiteScore) >= WIN_SCORE) {
            int sign = whiteScore > 0 ? 1 : -1;
            winStreak = sign == winSign ? winStreak + 1 : 1;
            winSign = sign;
        } else {
            winStreak = 0;
        }
        drawStreak = ply >= DRAW_MIN_PLY && std::abs(whiteScore) <= DRAW_SCORE ? drawStreak + 1 : 0;
        if (punishLeft == 0) {
            if (winStreak >= WIN_PLIES) {
                result = winSign > 0 ? GameResult::WHITE_WINS : GameResult::BLACK_WINS;
                break;
            }
            if (drawStreak >= DRAW_PLIES) {
                result = GameResult::DRAW;
                break;
            }
        }

        board.makeMove(best);
    }

    // Positions before the last blunder keep only Stockfish's score: how the
    // game ended says nothing about them.
    for (size_t i = beforeBlunder; i < records.size(); i++)
        records[i].result = static_cast<uint8_t>(result);
    return true;
}

}  // namespace

PackedPosition packPosition(const Board& board, int whiteScore, GameResult result) {
    PackedPosition p{};
    p.occupancy = board.getOccupancy();
    Bitboard occ = p.occupancy;
    for (int i = 0; occ; i++) {
        Square sq = static_cast<Square>(popLsb(occ));
        int code = idx(board.getPieceAt(sq)) | (board.getColorAt(sq) == Color::BLACK ? 8 : 0);
        p.pieces[i / 2] |= static_cast<uint8_t>(code << (4 * (i % 2)));
    }
    p.score = static_cast<int16_t>(whiteScore);
    p.result = static_cast<uint8_t>(result);
    p.sideToMove = static_cast<uint8_t>(idx(board.getTurn()));
    return p;
}

Board randomOpening(std::mt19937_64& rng) {
    while (true) {
        Board board;
        if (playRandomMoves(board, rng, randomInt(rng, 6, 10))) return board;
    }
}

Board imbalancedPosition(std::mt19937_64& rng) {
    while (true) {
        Board base;
        if (!playRandomMoves(base, rng, randomInt(rng, 8, 16))) continue;

        std::string squares(64, '.');
        std::vector<int> removable;
        for (int sq = 0; sq < 64; sq++) {
            PieceType type = base.getPieceAt(static_cast<Square>(sq));
            if (type == PieceType::NONE) continue;
            char c = " pnbrqk"[idx(type)];
            if (base.getColorAt(static_cast<Square>(sq)) == Color::WHITE)
                c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
            squares[sq] = c;
            if (type != PieceType::KING) removable.push_back(sq);
        }
        std::shuffle(removable.begin(), removable.end(), rng);

        // Remove one or two pieces, or turn one into something else
        int changes = randomInt(rng, 1, 2);
        for (int i = 0; i < changes && i < static_cast<int>(removable.size()); i++) {
            char& c = squares[removable[i]];
            if (randomUnit(rng) < 0.6f) {
                c = '.';
            } else {
                bool white = std::isupper(static_cast<unsigned char>(c));
                char replacement = randomPiece(rng);
                c = white ? static_cast<char>(std::toupper(static_cast<unsigned char>(replacement)))
                          : replacement;
            }
        }

        // A swap must not create an impossible ninth pawn
        if (std::count(squares.begin(), squares.end(), 'P') > 8 ||
            std::count(squares.begin(), squares.end(), 'p') > 8)
            continue;

        Board board;
        if (boardFromSquares(squares, base.getTurn() == Color::WHITE, board)) return board;
    }
}

Board randomEndgame(std::mt19937_64& rng) {
    while (true) {
        std::string squares(64, '.');
        auto place = [&](char piece) {
            bool pawn = piece == 'p' || piece == 'P';
            int sq;
            do {
                sq = pawn ? randomInt(rng, 8, 55) : randomInt(rng, 0, 63);
            } while (squares[sq] != '.');
            squares[sq] = piece;
        };
        auto upper = [](char c) {
            return static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
        };

        place('K');
        place('k');
        // Matching material for both sides, then up to two extra pieces
        int shared = randomInt(rng, 0, 3);
        for (int i = 0; i < shared; i++) {
            char piece = randomPiece(rng);
            place(upper(piece));
            place(piece);
        }
        int extra = randomInt(rng, shared ? 0 : 1, 2);
        for (int i = 0; i < extra; i++) {
            char piece = randomPiece(rng);
            place(randomUnit(rng) < 0.5f ? upper(piece) : piece);
        }

        Board board;
        if (boardFromSquares(squares, randomUnit(rng) < 0.5f, board) &&
            !board.isInsufficientMaterial())
            return board;
    }
}

std::vector<std::string> loadPositionsFile(const std::string& path) {
    std::vector<std::string> positions;
    std::ifstream file(path);
    if (!file) {
        std::cerr << "WARNING: cannot read positions file " << path << std::endl;
        return positions;
    }
    std::string line;
    int lineNumber = 0;
    while (std::getline(file, line)) {
        lineNumber++;
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.find_first_not_of(" \t") == std::string::npos || line[0] == '#') continue;
        Board board;
        if (board.fromFEN(line) && movegen::hasLegalMove(board)) {
            positions.push_back(line);
        } else {
            std::cerr << "WARNING: " << path << " line " << lineNumber
                      << ": not a playable position, skipped" << std::endl;
        }
    }
    return positions;
}

size_t generateData(const TrainingConfig& config, const std::string& stockfishPath,
                    double timeLimitSeconds) {
    std::vector<std::string> forced;
    if (!config.positionsFile.empty()) {
        forced = loadPositionsFile(config.positionsFile);
        std::cout << "Loaded " << forced.size() << " positions from " << config.positionsFile
                  << std::endl;
    }

    fs::path dataPath(config.dataPath);
    if (dataPath.has_parent_path()) fs::create_directories(dataPath.parent_path());
    std::error_code ec;
    if (fs::exists(dataPath, ec) && fs::file_size(dataPath, ec) % sizeof(PackedPosition) != 0) {
        // A previous run was interrupted mid-write: drop the partial record
        auto size = fs::file_size(dataPath);
        fs::resize_file(dataPath, size - size % sizeof(PackedPosition));
    }
    std::ofstream out(dataPath, std::ios::binary | std::ios::app);
    if (!out) {
        std::cerr << "ERROR: cannot write " << config.dataPath << std::endl;
        return 0;
    }

    int threadCount = config.threads > 0
                          ? config.threads
                          : std::max(1u, std::thread::hardware_concurrency());

    std::unique_ptr<nnue::Network> network;
    std::vector<std::unique_ptr<Player>> engines;
    if (!config.selfPlayNetwork.empty()) {
        network = std::make_unique<nnue::Network>();
        if (!network->load(config.selfPlayNetwork)) {
            std::cerr << "ERROR: cannot load network " << config.selfPlayNetwork << std::endl;
            return 0;
        }
        for (int i = 0; i < threadCount; i++)
            engines.push_back(std::make_unique<SelfPlayer>(*network, config.selfPlayNodes));
        std::cout << "Self-play: " << config.numGames << " games with " << config.selfPlayNetwork
                  << " (" << config.selfPlayNodes << " nodes per move, " << engines.size()
                  << " threads)" << std::endl;
    } else {
        // Start the engines one at a time, before any worker thread exists
        for (int i = 0; i < threadCount; i++) {
            auto engine =
                std::make_unique<StockfishInterface>(stockfishPath, config.stockfishNodes);
            if (!engine->isRunning()) break;
            engines.push_back(std::make_unique<StockfishPlayer>(std::move(engine)));
        }
        if (engines.empty()) {
            std::cerr << "ERROR: could not start Stockfish at '" << stockfishPath << "'"
                      << std::endl;
            return 0;
        }
        std::cout << "Playing " << config.numGames << " Stockfish games (" << config.stockfishNodes
                  << " nodes per move, " << engines.size() << " engines)" << std::endl;
    }

    const uint64_t baseSeed = config.seed ? static_cast<uint64_t>(config.seed)
                                          : std::random_device{}();
    std::atomic<int> nextGame{0};
    std::atomic<size_t> nextForced{0};
    std::mutex outputMutex;
    size_t written = 0;
    int finished = 0, rejected = 0;
    GameStats totals;
    const auto start = std::chrono::steady_clock::now();
    auto elapsed = [start] {
        return std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
    };

    const float weightSum = std::max(
        1e-6f, config.openingWeight + config.imbalanceWeight + config.endgameWeight);

    auto worker = [&](int id) {
        std::mt19937_64 rng(baseSeed + 0x9E3779B97F4A7C15ULL * (id + 1));
        Player& engine = *engines[id];
        std::vector<PackedPosition> records;

        while (nextGame.fetch_add(1) < config.numGames) {
            // Retry until a game is accepted
            for (int attempt = 0; attempt < 20 && engine.isRunning(); attempt++) {
                if (timeLimitSeconds > 0 && elapsed() >= timeLimitSeconds) return;

                Board board;
                bool filterStart = true;
                if (!forced.empty() && randomUnit(rng) < config.positionsShare) {
                    size_t n = nextForced.fetch_add(1);
                    board.fromFEN(forced[n % forced.size()]);
                    filterStart = false;
                    // Vary repeat visits so they do not replay the same game
                    if (n >= forced.size()) {
                        Board varied = board;
                        if (playRandomMoves(varied, rng, randomInt(rng, 1, 3))) board = varied;
                    }
                } else {
                    float pick = randomUnit(rng) * weightSum;
                    board = pick < config.openingWeight ? randomOpening(rng)
                          : pick < config.openingWeight + config.imbalanceWeight
                              ? imbalancedPosition(rng)
                              : randomEndgame(rng);
                }

                GameStats stats;
                if (!playGame(board, filterStart, engine, config, rng, records, stats)) {
                    std::lock_guard<std::mutex> lock(outputMutex);
                    rejected++;
                    continue;
                }

                std::lock_guard<std::mutex> lock(outputMutex);
                out.write(reinterpret_cast<const char*>(records.data()),
                          records.size() * sizeof(PackedPosition));
                written += records.size();
                totals.blunders += stats.blunders;
                totals.punishPositions += stats.punishPositions;
                finished++;
                if (finished % std::max(1, config.numGames / 100) == 0 ||
                    finished == config.numGames) {
                    out.flush();
                    std::cout << "  " << finished << "/" << config.numGames << " games, "
                              << written << " positions ("
                              << static_cast<int>(written / std::max(1.0, elapsed()))
                              << "/s)" << std::endl;
                }
                break;
            }
            if (!engine.isRunning()) {
                std::lock_guard<std::mutex> lock(outputMutex);
                std::cerr << "WARNING: engine " << id << " stopped responding"
                          << std::endl;
                return;
            }
        }
    };

    std::vector<std::thread> workers;
    for (size_t i = 0; i < engines.size(); i++) workers.emplace_back(worker, static_cast<int>(i));
    for (std::thread& t : workers) t.join();

    std::cout << "Wrote " << written << " positions from " << finished << " games to "
              << config.dataPath << std::endl;
    std::cout << "  blunders injected: " << totals.blunders
              << ", punishment positions kept: " << totals.punishPositions
              << ", starts rejected: " << rejected << std::endl;
    return written;
}
